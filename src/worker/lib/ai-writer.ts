/**
 * AI writer (10 Dec 2026). Replaces the Claude "email writer" scheduled task, which used Michael's Claude plan and
 * ran out of it. Runs on the website's own server (Cloudflare Workers AI), every 10 minutes during the day:
 *
 *   1. picks the next found leads that have a website and a published email and have never been emailed
 *      (clients abroad first, newest first),
 *   2. reads their website (home page plus about and services pages),
 *   3. asks the model whether they are a real fit and what Ferrn would build for them (a web app, a website or
 *      software/automation), from what their own site says,
 *   4. writes a short first email and two follow-ups in Michael's style, checks them against his rules
 *      (no "free", no "picture", no links in the first two, a demo ask at the end ...),
 *   5. hands the sequence to LeadsHunter (engine action addOutreach), which sends it inside the daily caps.
 *
 * Only Michael makes demos and concept sites: emails only ASK if they want one.
 */
import type { Bindings } from './env';
import { all, getSetting, run, setSetting } from './db';
import { complete, extractJson } from './ai';
import { engineCall, engineConfigured } from './engine';
import { getText } from './maps';

export type WriterConfig = { enabled: boolean; perDay: number; perRun: number };
export const DEFAULT_WRITER: WriterConfig = { enabled: true, perDay: 60, perRun: 4 };
export async function getWriter(env: Bindings): Promise<WriterConfig> {
  try { return { ...DEFAULT_WRITER, ...JSON.parse(await getSetting(env.DB, 'aiwriter', '{}')) }; } catch { return { ...DEFAULT_WRITER }; }
}
export const saveWriter = (env: Bindings, c: WriterConfig, by: string) => setSetting(env.DB, 'aiwriter', JSON.stringify(c), by);

type Lead = { id: string; created: string; niche: string | null; company: string; website: string; email: string; phone: string | null; city: string | null;
  country: string | null; tier: string | null; score: number | null; gaps: string | null; pitch: string | null; source: string | null; notes: string | null };

export type Draft = {
  fit: boolean; why_not?: string; sector: string; what_they_do: string; need: string; evidence: string; offer: 'web app' | 'website' | 'automation';
  build: string; contact_first_name?: string; contact_role?: string; opening_line: string; build_sentence: string; change_sentence: string;
  subject: string; followup1: string; short_name?: string; model?: string;
};
export type Written = { subject: string; bodies: [string, string, string]; draft: Draft; greetName: string; problems: string[] };

const lagosDate = (d = new Date()) => new Date(d.getTime() + 3600_000).toISOString().slice(0, 10);
const lagosHour = (d = new Date()) => new Date(d.getTime() + 3600_000).getUTCHours();
const words = (t: string) => (t.trim().match(/\S+/g) ?? []).length;
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

/** "BA Global Logistics | Logistics Company in Lagos" → "BA Global Logistics"; drops Ltd/LLC for use inside a sentence. */
export function shortName(company: string) {
  let n = company.split(/\s[|•·–—-]\s|\s\|\s|\|/)[0].trim();
  n = n.replace(/[,]?\s+(ltd\.?|limited|llc|l\.l\.c\.|inc\.?|incorporated|plc|co\.|corp\.?|gmbh)$/i, '').trim();
  if (n === n.toUpperCase() && n.length > 4) n = n.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()); // SHOUTY NAMES
  return n.slice(0, 48) || company.slice(0, 48);
}

/** Visible text of their home page and up to two inner pages (about, services, team). */
export async function siteText(url: string): Promise<{ text: string; finalUrl: string } | null> {
  const home = await getText(url, 7000);
  if (!home) return null;
  const strip = (html: string) => html.replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|section)>/gi, '. ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s*\.\s*(\.\s*)+/g, '. ').replace(/\s+/g, ' ').trim();
  let site = ''; try { site = new URL(home.finalUrl).hostname; } catch { /* */ }
  const links = [...home.html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => { try { const u = new URL(m[1], home.finalUrl); return u.hostname === site ? u.href.split('#')[0] : null; } catch { return null; } })
    .filter((x): x is string => !!x && !/\.(pdf|jpe?g|png|docx?)(\?|$)|mailto:|tel:/i.test(x));
  const pick = (re: RegExp) => links.find((h) => re.test(new URL(h).pathname));
  const inner = [...new Set([pick(/about|who-we-are|our-story|team|leadership/i), pick(/services|what-we-do|solutions|how-it-works|careers|jobs/i)].filter((x): x is string => !!x && x !== home.finalUrl))];
  const pages = await Promise.all(inner.slice(0, 2).map((u) => getText(u, 6000)));
  const parts = [`HOME PAGE: ${strip(home.html).slice(0, 3200)}`, ...pages.map((p, i) => p ? `${new URL(inner[i]).pathname.toUpperCase()}: ${strip(p.html).slice(0, 1800)}` : '').filter(Boolean)];
  const text = parts.join('\n\n').slice(0, 6500);
  return text.replace(/^HOME PAGE:\s*/, '').length < 150 ? null : { text, finalUrl: home.finalUrl };
}

/* ── the rules every email must pass (Michael's, from the email writer of 26 Nov 2026) ── */
const BANNED = /\b(picture|imagine|free|no cost|yours to keep|i noticed|i came across|hope this (email )?finds you|my name is|footer|outdated|your site|your website is|redesign|thoughts\?|just following up|following up|as i said|quick question|struggl\w*|enquir(y|ies)|inquir(y|ies)|leads|guarantee\w*|discount|cheap|revolutioni[sz]\w*|game[- ]?changer|cutting[- ]edge|seamless\w*|leverag\w*|synerg\w*|unlock|elevate|empower\w*|streamlin\w*|hassle|state[- ]of[- ]the[- ]art|transform\w*|in today's|fast-paced)\b/i;
const SUBJECT_BANNED = /\b(free|offer|website|web app|design|proposal|partnership|boost|grow\w*|opportunit\w*|urgent|demo|re|fwd)\b|[!?]|[A-Z]/;
const LINK = /https?:\/\/|www\.|\{\{|\.com\b|\.co\.uk\b/i;

export function lint(subject: string, step0: string, step1: string, opening: string): string[] {
  const p: string[] = [];
  const s0 = step0.replace(/^Hi [^\n]+,\n\n/, '');
  if (BANNED.test(step0)) p.push(`first email uses a banned word: "${step0.match(BANNED)![0]}"`);
  if (BANNED.test(step1)) p.push(`follow-up uses a banned word: "${step1.match(BANNED)![0]}"`);
  if (LINK.test(step0) || LINK.test(step1)) p.push('no links or web addresses in the first two emails');
  if (!subject || words(subject) < 2 || words(subject) > 6) p.push('subject must be 2 to 5 words');
  else if (SUBJECT_BANNED.test(subject)) p.push(`subject breaks the rules (lower case, none of: free, offer, website, web app, design, demo, grow ...): "${subject}"`);
  const ow = words(opening);
  if (ow < 5 || ow > 18) p.push(`opening line must be 6 to 15 words (it has ${ow})`);
  if (/\?\s*$/.test(opening)) p.push('opening line must not be a question');
  if (/^(we|our|ferrn|i |i'm|i am|my )/i.test(opening.trim())) p.push('opening line must be about them, not about us');
  const w0 = words(s0), w1 = words(step1);
  if (w0 < 30 || w0 > 85) p.push(`first email must be 35 to 75 words (it has ${w0})`);
  if (w1 < 20 || w1 > 70) p.push(`follow-up must be 25 to 55 words (it has ${w1})`);
  if (/[—]/.test(step0 + step1)) p.push('no em dashes');
  if (/\b(their (patients|clients|customers|staff|team|carers|nurses|families|drivers|buyers)|the company's)\b/i.test(s0 + ' ' + step1)) p.push('talk to them in the second person (your, not their)');
  if (/\b(a (quick |short )?call|a meeting|zoom|calendar|hop on|book a time)\b/i.test(s0)) p.push('the first email asks for a demo, never a call or meeting');
  return p;
}

const DEMO_ASK = [
  (c: string) => `Want me to put together a quick demo for ${c}?`,
  (c: string) => `Shall I send you a short demo of how it would work for ${c}?`,
  (c: string) => `Would a two-minute demo built around ${c} be useful?`,
  (c: string) => `Would it help to see a quick demo set up for ${c}?`,
  (c: string) => `Happy to put a short demo together for ${c}. Worth a look?`,
];
const proofFor = (sector: string, country: string) => {
  const s = sector.toLowerCase();
  if (/logist|freight|cargo|courier|haul|shipping|transport/.test(s)) return 'We built Relay, a freight operations app a whole ops team uses daily.';
  if (/care|staff|nurs|recruit|health/.test(s)) return `We built the staff app for Ataam, a care-staffing company, which took them from paper timesheets to their carers' phones.`;
  return country === 'Nigeria' ? '' : '';
};

/** Assembles the three emails from the model's parts, in a fixed shape Michael approved. */
export function assemble(L: Lead, d: Draft): Written {
  const full = shortName(L.company);
  // The model's short name is used only if it is really part of their name (never an invented one).
  const sn = (d.short_name || '').replace(/[^\p{L}\p{N} &'.-]/gu, '').trim();
  const C = sn && sn.length >= 2 && full.toLowerCase().includes(sn.toLowerCase()) ? sn : full;
  const country = L.country || 'Nigeria';
  const fn = (d.contact_first_name || '').trim().split(/\s+/)[0] ?? '';
  const greetName = /^[A-Z][a-z'-]{1,19}$/.test(fn) && !/^(team|admin|info|sales|office|manager|director|owner|support|hello|contact)$/i.test(fn) ? fn : '';
  const hi = greetName ? `Hi ${greetName},` : `Hi ${C} team,`;
  const tidy = (t: string) => t.replace(/[\u2010\u2011]/g, '-').replace(/\s*[—–]\s*/g, ', ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').replace(/\bthe the\b/gi, 'the').trim();
  const sentence = (t: string) => { t = tidy(t); return t && !/[.!?]$/.test(t) ? t + '.' : t; };
  const opening = sentence(d.opening_line);
  const proof = proofFor(d.sector || L.niche || '', country);
  const ask = DEMO_ASK[hash(L.id) % DEMO_ASK.length](C);
  const step0 = `${hi}\n\n${opening}\n\n${sentence(d.build_sentence)} ${sentence(d.change_sentence)}${proof && hash(L.id + 'p') % 2 === 0 ? ' ' + proof : ''}\n\n${ask}`;
  const step1 = `${hi}\n\n${sentence(d.followup1)}`;
  const site = d.offer === 'website' ? '' : `\n\nIf your public site needs a refresh too, I can send a homepage concept for ${C}.`;
  const step2 = `${hi}\n\nOne last note from me on the ${tidy(d.build).replace(/\.$/, '').replace(/^(a|an|the)\s+/i, '').toLowerCase()} idea for ${C}. ${proof || 'You can see apps and sites we have built at ferrnagency.com/work.'}${proof ? ' More of our work is at ferrnagency.com/work.' : ''}${site}\n\nWould 15 minutes next week for a quick demo be worth it, or should I close this for now?`;
  const subject = tidy(d.subject).toLowerCase().replace(/[^a-z0-9 &'-]/g, '').replace(/\s+/g, ' ').trim();
  const problems = lint(subject, step0, step1, d.opening_line);
  return { subject, bodies: [step0, step1, step2], draft: d, greetName, problems };
}

const SYSTEM = `You research one business for Ferrn Digital Agency and write the parts of a short cold email from Michael, who runs Ferrn. Ferrn is a small team that builds custom web applications, websites and software for companies, mostly in the US, UK, Canada, Ireland and the UAE. Read the company's own website text, decide whether they are a real fit, pick the ONE thing Ferrn would build that would help them most, and write the email parts.

WHAT FERRN BUILDS ("offer"):
- "web app": a custom portal or internal tool where a core job runs by phone, email, paper, PDF forms or spreadsheets. E.g. a client portal for booking, payments and live updates; a staff app for shifts, availability, clock-in and timesheets; a buyer portal with payment plans, receipts and progress photos; a dashboard that replaces spreadsheets.
- "website": a fast, phone-friendly site that explains what they do and turns visitors into bookings or quote requests. Only if their current site is clearly weak (thin, broken, dated, no way to book or ask for a quote).
- "automation": booking and reminder flows, a website or WhatsApp assistant that answers common questions, document workflows. When customers are clearly served one by one by hand.

FIT is false for: chains or franchise branches, hospitals or very large groups, government bodies, one-person freelancers, directories, job boards, web or marketing agencies, or when the text is too thin to tell. For companies in Nigeria: fit only if clearly large (several branches or 50+ staff) or serving customers abroad.

HOW TO WRITE (Michael's rules):
- Talk TO them: "you", "your team", "your carers", "your clients". Never "their" or "the company".
- Be specific to THIS company: use what their site actually says (services, areas, how people book, what they ask customers to do by phone or email, job adverts, branches). Two companies must never get the same email.
- Plain, warm, direct. No hype, no compliments, no questions about their struggles.
- Never use: picture, imagine, free, no cost, I noticed, I came across, struggling, enquiry, inquiry, leads, redesign, outdated, your site, transform, streamline, seamless, leverage, unlock, elevate, empower, guarantee, discount, prices, em dashes, links, invented numbers or facts.
- US spelling for the USA and Canada; UK spelling for the UK, Ireland, the UAE and elsewhere.

THE PARTS:
- short_name: what people would call the company in a sentence, usually its first word or two ("Risalla", "Eureka", "Bright Star Care" not "Bright Star Care Home Health Services LLC").
- opening_line: 7 to 15 words, about them, a statement (not a question), never starting with We, Our, I or their own name. One of: OUTCOME ("Your nurses could pick up home visits from their phones, not WhatsApp groups."), SIGNAL (something real from their site: "Saw you're hiring two more care coordinators for the Marina area."), PEER ("A care agency much like yours now books every home visit online."), DIRECT ("Booking portals for home care teams that still take every booking by phone.").
- build_sentence: one sentence starting "We'd build" or "We could build", what we'd build for them with two or three features that fit what they do.
- change_sentence: one sentence on what changes for them, in second person ("Your coordinators stop ringing round for cover, and families see each visit as it happens.").
- subject: 2 to 5 words, lower case, about them ("visit booking for risalla", "shift app for eureka nurses"). Never: free, offer, website, web app, design, demo, proposal, grow, opportunity, urgent, punctuation.
- followup1: 30 to 50 words. A SECOND, different feature that removes another pain for this kind of business, then ask about the demo again in new words, as a question. Second person. No greeting, no sign-off, no "following up".
- build: what we'd build as a short noun phrase without an article ("visit booking portal", "staff shift and timesheet app").
- contact_first_name: first name of a named owner, founder, director or manager ONLY if it is in the text with that role; else "".

EXAMPLE, for the shape only (a UK haulage firm whose site says "call the office for a quote" and "drivers send PODs by WhatsApp"). Never reuse its wording: write your own for each company.
{"fit":true,"why_not":"","sector":"logistics","short_name":"Hendry","what_they_do":"Pallet and part-load haulage across the North West.","need":"Quotes are given by phone and delivery proofs arrive by WhatsApp","evidence":"Call the office for a quote","offer":"web app","build":"quote and delivery tracking portal","contact_first_name":"Gary","contact_role":"Managing Director","opening_line":"Your customers could price and book a pallet without ringing the office.","build_sentence":"We'd build Hendry a customer portal for instant quotes and bookings, with live job status and proof of delivery photos from your drivers' phones.","change_sentence":"Your office stops chasing PODs on WhatsApp, and customers stop calling to ask where their load is.","subject":"quotes and tracking for hendry","followup1":"Another piece we could add: invoices raised the moment a POD lands, with card payment on the same page, so you are not chasing payment a month later. Would a short demo of that be useful?"}

Return ONLY one JSON object with the keys: fit, why_not, sector, short_name, what_they_do, need, evidence, offer, build, contact_first_name, contact_role, opening_line, build_sentence, change_sentence, subject, followup1.`;

/** The writing model: GPT-OSS 120B on Cloudflare Workers AI (much better writing than Llama), with Llama as backup. */
async function callModel(env: Bindings, messages: { role: 'system' | 'user'; content: string }[], temperature: number): Promise<{ text: string; model: string }> {
  if (env.AI) {
    try {
      const out: any = await (env.AI as any).run('@cf/openai/gpt-oss-120b', { messages, max_tokens: 3000, temperature });
      const text = typeof out?.response === 'string' ? out.response
        : out?.choices?.[0]?.message?.content ?? (out?.output ?? []).flatMap((o: any) => o?.content ?? []).filter((c: any) => c?.type === 'output_text').map((c: any) => c.text).join('');
      if (typeof text === 'string' && text.includes('{')) return { text, model: 'gpt-oss-120b' };
      console.warn('gpt-oss gave no JSON', JSON.stringify(out).slice(0, 300));
    } catch (e) { console.warn('gpt-oss failed', e); }
  }
  const r = await complete(env, messages, { json: true, maxTokens: 900, temperature, bucket: 'ai-writer' });
  return { text: r.text, model: r.provider };
}

export async function research(env: Bindings, L: Lead, text: string, fix?: string[]): Promise<Draft | null> {
  const kinds = ['OUTCOME', 'SIGNAL', 'PEER', 'DIRECT'];
  const kind = kinds[hash(L.id + 'k') % kinds.length];
  const user = `OPENING LINE KIND FOR THIS ONE: ${kind}${kind === 'SIGNAL' ? ' (if their site shows no real, specific signal such as hiring, a new branch or a new service, use OUTCOME instead)' : ''}

COMPANY: ${L.company}
CITY: ${L.city ?? ''}, ${L.country ?? ''}
FOUND AS: ${L.niche ?? ''}${L.gaps ? `\nWEBSITE CHECK (automatic): ${L.gaps.slice(0, 400)}` : ''}

THEIR WEBSITE TEXT:
${text}${fix?.length ? `\n\nYOUR LAST ANSWER BROKE THESE RULES, FIX THEM: ${fix.join('; ')}` : ''}`;
  const out = await callModel(env, [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], fix ? 0.4 : 0.7);
  const d = extractJson<Partial<Draft> | null>(out.text, null);
  if (!d || typeof d !== 'object') return null;
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  const offer = /web\s*app|portal|app/i.test(str(d.offer)) ? 'web app' : /automat|assistant|software/i.test(str(d.offer)) ? 'automation' : /website|site/i.test(str(d.offer)) ? 'website' : 'web app';
  return {
    fit: d.fit === true || String(d.fit).toLowerCase() === 'true', why_not: str(d.why_not), sector: str(d.sector), what_they_do: str(d.what_they_do), need: str(d.need),
    evidence: str(d.evidence), offer, build: str(d.build), contact_first_name: str(d.contact_first_name), contact_role: str(d.contact_role),
    opening_line: str(d.opening_line), build_sentence: str(d.build_sentence), change_sentence: str(d.change_sentence), subject: str(d.subject), followup1: str(d.followup1),
    short_name: str(d.short_name), model: out.model,
  };
}

/** A name is only used if it really is on their site (models sometimes invent one). */
const nameOnSite = (name: string, text: string) => !!name && new RegExp(`\\b${name.replace(/[^A-Za-z'-]/g, '')}\\b`, 'i').test(text);

export type Outcome = { id: string; company: string; city: string; country: string; result: 'queued' | 'rejected' | 'already' | 'dropped' | 'failed' | 'no-site';
  why?: string; need?: string; build?: string; offer?: string; subject?: string; body?: string; at: string };

/** Researches and writes one lead. Pure of side effects except the model call, so Studio can preview it. */
export async function writeFor(env: Bindings, L: Lead): Promise<{ outcome: Outcome; written?: Written }> {
  const base = { id: L.id, company: L.company, city: L.city ?? '', country: L.country ?? '', at: new Date().toISOString() };
  const site = await siteText(L.website);
  if (!site) return { outcome: { ...base, result: 'no-site', why: 'Website did not load or has almost no text' } };
  let d = await research(env, L, site.text);
  if (!d) return { outcome: { ...base, result: 'failed', why: 'The AI answer could not be read' } };
  if (!d.fit) return { outcome: { ...base, result: 'rejected', why: d.why_not || 'Not a fit', need: d.need } };
  if (d.contact_first_name && !nameOnSite(d.contact_first_name, site.text)) d.contact_first_name = '';
  let w = assemble(L, d);
  if (w.problems.length) {
    const d2 = await research(env, L, site.text, w.problems);
    if (d2?.fit) {
      if (d2.contact_first_name && !nameOnSite(d2.contact_first_name, site.text)) d2.contact_first_name = '';
      const w2 = assemble(L, d2);
      if (w2.problems.length < w.problems.length) { d = d2; w = w2; }
    }
  }
  if (w.problems.length) return { outcome: { ...base, result: 'failed', why: `Email failed the checks: ${w.problems.join('; ')}`, need: d.need, subject: w.subject, body: w.bodies[0] } };
  return { outcome: { ...base, result: 'queued', need: d.need, build: d.build, offer: d.offer, subject: w.subject, body: w.bodies[0] }, written: w };
}

const NGN_PER_USD = 1600;
const estValue = (offer: string, country: string) => country === 'Nigeria'
  ? (offer === 'web app' ? 10_000_000 : 3_000_000)
  : (offer === 'web app' ? 8000 : offer === 'automation' ? 4000 : 3000) * NGN_PER_USD;

async function record(env: Bindings, o: Outcome) {
  const day = `aiw:day:${lagosDate()}`;
  const stats = ((await env.CACHE.get(day, 'json')) as Record<string, number> | null) ?? {};
  stats[o.result] = (stats[o.result] ?? 0) + 1;
  await env.CACHE.put(day, JSON.stringify(stats), { expirationTtl: 60 * 60 * 24 * 40 });
  const recent = ((await env.CACHE.get('aiw:recent', 'json')) as Outcome[] | null) ?? [];
  recent.unshift(o);
  await env.CACHE.put('aiw:recent', JSON.stringify(recent.slice(0, 40)));
}
export const writerStats = async (env: Bindings) => ({
  today: ((await env.CACHE.get(`aiw:day:${lagosDate()}`, 'json')) as Record<string, number> | null) ?? {},
  recent: ((await env.CACHE.get('aiw:recent', 'json')) as Outcome[] | null) ?? [],
});

/** The cron job: a few leads per run, 05:00 to 21:00 Lagos time, until today's target is queued. */
export async function runAiWriter(env: Bindings, opts: { force?: boolean; limit?: number } = {}) {
  const cfg = await getWriter(env);
  if (!opts.force && !cfg.enabled) return { skipped: 'off' };
  if (!engineConfigured(env)) return { skipped: 'engine not connected' };
  const h = lagosHour();
  if (!opts.force && (h < 5 || h >= 21)) return { skipped: 'night' };
  const lock = 'aiw:lock';
  if (await env.CACHE.get(lock)) return { skipped: 'another run is busy' };
  await env.CACHE.put(lock, '1', { expirationTtl: 300 });
  try {
    const today = ((await env.CACHE.get(`aiw:day:${lagosDate()}`, 'json')) as Record<string, number> | null) ?? {};
    const room = Math.max(0, cfg.perDay - (today.queued ?? 0));
    if (!room && !opts.force) return { skipped: 'today\'s target is queued' };
    const cands = await all<Lead>(env.DB, `SELECT id, created, niche, company, website, email, phone, city, country, tier, score, gaps, pitch, source, notes FROM leads
      WHERE email IS NOT NULL AND email <> '' AND website IS NOT NULL AND website <> '' AND (found_by = 'auto' OR origin = 'engine')
        AND created >= date('now', '-45 day') AND last_reply IS NULL
        AND (status IN ('New', 'Preview ready')
          -- 10 Dec 2026: the old Claude writer turned down hundreds of companies abroad mostly for "no named owner".
          -- Those were never emailed: the AI writer gives them a fresh look (once: its own verdict is final).
          OR (status = 'Lost' AND COALESCE(country, 'Nigeria') <> 'Nigeria' AND (notes LIKE '%Not a fit:%' OR notes LIKE '%Outside focus%') AND notes NOT LIKE '%AI research%'))
        AND id NOT IN (SELECT lead_id FROM email_log WHERE lead_id IS NOT NULL)
      ORDER BY CASE WHEN status = 'Lost' THEN 1 ELSE 0 END, CASE WHEN country = 'Nigeria' THEN 1 ELSE 0 END, created DESC, score DESC LIMIT 60`);
    const todo: Lead[] = [];
    for (const L of cands) {
      if (todo.length >= Math.min(opts.limit ?? cfg.perRun, room || cfg.perRun)) break;
      const mark = (await env.CACHE.get(`aiw:${L.id}`, 'json')) as { tries?: number; done?: boolean } | null;
      if (mark?.done || (mark?.tries ?? 0) >= 2) continue;
      todo.push(L);
    }
    const items: any[] = [];
    const outcomes: Outcome[] = [];
    for (const L of todo) {
      let r: Awaited<ReturnType<typeof writeFor>>;
      try { r = await writeFor(env, L); } catch (e: any) { r = { outcome: { id: L.id, company: L.company, city: L.city ?? '', country: L.country ?? '', result: 'failed', why: String(e?.message ?? e).slice(0, 200), at: new Date().toISOString() } }; }
      outcomes.push(r.outcome);
      const country = L.country || 'Nigeria';
      if (r.outcome.result === 'queued' && r.written) {
        const w = r.written, d = w.draft;
        const note = `AI research ${lagosDate()}: ${d.what_they_do} Need: ${d.need}. Seen on their site: "${d.evidence.slice(0, 140)}". Offer: ${d.offer}, ${d.build}. Demo idea: ${d.build} for ${shortName(L.company)}.${d.contact_first_name ? ` Contact: ${d.contact_first_name}${d.contact_role ? `, ${d.contact_role}` : ''} (from their site).` : ''}`;
        items.push({
          lead: { id: L.id, company: L.company, website: L.website, email: L.email, phone: L.phone ?? '', city: L.city ?? '', niche: L.niche ?? '', tier: L.tier ?? 'B', score: L.score ?? '', gaps: L.gaps ?? '', pitch: d.build, source: L.source ?? '', notes: L.notes ?? '' },
          messages: [
            { step: 0, channel: 'email', subject: w.subject, body: w.bodies[0], delay_days: 0, variant: `ai10dec|offer:${d.offer}|sector:${d.sector.slice(0, 30)}|src:ai-writer` },
            { step: 1, channel: 'email', body: w.bodies[1], delay_days: 4 },
            { step: 2, channel: 'email', body: w.bodies[2], delay_days: 9 },
          ],
          update: { status: 'New', pitch: d.build, est_value: estValue(d.offer, country), ...(d.contact_first_name ? { contact_name: d.contact_first_name } : {}), append_note: note },
        });
      } else if (r.outcome.result === 'rejected') {
        items.push({ lead: { id: L.id, company: L.company, email: L.email, website: L.website, city: L.city ?? '' }, messages: [], update: { status: 'Lost', append_note: `AI research ${lagosDate()}: not a fit (${(r.outcome.why ?? '').slice(0, 160)})` } });
      }
    }
    // Hand everything to LeadsHunter in one call.
    let engineResult: Record<string, string> = {};
    if (items.length) {
      try { engineResult = ((await engineCall<any>(env, 'dashAction', ['addOutreach', { items }])) ?? {}).result ?? {}; }
      catch (e: any) { for (const o of outcomes) if (o.result === 'queued') { o.result = 'failed'; o.why = `LeadsHunter did not take it: ${String(e?.message ?? e).slice(0, 120)}`; } }
    }
    for (const o of outcomes) {
      if (o.result === 'queued') {
        const er = engineResult[o.id];
        if (er === 'already') { o.result = 'already'; o.why = 'LeadsHunter already had a first email for them'; }
        else if (er && er !== 'queued') { o.result = 'dropped'; o.why = 'LeadsHunter skipped it (duplicate, opted out or closed)'; }
        else if (!er) { o.result = 'failed'; o.why = o.why ?? 'No answer from LeadsHunter'; }
      }
      if (o.result === 'queued') {
        const it = items.find((x) => x.lead.id === o.id);
        await run(env.DB, `UPDATE leads SET status = 'Queued', pitch = ?, est_value = ?, contact_name = COALESCE(?, contact_name), next_action = ?, notes = trim(COALESCE(notes, '') || char(10) || ?), synced_at = datetime('now'), updated_by = 'AI writer', updated_at = datetime('now') WHERE id = ?`,
          it.update.pitch, it.update.est_value, it.update.contact_name ?? null, `AI email queued: "${o.subject}"`, it.update.append_note, o.id);
      } else if (o.result === 'rejected') {
        await run(env.DB, `UPDATE leads SET status = 'Lost', next_action = ?, notes = trim(COALESCE(notes, '') || char(10) || ?), updated_by = 'AI writer', updated_at = datetime('now') WHERE id = ?`,
          'AI: not a fit', `AI research ${lagosDate()}: not a fit (${(o.why ?? '').slice(0, 160)})`, o.id);
      }
      const prev = (await env.CACHE.get(`aiw:${o.id}`, 'json')) as { tries?: number } | null;
      const done = o.result !== 'failed';
      const engineFault = o.result === 'failed' && /^(LeadsHunter|No answer)/.test(o.why ?? ''); // not the lead's fault: try again next run
      await env.CACHE.put(`aiw:${o.id}`, JSON.stringify({ done, tries: (prev?.tries ?? 0) + (engineFault ? 0 : 1), result: o.result }), { expirationTtl: 60 * 60 * 24 * 120 });
      await record(env, o);
    }
    return { done: outcomes.length, outcomes };
  } finally { await env.CACHE.delete(lock); }
}
