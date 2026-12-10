import React, { useState } from 'react';
import { Bot, KeyRound, Play, Search, Send } from 'lucide-react';
import { api, can } from '../api';
import { Badge, Card, Loading, useData, useToast, useUser } from '../ui';

/* The AI writer (10 Dec 2026): researches each found company's website, writes its own first email and two
 * follow-ups, and hands them to LeadsHunter. Plus the lead sources besides Google Maps (Serper, OpenStreetMap). */

const RESULT: Record<string, [string, string]> = {
  queued: ['Email queued', 'green'], rejected: ['Not a fit', 'default'], already: ['Already written', 'default'],
  dropped: ['Skipped', 'default'], failed: ['Failed', 'red'], 'no-site': ['Site unreadable', 'amber'],
};

export function AiWriterCard() {
  const toast = useToast();
  const user = useUser();
  const admin = can(user, 'admin');
  const { data, reload } = useData(() => api('/ai-writer'), []);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Card><Loading /></Card>;
  const c = data.config, st = data.stats.today ?? {}, src = data.sources, sent = data.sentToday;
  const researched = Object.values(st as Record<string, number>).reduce((a, b) => a + b, 0);
  const save = async (body: any, msg: string) => { try { await api('/ai-writer', { method: 'PUT', body }); toast(msg); reload(); } catch (x: any) { toast(x.message, 'err'); } };
  const saveKey = async (k: string) => {
    setBusy('key');
    try { const r = await api('/serper-key', { method: 'PUT', body: { key: k } }); toast(r.set ? 'Serper key works. AI web search is on.' : 'Serper key removed'); setKey(''); reload(); }
    catch (x: any) { toast(x.message, 'err'); } finally { setBusy(''); }
  };
  const runNow = async () => {
    setBusy('run');
    try { const r = await api('/ai-writer/run', { body: { limit: 3 } }); const o = r.result.outcomes ?? []; toast(o.length ? `${o.filter((x: any) => x.result === 'queued').length} of ${o.length} researched companies got an email` : String(r.result.skipped ?? 'Nothing to write')); reload(); }
    catch (x: any) { toast(x.message, 'err'); } finally { setBusy(''); }
  };
  return (
    <Card className="ai-writer" title={<span className="ap-title"><Bot size={16} />AI writer <Badge tone={c.enabled ? 'green' : 'default'}>{c.enabled ? 'on' : 'paused'}</Badge></span>}
      actions={admin ? <div className="row gap">
        <button className="btn sm ghost" disabled={!!busy} onClick={runNow}><Play size={14} />{busy === 'run' ? 'Researching…' : 'Run 3 now'}</button>
        <button className="btn sm" onClick={() => save({ enabled: !c.enabled }, c.enabled ? 'AI writer paused' : 'AI writer on')}>{c.enabled ? 'Pause' : 'Turn on'}</button>
      </div> : null}>
      <p className="muted small">Every few minutes it reads a found company’s website, works out what would help them most (a web app, a website or software), writes a first email and two follow-ups for them, and hands them to LeadsHunter, which sends inside the daily limit. Clients abroad first. It only offers a demo: you make every demo yourself.</p>
      <div className="aiw-stats">
        <div><b>{st.queued ?? 0}</b><span>emails written today</span><em>target {c.perDay}</em></div>
        <div><b>{researched}</b><span>companies researched</span><em>{st.rejected ?? 0} not a fit</em></div>
        <div><b>{(sent.first ?? 0) + (sent.follow ?? 0)}</b><span>sent today</span><em>{sent.first ?? 0} first · {sent.follow ?? 0} follow-ups</em></div>
        <div><b>{src.maps + src.serper + src.osm}</b><span>searches today</span><em>Maps {src.maps} · Serper {src.serper} · OSM {src.osm}</em></div>
      </div>
      {admin ? <div className="aiw-settings">
        <label className="field"><span>Emails to write a day</span>
          <input type="number" min={1} max={150} defaultValue={c.perDay} onBlur={(e) => { const v = Number(e.target.value); if (v && v !== c.perDay) save({ perDay: v }, `Target set to ${v} a day`); }} /></label>
        <label className="field"><span><Search size={13} /> Serper web search {src.serperSet ? <Badge tone="green">on {src.serperHint}</Badge> : <Badge>not set</Badge>}</span>
          <div className="row gap">
            <input type="password" autoComplete="off" placeholder={src.serperSet ? 'Paste a new key to replace it' : 'Paste your Serper API key'} value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn sm primary" disabled={!key.trim() || busy === 'key'} onClick={() => saveKey(key)}><KeyRound size={14} />{busy === 'key' ? 'Checking…' : 'Save'}</button>
            {src.serperSet ? <button className="btn sm ghost" onClick={() => saveKey('')}>Remove</button> : null}
          </div>
          <em className="muted small">Sign up at serper.dev (2,500 searches free, then about $1 per 1,000), copy the API key from the dashboard and paste it here. {src.serperSet ? `${src.serperMonth} searches this month, up to ${src.serperPerDay} a day.` : 'Until then it uses Google Maps and OpenStreetMap.'}</em>
        </label>
      </div> : null}
      <div className="aiw-recent">
        <span className="side-label">Latest research</span>
        {!data.stats.recent?.length ? <p className="muted small">Nothing yet. The first companies are researched on the next run.</p> : data.stats.recent.slice(0, 15).map((o: any, i: number) => {
          const [label, tone] = RESULT[o.result] ?? [o.result, 'default'];
          const k = `${o.id}-${i}`;
          return <div key={k} className="aiw-row" onClick={() => setOpen(open === k ? null : k)}>
            <div className="row gap"><b>{o.company}</b><span className="muted small">{[o.city, o.country].filter(Boolean).join(', ')}</span><Badge tone={tone as any}>{label}</Badge></div>
            <div className="muted small">{o.result === 'queued' ? <><Send size={12} /> “{o.subject}” · {o.offer}: {o.build}</> : o.why}</div>
            {open === k && o.body ? <pre className="aiw-body">{o.body}</pre> : null}
            {open === k && o.need ? <div className="small">What they need: {o.need}</div> : null}
          </div>;
        })}
      </div>
    </Card>
  );
}
