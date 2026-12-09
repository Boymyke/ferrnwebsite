import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Image as ImageIcon, Mail, MessageCircle, Send } from 'lucide-react';
import { copy, useToast, useUser, waLink } from '../ui';

/* Share a payment method with a client: a picture (PNG card) or a message, with an amount and what it is for. */

const I = { size: 16, strokeWidth: 1.9 };
const SYMBOL: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };
const CUR_NAME: Record<string, string> = { NGN: 'Naira (NGN)', USD: 'US dollars (USD)', GBP: 'Pounds sterling (GBP)', EUR: 'Euros (EUR)' };

/** Label/value rows a client needs to pay, in the order a bank form asks for them. */
const ROWS: [string, string][] = [
  ['bank', 'Bank'], ['provider', 'Pay with'], ['account_name', 'Account name'], ['account_number', 'Account number'], ['account', 'Account'],
  ['iban', 'IBAN'], ['swift', 'SWIFT / BIC'], ['sort_code', 'Sort code'], ['routing', 'Routing / ABA'], ['intermediary', 'Intermediary bank'], ['bank_address', 'Bank address'],
];

export const fmtAmount = (raw: string, cur: string) => {
  const v = Number(String(raw).replace(/[^\d.]/g, ''));
  if (!raw.trim() || !isFinite(v) || v <= 0) return '';
  return (SYMBOL[cur] ?? cur + ' ') + v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
};

export type ShareInput = { method: any; details: Record<string, string>; currency: string; amount: string; reason: string; client: string; sender: string };

export function rowsOf(s: ShareInput): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, l] of ROWS) if (s.details[k]?.trim()) out.push([l, s.details[k].trim()]);
  out.push(['Currency', CUR_NAME[s.currency] ?? s.currency]);
  return out;
}

export function messageOf(s: ShareInput): string {
  const amt = fmtAmount(s.amount, s.currency);
  const lines: string[] = [];
  lines.push(s.client.trim() ? `Hi ${s.client.trim()},` : 'Hello,', '');
  lines.push('Here are our payment details.', '');
  if (amt) lines.push(`Amount: ${amt}`);
  if (s.reason.trim()) lines.push(`For: ${s.reason.trim()}`);
  if (amt || s.reason.trim()) lines.push('');
  for (const [l, v] of rowsOf(s)) lines.push(`${l}: ${v}`);
  const notes = [s.details.reference_note, s.details.instructions].map((x) => x?.trim()).filter(Boolean);
  if (notes.length) lines.push('', ...notes as string[]);
  lines.push('', 'Please send the receipt once the transfer is done. Thank you.', '', s.sender || 'Ferrn Digital Agency', 'Ferrn Digital Agency', 'ferrnagency.com');
  // A name that is already the agency's name is not repeated.
  return lines.filter((l, i, a) => !(l === 'Ferrn Digital Agency' && a[i - 1] === 'Ferrn Digital Agency')).join('\n');
}

/* ── the picture ── */
let logo: Promise<HTMLImageElement | null> | null = null;
const loadLogo = () => (logo ??= new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = '/brand/ferrn-logo-on-light.svg'; }));

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width <= max || !line) line = t; else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export async function drawCard(s: ShareInput): Promise<HTMLCanvasElement> {
  const F = "Poppins, system-ui, -apple-system, 'Segoe UI', sans-serif";
  try { await Promise.all(['400', '500', '600'].map((w) => document.fonts.load(`${w} 32px Poppins`))); } catch { /* system font */ }
  const W = 1080, P = 80, inner = W - P * 2;
  const amt = fmtAmount(s.amount, s.currency);
  const rows = rowsOf(s);
  const notes = [s.details.reference_note, s.details.instructions].map((x) => x?.trim()).filter(Boolean).join('\n');
  const im = await loadLogo();

  // Lay out once on a scratch canvas to know the height, then draw for real.
  const plan = (ctx: CanvasRenderingContext2D, draw: boolean) => {
    let y = P;
    if (draw) {
      if (im) ctx.drawImage(im, P, y, 230, 230 * (im.height / im.width || 62 / 320));
      else { ctx.font = `600 44px ${F}`; ctx.fillStyle = '#111'; ctx.fillText('Ferrn', P, y + 40); }
      ctx.font = `500 24px ${F}`; const tag = 'PAYMENT DETAILS'; const tw = ctx.measureText(tag).width + 40;
      ctx.fillStyle = 'rgba(255,65,0,.1)'; roundRect(ctx, W - P - tw, y - 2, tw, 48, 8); ctx.fill();
      ctx.fillStyle = '#ff4100'; ctx.fillText(tag, W - P - tw + 20, y + 31);
    }
    y += 44 + 84;
    if (s.client.trim()) {
      ctx.font = `400 30px ${F}`;
      if (draw) { ctx.fillStyle = '#6b6b6b'; ctx.fillText(`Prepared for ${s.client.trim()}`, P, y); }
      y += 56;
    }
    if (amt) {
      ctx.font = `500 26px ${F}`; if (draw) { ctx.fillStyle = '#6b6b6b'; ctx.fillText('Amount to pay', P, y); } y += 92;
      ctx.font = `600 84px ${F}`; if (draw) { ctx.fillStyle = '#111'; ctx.fillText(amt, P, y); } y += 20;
    }
    if (s.reason.trim()) {
      y += amt ? 40 : 0;
      ctx.font = `500 26px ${F}`; if (draw) { ctx.fillStyle = '#6b6b6b'; ctx.fillText('For', P, y); } y += 6;
      ctx.font = `400 32px ${F}`;
      for (const l of wrap(ctx, s.reason.trim(), inner)) { y += 44; if (draw) { ctx.fillStyle = '#333'; ctx.fillText(l, P, y); } }
      y += 6;
    }
    y += amt || s.reason.trim() ? 48 : 0;
    if (draw) { ctx.fillStyle = '#ececec'; ctx.fillRect(P, y, inner, 2); }
    y += 26;
    for (const [l, v] of rows) {
      const big = l === 'Account number' || l === 'IBAN';
      ctx.font = `400 24px ${F}`; y += 46; if (draw) { ctx.fillStyle = '#8a8a8a'; ctx.fillText(l, P, y); }
      ctx.font = big ? `600 52px ${F}` : `500 34px ${F}`;
      for (const line of wrap(ctx, v, inner)) {
        y += big ? 66 : 48;
        if (draw) { ctx.fillStyle = big ? '#ff4100' : '#111'; if (big) ctx.letterSpacing = '3px'; ctx.fillText(line, P, y); ctx.letterSpacing = '0px'; }
      }
      y += 12;
    }
    if (notes) {
      y += 34; ctx.font = `400 26px ${F}`;
      const lines = wrap(ctx, notes, inner - 48), h = lines.length * 38 + 40;
      if (draw) { ctx.fillStyle = '#f6f5f2'; roundRect(ctx, P, y, inner, h, 8); ctx.fill(); ctx.fillStyle = '#444'; lines.forEach((l, i) => ctx.fillText(l, P + 24, y + 50 + i * 38)); }
      y += h;
    }
    y += 64;
    const foot = 92;
    if (draw) {
      ctx.fillStyle = '#ff4100'; ctx.fillRect(0, y, W, foot);
      ctx.fillStyle = '#fff'; ctx.font = `500 26px ${F}`;
      ctx.fillText('Please send the receipt after paying', P, y + 56);
      const site = 'ferrnagency.com'; ctx.font = `600 26px ${F}`; ctx.fillText(site, W - P - ctx.measureText(site).width, y + 56);
    }
    return y + foot;
  };
  const scratch = document.createElement('canvas').getContext('2d')!;
  const H = Math.ceil(plan(scratch, false));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.textBaseline = 'alphabetic';
  plan(ctx, true);
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the picture'))), 'image/png'));

/* ── the drawer body ── */
export function SharePayment({ method }: { method: any }) {
  const toast = useToast();
  const user = useUser() as any;
  const details = useMemo(() => { try { return JSON.parse(method.details_json || '{}'); } catch { return {}; } }, [method]);
  const curs: string[] = String(method.currencies || 'NGN').split(',').filter(Boolean);
  const [currency, setCurrency] = useState(curs[0] ?? 'NGN');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [client, setClient] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [preview, setPreview] = useState('');
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const input: ShareInput = { method, details, currency, amount, reason, client, sender: user?.name ?? '' };
  const text = messageOf(input);
  const file = `Ferrn payment details${reason.trim() ? ` - ${reason.trim().slice(0, 40)}` : ''}.png`.replace(/[\\/:*?"<>|]/g, '');

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const c = await drawCard(input);
      if (!live) return;
      canvas.current = c; setPreview(c.toDataURL('image/png'));
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [currency, amount, reason, client, method.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const picture = async () => { const c = canvas.current ?? (await drawCard(input)); return new File([await toBlob(c)], file, { type: 'image/png' }); };
  const download = async () => {
    const f = await picture(); const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const sharePicture = async () => {
    try {
      const f = await picture();
      if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: 'Payment details' }); return; }
      await download(); toast('Picture saved. Attach it in WhatsApp or email.', 'info');
    } catch (x: any) { if (x?.name !== 'AbortError') toast(x?.message ?? 'Could not share', 'err'); }
  };
  const copyPicture = async () => {
    try {
      const c = canvas.current ?? (await drawCard(input));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob(c) })]);
      toast('Picture copied. Paste it into the chat.');
    } catch { toast('This browser cannot copy pictures. Use Download instead.', 'err'); }
  };
  const shareText = async () => {
    try { if (navigator.share) { await navigator.share({ text }); return; } copy(text, toast, 'Message copied'); }
    catch (x: any) { if (x?.name !== 'AbortError') copy(text, toast, 'Message copied'); }
  };
  const wa = (phone.trim() ? waLink(phone, text) : '') || `https://wa.me/?text=${encodeURIComponent(text)}`;
  const subject = `Payment details${reason.trim() ? `: ${reason.trim()}` : ''}`;
  const mail = `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const missing = method.type === 'intl_bank' && !details.swift && !details.iban && !details.routing && !details.sort_code;

  return (
    <div className="stack">
      <div className="fields">
        <label className="field"><span>Amount</span>
          <div className="pay-amount">
            {curs.length > 1
              ? <select value={currency} onChange={(e) => setCurrency(e.target.value)}>{curs.map((c) => <option key={c}>{c}</option>)}</select>
              : <b>{SYMBOL[currency] ?? currency}</b>}
            <input inputMode="decimal" placeholder="e.g. 1500" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div></label>
        <label className="field"><span>Client name (optional)</span><input placeholder="e.g. Modupe" value={client} onChange={(e) => setClient(e.target.value)} /></label>
        <label className="field wide"><span>What it’s for</span><input placeholder="e.g. 50% deposit for the staff app" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="field"><span>Client WhatsApp (optional)</span><input inputMode="tel" placeholder="+1 410 555 0100" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="field"><span>Client email (optional)</span><input type="email" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      {missing ? <p className="pp-note small">Clients abroad also need GTBank’s SWIFT code and correspondent bank for {currency}. Add them with Edit on this account.</p> : null}

      <div className="pay-share-group">
        <h4><ImageIcon {...I} />Send as a picture</h4>
        <div className="row gap wrap">
          <button className="btn primary" onClick={sharePicture}><Send {...I} />Share picture</button>
          <button className="btn ghost" onClick={copyPicture}><Copy {...I} />Copy picture</button>
          <button className="btn ghost" onClick={download}><Download {...I} />Download</button>
        </div>
      </div>
      <div className="pay-share-group">
        <h4><MessageCircle {...I} />Send as a message</h4>
        <div className="row gap wrap">
          <a className="btn primary" href={wa} target="_blank" rel="noopener"><MessageCircle {...I} />WhatsApp</a>
          <a className="btn ghost" href={mail}><Mail {...I} />Email</a>
          <button className="btn ghost" onClick={() => copy(text, toast, 'Message copied')}><Copy {...I} />Copy message</button>
          {'share' in navigator ? <button className="btn ghost" onClick={shareText}><Send {...I} />More</button> : null}
        </div>
      </div>

      <div className="pay-share-preview">
        {preview ? <img src={preview} alt="Payment details picture" /> : <div className="muted small">Making the picture…</div>}
        <pre>{text}</pre>
      </div>
    </div>
  );
}
