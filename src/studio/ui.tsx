import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ago, api, type User } from './api';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ImagePlus, Inbox, Info, Loader2, RefreshCw, Trash2, X, XCircle, type LucideIcon } from 'lucide-react';

/* ── routing (history API, /studio/...) ── */
export const RouterCtx = createContext<{ path: string; go: (p: string) => void }>({ path: '/', go: () => {} });
export const useRoute = () => useContext(RouterCtx);
export function Link({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) {
  const { go, path } = useRoute();
  const active = to === '/' ? path === '/' : path.startsWith(to);
  return <a href={'/studio' + to} className={`${className ?? ''} ${active ? 'active' : ''}`} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(to); }}>{children}</a>;
}

/* ── session ── */
export const UserCtx = createContext<User | null>(null);
export const useUser = () => useContext(UserCtx);

/* ── toasts ── */
export type ToastKind = 'ok' | 'err' | 'info' | 'warn';
export type ToastOpts = { detail?: string; action?: { label: string; onClick: () => void }; duration?: number };
type Toast = { id: number; title: string; kind: ToastKind; detail?: string; action?: ToastOpts['action']; duration: number; leaving?: boolean };
export type ToastFn = (text: string, kind?: ToastKind, opts?: ToastOpts) => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);

/** Turns a raw error into a sentence people understand. API errors already read well; network
 *  and server failures get a plain explanation instead of "Failed to fetch". */
export function friendlyError(e: unknown): { title: string; detail?: string } {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  const status = (e as { status?: number })?.status;
  if (status === 0 || /failed to fetch|networkerror|load failed|network request failed|seem to be offline/i.test(msg)) return { title: 'You seem to be offline', detail: 'Check your connection and try again.' };
  if (status === 401 || /sign in required|session has ended/i.test(msg)) return { title: 'Your session has ended', detail: 'Sign in again to continue.' };
  if (status === 403 || /don’t have access|do not have access/i.test(msg)) return { title: 'You don’t have access to do that', detail: status === 403 && msg && !/access/i.test(msg) ? msg : 'Ask an admin if you need this.' };
  if (status === 404 || /^not found$/i.test(msg)) return { title: 'That no longer exists', detail: 'It may have been deleted. Refresh the page.' };
  if (status === 409) return { title: msg || 'That clashes with something that already exists' };
  if (status === 413 || /too large|payload/i.test(msg)) return { title: 'That file is too large', detail: /too large/i.test(msg) ? undefined : msg };
  if (status === 429 || /too many requests|rate limit/i.test(msg)) return { title: 'Too many requests', detail: 'Wait a moment and try again.' };
  if ((status && status >= 500) || /went wrong on our side|internal error|request failed \(5|D1_ERROR|SQLITE_|database (is )?locked/i.test(msg)) return { title: 'Something went wrong on our side', detail: 'Nothing was lost. Try again in a moment.' };
  if (/unexpected token|unexpected end of json|is not valid json|typeerror|referenceerror|cannot read propert|is not a function|undefined is not/i.test(msg)) return { title: 'Something went wrong on this page', detail: 'Refresh the page and try again. If it keeps happening, tell Michael.' };
  if (/^(error|failed|request failed)[:.]?\s*$/i.test(msg)) return { title: 'Something went wrong', detail: 'Try again in a moment.' };
  return { title: msg || 'Something went wrong' };
}

const TOAST_ICON: Record<ToastKind, React.ReactNode> = {
  ok: <CheckCircle2 size={18} strokeWidth={2} />, err: <XCircle size={18} strokeWidth={2} />, info: <Info size={18} strokeWidth={2} />, warn: <AlertTriangle size={18} strokeWidth={2} />,
};

export function ToastHost({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const timers = useRef(new Map<number, { t: ReturnType<typeof setTimeout>; left: number; started: number }>());
  const dismiss = useCallback((id: number) => {
    const tm = timers.current.get(id); if (tm) clearTimeout(tm.t); timers.current.delete(id);
    setItems((x) => x.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 180);
  }, []);
  const arm = useCallback((id: number, ms: number) => {
    timers.current.set(id, { t: setTimeout(() => dismiss(id), ms), left: ms, started: Date.now() });
  }, [dismiss]);
  const pause = (id: number) => { const tm = timers.current.get(id); if (!tm) return; clearTimeout(tm.t); tm.left = Math.max(800, tm.left - (Date.now() - tm.started)); };
  const resume = (id: number) => { const tm = timers.current.get(id); if (!tm) return; tm.started = Date.now(); tm.t = setTimeout(() => dismiss(id), tm.left); };
  const push = useCallback<ToastFn>((text, kind = 'ok', opts = {}) => {
    const raw = kind === 'err' ? friendlyError(new Error(text)) : { title: text };
    const title = raw.title, detail = opts.detail ?? raw.detail;
    const duration = opts.duration ?? (kind === 'err' ? 8000 : kind === 'warn' ? 6000 : 4000);
    const id = Date.now() + Math.random();
    setItems((x) => {
      const same = x.find((t) => t.title === title && t.detail === detail && !t.leaving);
      if (same) { const tm = timers.current.get(same.id); if (tm) { clearTimeout(tm.t); arm(same.id, duration); } return x; }
      return [...x.slice(-3), { id, title, kind, detail, action: opts.action, duration }];
    });
    arm(id, duration);
  }, [arm]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind} ${t.leaving ? 'out' : ''}`} role={t.kind === 'err' ? 'alert' : 'status'}
            onMouseEnter={() => pause(t.id)} onMouseLeave={() => resume(t.id)}>
            <span className="toast-ic">{TOAST_ICON[t.kind]}</span>
            <div className="toast-body">
              <strong>{t.title}</strong>
              {t.detail ? <p>{t.detail}</p> : null}
              {t.action ? <button className="toast-action" onClick={() => { t.action!.onClick(); dismiss(t.id); }}>{t.action.label}</button> : null}
            </div>
            <button className="toast-x" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={15} strokeWidth={2} /></button>
            <i className="toast-bar" style={{ animationDuration: `${t.duration}ms` }} />
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ── data hook ── */
export function useData<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn().then((d) => { if (alive) { setData(d); setError(null); } }).catch((e) => alive && setError(e.message)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

/* ── layout bits ── */
export function Page({ title, sub, actions, children }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>{title}</h1>{sub ? <p className="sub">{sub}</p> : null}</div>
        <div className="page-actions">{actions}</div>
      </header>
      {children}
    </div>
  );
}

export const Card = ({ title, actions, children, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={`card ${className ?? ''}`}>
    {title || actions ? <header className="card-head"><h3>{title}</h3><div>{actions}</div></header> : null}
    {children}
  </section>
);

export const Badge = ({ children, tone = 'default' }: { children: React.ReactNode; tone?: string }) => <span className={`badge ${tone}`}>{children}</span>;

const STATUS_TONE: Record<string, string> = {
  New: 'blue', Queued: 'blue', 'Preview ready': 'blue', 'WhatsApp ready': 'green', Contacted: 'default', 'Following up': 'default',
  Replied: 'orange', Interested: 'orange', 'Call booked': 'purple', 'Proposal sent': 'purple', Won: 'green', Lost: 'red', 'Opted out': 'red', Bounced: 'red',
  draft: 'default', sent: 'blue', accepted: 'green', declined: 'red', expired: 'red', scheduled: 'blue', done: 'green', no_show: 'red', cancelled: 'red',
  idea: 'default', in_review: 'orange', approved: 'purple', posted: 'green', failed: 'red', new: 'orange', in_progress: 'blue', paid: 'green', pending: 'orange',
  planned: 'default', ready: 'blue', live: 'green', paused: 'orange', ended: 'default',
  'Keep warm': 'default', 'Became a lead': 'green', 'Not a fit': 'red',
};
export const Status = ({ s }: { s?: string | null }) => (s ? <Badge tone={STATUS_TONE[s] ?? 'default'}>{s.replace(/_/g, ' ')}</Badge> : null);

/** Empty state: a soft icon tile, a title, a one-line hint and an optional action. */
export const Empty = ({ title, children, icon: Icon = Inbox, action, compact }: { title: string; children?: React.ReactNode; icon?: LucideIcon; action?: React.ReactNode; compact?: boolean }) => (
  <div className={`empty ${compact ? 'compact' : ''}`}>
    <div className="empty-ic"><Icon size={compact ? 18 : 22} strokeWidth={1.7} aria-hidden="true" /></div>
    <h4>{title}</h4>
    {children ? <p>{children}</p> : null}
    {action ? <div className="empty-act">{action}</div> : null}
  </div>
);

export const Loading = () => <div className="loading"><span /><span /><span /></div>;
export const ErrorNote = ({ error, onRetry }: { error: string; onRetry?: () => void }) => {
  const f = friendlyError(new Error(error));
  return (
    <div className="error-note" role="alert">
      <AlertTriangle size={17} strokeWidth={2} />
      <div><strong>{f.title}</strong>{f.detail ? <p>{f.detail}</p> : null}</div>
      {onRetry ? <button className="btn sm ghost" onClick={onRetry}>Try again</button> : null}
    </div>
  );
};

export function EditedBy({ row }: { row: any }) {
  if (!row?.updated_by && !row?.created_by) return null;
  return <span className="edited">Edited by <strong>{row.updated_by || row.created_by}</strong>{row.updated_at ? ` · ${ago(row.updated_at)}` : ''}</span>;
}

/* ── drawer ──
   Stays mounted for 180ms after closing so it can slide out; animates only transform/opacity (GPU), no backdrop blur. */
export function Drawer({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const last = React.useRef<React.ReactNode>(children);
  if (open) last.current = children;
  useEffect(() => {
    if (open) {
      setMounted(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 180);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!mounted) return null;
  return (
    <div className={`drawer-wrap ${shown ? 'in' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className={`drawer ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
        <header className="drawer-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><X size={18} strokeWidth={1.9} /></button></header>
        <div className="drawer-body">{open ? children : last.current}</div>
      </aside>
    </div>
  );
}

/* ── forms ── */
export type FieldDef = {
  name: string; label: string; type?: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'datetime' | 'email' | 'url' | 'checkbox' | 'html' | 'tags' | 'image' | 'file';
  options?: (string | [string, string])[]; wide?: boolean; placeholder?: string; help?: string; rows?: number;
  /** file fields: accepted MIME prefix, e.g. "audio/" or "application/pdf" */
  accept?: string;
  /** image fields: R2 folder and output size (square crop when `square`) */
  folder?: string; square?: boolean; maxPx?: number;
};

/** Public URL for a stored media value (R2 key or absolute URL). */
export const mediaUrl = (v?: string | null) => (!v ? '' : /^(https?:)?\/\//.test(v) || v.startsWith('/') ? v : `/media/${v}`);

/** Resize (and optionally centre-crop square) in the browser, so uploads are small and consistent. */
async function shrink(file: File, maxPx: number, square: boolean): Promise<Blob> {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) return file;
  const bmp = await createImageBitmap(file);
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (square) { const m = Math.min(sw, sh); sx = (sw - m) / 2; sy = Math.max(0, (sh - m) * 0.3); sw = sh = m; }
  const k = Math.min(1, maxPx / Math.max(sw, sh));
  const cv = document.createElement('canvas'); cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
  cv.getContext('2d')!.drawImage(bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
  return await new Promise<Blob>((res) => cv.toBlob((b) => res(b ?? file), 'image/webp', 0.86));
}

export function ImageField({ value, onChange, folder = 'uploads', square, maxPx = 1200, disabled }: { value?: string; onChange: (v: string) => void; folder?: string; square?: boolean; maxPx?: number; disabled?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string>('');
  const [over, setOver] = useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const src = local || mediaUrl(value);
  const take = async (f?: File | null) => {
    if (!f || disabled) return;
    if (!f.type.startsWith('image/')) return toast('Choose an image file', 'err');
    const preview = URL.createObjectURL(f); setLocal(preview); setBusy(true);
    try {
      const blob = await shrink(f, maxPx, !!square);
      const fd = new FormData(); fd.append('file', new File([blob], f.name.replace(/\.[^.]+$/, '') + (blob.type === 'image/webp' ? '.webp' : ''), { type: blob.type || f.type })); fd.append('folder', folder);
      const r = await api<{ key: string }>('/media', { form: fd });
      onChange(r.key); toast('Image uploaded');
    } catch (x: any) { toast(x.message, 'err'); setLocal(''); }
    finally { setBusy(false); }
  };
  return (
    <div className={`imgfield ${square ? 'square' : ''} ${over ? 'over' : ''} ${src ? 'has' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}>
      <button type="button" className="imgfield-drop" disabled={disabled} onClick={() => input.current?.click()} aria-label={src ? 'Replace image' : 'Upload image'}>
        {src ? <img src={src} alt="" onError={(e) => ((e.target as HTMLImageElement).style.opacity = '.2')} /> : <span className="imgfield-ph"><ImagePlus size={22} strokeWidth={1.6} /><b>Drop an image or click to upload</b><small>JPG, PNG or WebP · resized automatically{square ? ' · square crop' : ''}</small></span>}
        {busy ? <span className="imgfield-busy"><Loader2 className="spin" size={22} /></span> : null}
      </button>
      {src && !disabled ? (
        <div className="imgfield-bar">
          <button type="button" className="btn sm ghost" onClick={() => input.current?.click()}><RefreshCw size={14} strokeWidth={2} />Replace</button>
          <button type="button" className="btn sm ghost danger" onClick={() => { setLocal(''); onChange(''); }}><Trash2 size={14} strokeWidth={2} />Remove</button>
          {value ? <a className="btn sm ghost" href={mediaUrl(value)} target="_blank" rel="noreferrer">Full size</a> : null}
        </div>
      ) : null}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

/** Any upload (audio, PDF, video) to R2; stores the key. Audio gets an inline player. */
export function FileField({ value, onChange, folder = 'uploads', accept = '', disabled }: { value?: string; onChange: (key: string) => void; folder?: string; accept?: string; disabled?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const url = mediaUrl(value);
  const take = async (f?: File | null) => {
    if (!f || disabled) return;
    if (accept && !f.type.startsWith(accept)) return toast(`Choose a ${accept.replace('/', '')} file`, 'err');
    if (f.size > 25 * 1024 * 1024) return toast('Max 25 MB', 'err');
    setBusy(true);
    try { const fd = new FormData(); fd.append('file', f); fd.append('folder', folder); const r = await api<{ key: string }>('/media', { form: fd }); onChange(r.key); toast('Uploaded'); }
    catch (x: any) { toast(x.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="filefield">
      {url ? (accept.startsWith('audio') ? <audio controls src={url} preload="metadata" /> : <a href={url} target="_blank" rel="noreferrer" className="small">{value}</a>) : <span className="muted small">Nothing uploaded yet</span>}
      {!disabled ? <div className="imgfield-bar">
        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="spin" size={14} /> : <ImagePlus size={14} strokeWidth={2} />}{url ? 'Replace' : 'Upload'}</button>
        {url ? <button type="button" className="btn sm ghost danger" onClick={() => onChange('')}><Trash2 size={14} strokeWidth={2} />Remove</button> : null}
      </div> : null}
      <input ref={input} type="file" accept={accept ? (accept.endsWith("/") ? accept + "*" : accept) : undefined} hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

export function Fields({ fields, value, onChange, disabled }: { fields: FieldDef[]; value: Record<string, any>; onChange: (v: Record<string, any>) => void; disabled?: boolean }) {
  const set = (k: string, v: any) => onChange({ ...value, [k]: v });
  return (
    <div className="fields">
      {fields.map((f) => {
        const v = value[f.name] ?? '';
        const common = { id: `f-${f.name}`, disabled, placeholder: f.placeholder };
        let input: React.ReactNode;
        if (f.type === 'textarea' || f.type === 'html') input = <textarea {...common} rows={f.rows ?? (f.type === 'html' ? 14 : 4)} value={v} onChange={(e) => set(f.name, e.target.value)} />;
        else if (f.type === 'select') input = (
          <select {...common} value={v} onChange={(e) => set(f.name, e.target.value)}>
            <option value="">—</option>
            {f.options!.map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>)}
          </select>
        );
        else if (f.type === 'image') input = <ImageField value={v} onChange={(x) => set(f.name, x)} folder={f.folder} square={f.square} maxPx={f.maxPx} disabled={disabled} />;
        else if (f.type === 'file') input = <FileField value={v} onChange={(x) => set(f.name, x)} folder={f.folder} accept={f.accept} disabled={disabled} />;
        else if (f.type === 'checkbox') input = <input {...common} type="checkbox" checked={!!Number(v)} onChange={(e) => set(f.name, e.target.checked ? 1 : 0)} />;
        else if (f.type === 'datetime') input = <input {...common} type="datetime-local" value={v} onChange={(e) => set(f.name, e.target.value)} />;
        else input = <input {...common} type={f.type ?? 'text'} value={v} onChange={(e) => set(f.name, f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />;
        const Tag: any = f.type === 'image' || f.type === 'file' ? 'div' : 'label';
        return (
          <Tag key={f.name} className={`field ${f.wide || f.type === 'textarea' || f.type === 'html' || f.type === 'image' || f.type === 'file' ? 'wide' : ''} ${f.type === 'checkbox' ? 'check' : ''}`} htmlFor={`f-${f.name}`}>
            <span>{f.label}</span>{input}{f.help ? <small>{f.help}</small> : null}
          </Tag>
        );
      })}
    </div>
  );
}

/* ── history (who edited what) ── */
export function History({ entity, id }: { entity: string; id: string }) {
  const { data } = useData(() => api<{ rows: any[] }>(`/history/${entity}/${id}`).then((r) => r.rows), [entity, id]);
  if (!data?.length) return <p className="muted small">No edits recorded yet.</p>;
  return (
    <ol className="history">
      {data.map((h) => (
        <li key={h.id}>
          <span className="dot" />
          <div><strong>{h.user_name}</strong> <span className="muted">{h.action}</span> · <span className="muted">{ago(h.at)}</span>
            <p>{h.summary}</p>
            {h.after_json && h.action === 'update' ? <Diff before={h.before_json} after={h.after_json} /> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
function Diff({ before, after }: { before: string; after: string }) {
  const b = useMemo(() => { try { return JSON.parse(before || '{}'); } catch { return {}; } }, [before]);
  const a = useMemo(() => { try { return JSON.parse(after || '{}'); } catch { return {}; } }, [after]);
  return (
    <div className="diff">
      {Object.keys(a).slice(0, 6).map((k) => (
        <div key={k}><code>{k}</code> <del>{String(b[k] ?? '∅').slice(0, 80)}</del> → <ins>{String(a[k] ?? '∅').slice(0, 80)}</ins></div>
      ))}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

export function Confirm({ text, onYes, children, className }: { text: string; onYes: () => void; children: React.ReactNode; className?: string }) {
  return <button className={className ?? 'btn ghost'} onClick={() => { if (confirm(text)) onYes(); }}>{children}</button>;
}

export function copy(text: string, toast: (t: string) => void, label = 'Copied') {
  navigator.clipboard?.writeText(text).then(() => toast(label)).catch(() => prompt('Copy this:', text));
}

export const waLink = (phone?: string | null, text = '') => {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0')) d = '234' + d.slice(1);
  else if (d.length === 10) d = '234' + d;
  return `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}`;
};

/* ── pagination (client side: lists arrive whole, the page shows a slice) ── */
const PAGE_SIZES = [25, 50, 100];
const readSize = (key: string, d: number) => { try { const n = Number(localStorage.getItem(`ferrn-pg:${key}`)); return PAGE_SIZES.includes(n) ? n : d; } catch { return d; } };
export type Paged<T> = { rows: T[]; page: number; pages: number; total: number; size: number; from: number; to: number; setPage: (n: number) => void; setSize: (n: number) => void };
/** Slices `rows` into pages. Goes back to page 1 when `reset` changes (a filter, search or tab). */
export function usePaged<T>(rows: T[] | null | undefined, key: string, reset: unknown = null, defaultSize = 25): Paged<T> {
  const [size, setSizeState] = useState(() => readSize(key, defaultSize));
  const [page, setPage] = useState(1);
  const resetKey = JSON.stringify(reset);
  useEffect(() => { setPage(1); }, [resetKey]);
  const list = rows ?? [];
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const cur = Math.min(Math.max(1, page), pages);
  const slice = useMemo(() => list.slice((cur - 1) * size, cur * size), [list, cur, size]); // eslint-disable-line react-hooks/exhaustive-deps
  const setSize = (n: number) => { setSizeState(n); setPage(1); try { localStorage.setItem(`ferrn-pg:${key}`, String(n)); } catch { /* private mode */ } };
  return { rows: slice, page: cur, pages, total, size, from: total ? (cur - 1) * size + 1 : 0, to: Math.min(total, cur * size), setPage, setSize };
}
/** Page numbers with gaps: 1 … 4 5 6 … 12 */
function pageList(cur: number, pages: number): (number | '…')[] {
  const want = new Set([1, pages, cur - 1, cur, cur + 1].filter((n) => n >= 1 && n <= pages));
  const out: (number | '…')[] = []; let last = 0;
  for (const n of [...want].sort((a, b) => a - b)) { if (n - last > 1) out.push('…'); out.push(n); last = n; }
  return out;
}
export function Pager<T>({ pg, noun = 'items', top }: { pg: Paged<T>; noun?: string; top?: boolean }) {
  if (pg.total <= PAGE_SIZES[0]) return null;
  const go = (n: number) => { pg.setPage(n); if (!top) window.scrollTo({ top: 0 }); };
  return (
    <nav className={`pager${top ? ' top' : ''}`} aria-label="Pages">
      <span className="pager-count muted small">{pg.from}–{pg.to} of {pg.total} {noun}</span>
      <div className="pager-pages">
        <button className="icon" disabled={pg.page <= 1} onClick={() => go(pg.page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button>
        {pageList(pg.page, pg.pages).map((n, i) => n === '…' ? <span key={`g${i}`} className="pager-gap">…</span> : (
          <button key={n} className={`pager-n${n === pg.page ? ' on' : ''}`} aria-current={n === pg.page ? 'page' : undefined} onClick={() => go(n)}>{n}</button>
        ))}
        <button className="icon" disabled={pg.page >= pg.pages} onClick={() => go(pg.page + 1)} aria-label="Next page"><ChevronRight size={16} /></button>
      </div>
      <label className="pager-size muted small">Show <select value={pg.size} onChange={(e) => pg.setSize(Number(e.target.value))}>{PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
    </nav>
  );
}
