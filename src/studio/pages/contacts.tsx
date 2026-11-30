import React, { useEffect, useState } from 'react';
import { api, create, fmtDate, update } from '../api';
import { Confirm, Status, Tabs, useRoute, useToast, type FieldDef } from '../ui';
import { ResourcePage } from './resource';
import { CalendarClock, ExternalLink, Globe, Link2, Mail, MessageSquarePlus, Phone, UserPlus } from 'lucide-react';

const STATUSES = ['New', 'Keep warm', 'Following up', 'Interested', 'Became a lead', 'Not a fit'];

const FIELDS: FieldDef[] = [
  { name: 'name', label: 'Name', placeholder: 'Full name' },
  { name: 'role', label: 'Role', placeholder: 'Founder, Head of Operations…' },
  { name: 'company', label: 'Company' },
  { name: 'website', label: 'Website', type: 'url', placeholder: 'https://' },
  { name: 'what_they_do', label: 'What they do', type: 'textarea', wide: true, rows: 3, placeholder: 'What the company does, who its customers are, how big it is' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'phone', label: 'Phone / WhatsApp', placeholder: '+44 7700 900123' },
  { name: 'linkedin', label: 'LinkedIn', type: 'url', placeholder: 'https://www.linkedin.com/in/…' },
  { name: 'city', label: 'City' },
  { name: 'country', label: 'Country' },
  { name: 'met_at', label: 'Where we met', placeholder: 'Event, conference, meetup or place' },
  { name: 'met_on', label: 'Date we met', type: 'date' },
  { name: 'met_context', label: 'What we talked about', type: 'textarea', wide: true, rows: 3, placeholder: 'Who introduced us, what they mentioned, anything personal worth remembering' },
  { name: 'interest', label: 'What they might need from us', type: 'textarea', wide: true, rows: 2, placeholder: 'Customer portal, new website, booking app…' },
  { name: 'status', label: 'Status', type: 'select', options: STATUSES },
  { name: 'next_touch', label: 'Next touch on', type: 'date' },
  { name: 'next_touch_note', label: 'Next touch: what to do', wide: true, placeholder: 'Send the Relay case study, invite to coffee, call after their launch…' },
  { name: 'last_touch', label: 'Last contact on', type: 'date' },
  { name: 'tags', label: 'Tags', placeholder: 'logistics, uk, warm intro' },
  { name: 'notes', label: 'Notes', type: 'textarea', wide: true, rows: 4 },
];

const lagosToday = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
const href = (u?: string) => (!u ? '' : /^https?:\/\//.test(u) ? u : `https://${u}`);

function NextTouch({ r }: { r: any }) {
  if (['Became a lead', 'Not a fit'].includes(r.status)) return <span className="muted small">none</span>;
  if (!r.next_touch) return <span className="muted small">not set</span>;
  const today = lagosToday();
  const tone = r.next_touch < today ? 'overdue' : r.next_touch === today ? 'today' : '';
  return (
    <>
      <strong className={tone === 'overdue' ? 'text-danger' : tone === 'today' ? 'text-accent' : ''}>
        {tone === 'overdue' ? 'Overdue · ' : tone === 'today' ? 'Today · ' : ''}{fmtDate(r.next_touch)}
      </strong>
      {r.next_touch_note ? <div className="muted small">{r.next_touch_note}</div> : null}
      {r.last_touch ? <div className="muted small">Last spoke {fmtDate(r.last_touch)}</div> : null}
    </>
  );
}

/** Quick links and "make it a lead", shown at the top of a contact. */
function ContactActions({ r, reload, patch }: { r: any; reload: () => void; patch: (v: Record<string, any>) => void }) {
  const toast = useToast();
  const { go } = useRoute();
  const [busy, setBusy] = useState(false);
  const toLead = async () => {
    setBusy(true);
    try {
      const lead = await create<any>('leads', {
        company: r.company || r.name, contact_name: r.name, role: r.role, website: r.website, email: r.email, phone: r.phone,
        city: r.city, country: r.country, status: r.status === 'Interested' ? 'Interested' : 'New', origin: 'studio', source: `Met at ${r.met_at || 'an event'}`,
        next_action: r.next_touch_note || null,
        notes: [`Met ${r.name} at ${r.met_at || 'an event'}${r.met_on ? ` on ${r.met_on}` : ''}.`, r.what_they_do && `What they do: ${r.what_they_do}`,
          r.met_context && `What we talked about: ${r.met_context}`, r.interest && `Might need: ${r.interest}`, r.linkedin && `LinkedIn: ${r.linkedin}`].filter(Boolean).join('\n'),
      });
      await update('contacts', r.id, { status: 'Became a lead', lead_id: lead.id });
      patch({ status: 'Became a lead', lead_id: lead.id });
      toast(`${r.company || r.name} added to Leads`);
      reload();
    } catch (x: any) { toast(x.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="contact-actions">
      {r.email ? <a className="btn sm ghost" href={`mailto:${r.email}`}><Mail size={14} />Email</a> : null}
      {r.phone ? <a className="btn sm ghost" href={`tel:${String(r.phone).replace(/\s+/g, '')}`}><Phone size={14} />Call</a> : null}
      {r.phone ? <a className="btn sm ghost" href={`https://wa.me/${String(r.phone).replace(/\D+/g, '')}`} target="_blank" rel="noreferrer">WhatsApp</a> : null}
      {r.website ? <a className="btn sm ghost" href={href(r.website)} target="_blank" rel="noreferrer"><Globe size={14} />Website</a> : null}
      {r.linkedin ? <a className="btn sm ghost" href={href(r.linkedin)} target="_blank" rel="noreferrer"><Link2 size={14} />LinkedIn</a> : null}
      {r.lead_id
        ? <a className="btn sm" href={`/studio/leads/${r.lead_id}`} onClick={(e) => { e.preventDefault(); go(`/leads/${r.lead_id}`); }}><ExternalLink size={14} />Open lead</a>
        : <button className="btn sm primary" disabled={busy} onClick={toLead}><UserPlus size={14} />Make it a lead</button>}
    </div>
  );
}


const KINDS: [string, string][] = [['met', 'Met in person'], ['call', 'Call'], ['email', 'Email'], ['whatsapp', 'WhatsApp'], ['meeting', 'Meeting'], ['linkedin', 'LinkedIn'], ['other', 'Other']];
const kindLabel = (k: string) => KINDS.find(([v]) => v === k)?.[1] ?? k;

/** Conversation history with a contact, newest first, and "Add touchpoint" to log the latest one and set the next. */
function Touchpoints({ r, patch, reload }: { r: any; patch: (v: Record<string, any>) => void; reload: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const blank = () => ({ at: lagosToday(), kind: 'call', summary: '', next_touch: '', next_touch_note: '' });
  const [f, setF] = useState<Record<string, string>>(blank);
  const load = () => api<{ rows: any[] }>(`/contacts/${r.id}/touches`).then((x) => setRows(x.rows)).catch(() => setRows([]));
  useEffect(() => { load(); }, [r.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!f.summary.trim()) { toast('Say what the conversation was about', 'err'); return; }
    try {
      const x = await api<any>(`/contacts/${r.id}/touches`, { body: f });
      patch({ last_touch: x.contact.last_touch, next_touch: x.contact.next_touch, next_touch_note: x.contact.next_touch_note, status: x.contact.status });
      setRows([x.touch, ...(rows ?? [])].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)));
      setF(blank()); setAdding(false); toast('Touchpoint added'); reload();
    } catch (e: any) { toast(e.message, 'err'); }
  };
  const del = async (t: any) => {
    try { await api(`/contacts/${r.id}/touches/${t.id}`, { method: 'DELETE' }); setRows((rows ?? []).filter((x) => x.id !== t.id)); toast('Removed'); reload(); }
    catch (e: any) { toast(e.message, 'err'); }
  };
  const last = rows?.[0];
  const shown = all ? rows ?? [] : (rows ?? []).slice(0, 3);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="touches">
      <div className="touches-head">
        <h3>Touchpoints</h3>
        {!adding ? <button className="btn sm primary" onClick={() => setAdding(true)}><MessageSquarePlus size={14} />Add touchpoint</button> : null}
      </div>
      <div className="touch-next">
        <CalendarClock size={15} />
        {r.next_touch ? <span><strong>Next touch: {fmtDate(r.next_touch)}</strong>{r.next_touch_note ? ` · ${r.next_touch_note}` : ''}</span> : <span className="muted">No next touch set</span>}
      </div>
      {adding ? (
        <div className="touch-form">
          <div className="touch-grid">
            <label>Date<input type="date" value={f.at} onChange={set('at')} /></label>
            <label>How<select value={f.kind} onChange={set('kind')}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          <label>What was the conversation about?<textarea rows={3} value={f.summary} onChange={set('summary')} placeholder="What they said, what you agreed, anything worth remembering" /></label>
          <div className="touch-grid">
            <label>Next touch on<input type="date" value={f.next_touch} onChange={set('next_touch')} /></label>
            <label>Next touch: what to do<input value={f.next_touch_note} onChange={set('next_touch_note')} placeholder="Send the proposal, call after their launch…" /></label>
          </div>
          <div className="touch-actions"><button className="btn sm ghost" onClick={() => { setAdding(false); setF(blank()); }}>Cancel</button><button className="btn sm primary" onClick={save}>Save touchpoint</button></div>
        </div>
      ) : null}
      {rows === null ? <p className="muted small">Loading…</p> : !rows.length ? <p className="muted small">No conversations logged yet. Add the first one, for example where you met.</p> : (
        <>
          {last && !adding ? <p className="muted small" style={{ margin: '0 0 8px' }}>Last conversation: {fmtDate(last.at)} ({kindLabel(last.kind).toLowerCase()})</p> : null}
          <ol className="touch-list">{shown.map((t: any) => (
            <li key={t.id}>
              <div className="touch-meta"><strong>{fmtDate(t.at)}</strong> · {kindLabel(t.kind)}{t.created_by ? <span className="muted"> · {t.created_by}</span> : null}
                <Confirm text="Remove this touchpoint?" className="link-btn" onYes={() => del(t)}>Remove</Confirm></div>
              <p className="pre">{t.summary}</p>
              {t.next_touch || t.next_touch_note ? <p className="muted small">Next: {t.next_touch ? fmtDate(t.next_touch) : ''}{t.next_touch_note ? `${t.next_touch ? ' · ' : ''}${t.next_touch_note}` : ''}</p> : null}
            </li>
          ))}</ol>
          {rows.length > 3 ? <button className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button> : null}
        </>
      )}
    </section>
  );
}

export function Contacts() {
  const [view, setView] = useState('all');
  const params: Record<string, string> = view === 'due' ? { due: 'now' } : view === 'later' ? { due: 'later' } : view === 'all' ? {} : { status: view };
  return (
    <ResourcePage res="contacts" entity="contacts" title="Contacts"
      sub="People we meet at events and in person: potential clients, not current ones. Where we met, how to reach them, what they do and the next touch to have with them."
      writeRole="sales" params={params}
      filters={<Tabs value={view} onChange={setView} tabs={[['all', 'All'], ['due', 'Due now'], ['later', 'Coming up'], ['Interested', 'Interested'], ['Became a lead', 'Became leads']]} />}
      defaults={{ status: 'New', met_on: lagosToday() }}
      columns={[
        { key: 'name', label: 'Contact', render: (r) => <><strong>{r.name}</strong><div className="muted small">{[r.role, r.company].filter(Boolean).join(', ')}</div></> },
        { key: 'what_they_do', label: 'What they do', render: (r) => <span className="small clamp-2">{r.what_they_do || ''}</span> },
        { key: 'met_at', label: 'Where we met', render: (r) => <>{r.met_at || ''}<div className="muted small">{r.met_on ? fmtDate(r.met_on) : ''}</div></> },
        { key: 'next_touch', label: 'Next touch', render: (r) => <NextTouch r={r} /> },
        { key: 'status', label: 'Status', render: (r) => <Status s={r.status} /> },
      ]}
      fields={FIELDS}
      drawerExtra={(r, reload, patch) => <><ContactActions r={r} reload={reload} patch={patch} /><Touchpoints r={r} patch={patch} reload={reload} /></>}
    />
  );
}
