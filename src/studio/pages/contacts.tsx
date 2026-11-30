import React, { useState } from 'react';
import { create, fmtDate, update } from '../api';
import { Status, Tabs, useRoute, useToast, type FieldDef } from '../ui';
import { ResourcePage } from './resource';
import { ExternalLink, Globe, Link2, Mail, Phone, UserPlus } from 'lucide-react';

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
      drawerExtra={(r, reload, patch) => <ContactActions r={r} reload={reload} patch={patch} />}
    />
  );
}
