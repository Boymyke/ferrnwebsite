/**
 * FERRN COMMAND CENTRE — the engine
 * ------------------------------------------------------------------
 * Runs on Google's servers, free, every 10 minutes:
 *   1. Ingests new leads + messages written by the Claude daily routine
 *      (JSON files dropped into Drive › Ferrn Engine › inbox)
 *   2. Detects replies, bounces and "no thanks" in Gmail
 *   3. Sends queued emails (first touch, follow-ups, replies) inside your
 *      sending window and daily caps, threaded properly
 *   4. Writes the "Ferrn Brief" Google Doc the Claude routine reads
 * It also serves the dashboard web app (Dashboard.html).
 *
 * First run: select `setup` in the toolbar and press Run.
 */

// ───────────────────────────── constants ─────────────────────────────
var TZ = 'Africa/Lagos';

var HEADERS = {
  Leads: ['id', 'created', 'niche', 'company', 'website', 'email', 'phone', 'contact_name', 'role', 'city',
    'tier', 'score', 'gaps', 'pitch', 'est_value', 'status', 'preview_url', 'last_contact', 'last_reply',
    'next_action', 'needs_you', 'needs_you_reason', 'notes', 'source', 'thread_id', 'handler', 'sender'],
  Messages: ['id', 'lead_id', 'step', 'channel', 'to', 'subject', 'body', 'delay_days', 'send_after',
    'created', 'status', 'approved', 'sent_at', 'thread_id', 'gmail_id', 'error', 'from', 'variant'],
  Inbox: ['id', 'lead_id', 'thread_id', 'gmail_id', 'from', 'received_at', 'subject', 'body', 'status',
    'classification', 'handled_at'],
  Suppression: ['email', 'reason', 'added'],
  Settings: ['key', 'value', 'help'],
  Log: ['time', 'level', 'event', 'detail'],
  RFPs: ['id', 'found', 'title', 'buyer', 'country', 'url', 'source', 'deadline', 'budget', 'scope', 'fit_score',
    'fit_reasons', 'requirements', 'risks', 'next_step', 'status', 'notes', 'updated'],
  Previews: ['slug', 'lead_id', 'company', 'file_id', 'url', 'created', 'synced_at', 'bytes'],
  Interactions: ['id', 'found', 'platform', 'url', 'author', 'company', 'lead_id', 'post_text', 'comments']
};
var RFP_STATUSES = ['new', 'reviewing', 'bidding', 'submitted', 'won', 'lost', 'skipped'];

var DEFAULT_SETTINGS = [
  ['AUTO_SEND', 'TRUE', 'TRUE = queued emails send on their own. FALSE = nothing sends until you press Send in the dashboard.'],
  ['HOLD_MINUTES', '30', 'A brand-new first email waits this long in "Sending soon" so you can stop it. 0 = no wait.'],
  ['FROM_ALIAS', 'michael@ferrnagency.com', 'Send-from address. Must be this Google account or a verified Gmail "Send mail as" address. Blank = this account.'],
  ['SENDER_NAME', 'Michael | Ferrn Digital Agency', 'Name people see.'],
  ['TRACK_EMAILS', 'TRUE', 'TRUE = record opens and link clicks (Studio → Emails). FALSE = plain emails, no tracking.'],
  ['TRACKING_BASE', 'https://www.ferrnagency.com', 'Website that records opens and clicks.'],
  ['DAILY_CAP_FIRST', '20', 'Max first-touch emails per day. Keeps your domain out of spam.'],
  ['DAILY_CAP_TOTAL', '40', 'Max emails of any kind per day (first emails, follow-ups and replies).'],
  ['SEND_BATCHES', '08:30-11:30,13:30-16:30', 'Windows for cold emails (first emails and follow-ups), Lagos time. Replies to people who wrote back go out any time in working hours.'],
  ['BATCH_SIZE', '10', 'Max cold emails in each window.'],
  ['GAP_MINUTES', '12', 'Minimum minutes between two cold emails (0 to 8 extra minutes are added so the timing never looks robotic).'],
  ['SEND_DAYS', '1,2,3,4,5', 'Days to send: 1=Mon ... 7=Sun.'],
  ['SEND_START_HOUR', '8', 'Earliest send hour, Lagos time.'],
  ['SEND_END_HOUR', '17', 'Last send hour, Lagos time.'],
  ['VOLUME_FROM', '', 'Second sending address for standard leads (for example this Gmail account). Blank = everything sends from FROM_ALIAS.'],
  ['PREMIUM_RULE', 'A,partner,abroad', 'Leads that always send from FROM_ALIAS: A = Tier A, partner = agency partners, abroad = clients outside Nigeria. Everything else uses VOLUME_FROM.'],
  ['VOLUME_CAP_FIRST', '25', 'Max first emails a day from VOLUME_FROM.'],
  ['AI_CONCEPTS', 'FALSE', 'Michael, 29 Nov 2026: only Michael makes concept websites. FALSE = concept pages written by the Claude runs are ignored and any email with a {{CONCEPT}} placeholder is held for Michael.'],
  ['VOLUME_CAP_TOTAL', '50', 'Max emails a day of any kind from VOLUME_FROM (after warm-up).'],
  ['VOLUME_BATCH_SIZE', '15', 'Max cold emails from VOLUME_FROM in each SEND_BATCHES window.'],
  ['VOLUME_GAP_MINUTES', '8', 'Minimum minutes between two cold emails from VOLUME_FROM (0 to 8 extra added).'],
  ['VOLUME_RAMP', '10,5', 'Warm-up for VOLUME_FROM: first day allowed, then added each sending day, until VOLUME_CAP_TOTAL.'],
  ['VOLUME_START', '', 'Set automatically: the day VOLUME_FROM first sent.'],
  ['SIGNATURE', 'Michael\nFerrn Digital Agency\nferrnagency.com', 'Added under every email.'],
  ['OPT_OUT_LINE', 'P.S. If this isn\'t relevant, just reply "no thanks" and I won\'t email again.', 'Added to first emails and follow-ups.'],
  ['OWNER_NAME', 'Michael', 'Your first name (used in messages).'],
  ['OWNER_WHATSAPP', '', 'Your WhatsApp number, e.g. 2348012345678. Used in replies when a lead wants to chat.'],
  ['MONTHLY_TARGET', '30000000', 'Monthly revenue target (naira).'],
  ['LEADS_PER_RUN', '15', 'New leads the morning routine should find each run.'],
  ['PREVIEWS_PER_RUN', '3', 'Concept websites the morning routine builds each run.'],
  ['NICHES', 'logistics,realestate,school,clinic', 'Niches the routine prospects, in rotation.'],
  ['CITIES', 'Lagos,London,Manchester,Houston,Atlanta,Toronto', 'Cities the routine prospects: Lagos plus abroad markets.'],
  ['PREVIEWS_REPO', '', 'Unused since previews moved to the Ferrn site (kept for old briefs).'],
  ['PREVIEW_BASE_URL', 'https://www.ferrnagency.com/preview', 'Where previews are live: the Ferrn site serves them at <base>/<slug>/.'],
  ['PREVIEWS_FOLDER_ID', '', 'Set automatically: Drive folder holding preview HTML files.'],
  ['ENGINE_FOLDER_ID', '', 'Set by setup().'],
  ['INBOX_FOLDER_ID', '', 'Set by setup().'],
  ['PROCESSED_FOLDER_ID', '', 'Set by setup().'],
  ['BRIEF_DOC_ID', '', 'Set by setup().'],
  ['API_KEY', '', 'Your dashboard access key (set by setup). Paste it into the dashboard Connect screen. Keep it secret.']
];

var STOP_STATUSES = ['Replied', 'Interested', 'Call booked', 'Proposal sent', 'Won', 'Lost', 'Opted out', 'Bounced'];
var CLOSED_STATUSES = ['Won', 'Lost', 'Opted out', 'Bounced'];
var LEAD_EDITABLE = ['niche', 'company', 'website', 'email', 'phone', 'contact_name', 'role', 'city', 'tier', 'score',
  'gaps', 'pitch', 'est_value', 'status', 'preview_url', 'next_action', 'needs_you', 'needs_you_reason', 'notes'];
var OPT_OUT_RE = /\b(unsubscribe|remove me|take me off|stop (emailing|messaging|contacting)|not interested|no thanks|no, thanks|do not (contact|email))\b/i;
var ATTENTION_RE = /\b(call|meet|meeting|zoom|google meet|price|pricing|cost|quote|quotation|how much|budget|proposal|invoice|contract|available|schedule|office|visit)\b/i;

// ───────────────────────────── setup ─────────────────────────────
function setup() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var h = HEADERS[name];
    var current = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
    if (current.join('|') !== h.join('|')) {
      // add any missing headers at the end, keep existing data intact
      var missing = h.filter(function (x) { return current.indexOf(x) === -1; });
      if (!current.filter(String).length) sh.getRange(1, 1, 1, h.length).setValues([h]);
      else if (missing.length) sh.getRange(1, current.length + 1, 1, missing.length).setValues([missing]);
    }
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#0b1b2b').setFontColor('#ffffff');
  });
  var first = ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);

  // settings
  var st = table_('Settings');
  var have = {};
  st.rows.forEach(function (r) { have[r.key] = true; });
  var add = DEFAULT_SETTINGS.filter(function (d) { return !have[d[0]]; })
    .map(function (d) { return { key: d[0], value: d[1], help: d[2] }; });
  if (add.length) appendObjects_('Settings', add);
  ss.getSheetByName('Settings').setColumnWidth(2, 320).setColumnWidth(3, 520);

  // Drive folders + brief doc
  var s = settings_();
  var root = s.ENGINE_FOLDER_ID ? DriveApp.getFolderById(s.ENGINE_FOLDER_ID) : DriveApp.createFolder('Ferrn Engine');
  var inbox = s.INBOX_FOLDER_ID ? DriveApp.getFolderById(s.INBOX_FOLDER_ID) : root.createFolder('inbox');
  var processed = s.PROCESSED_FOLDER_ID ? DriveApp.getFolderById(s.PROCESSED_FOLDER_ID) : root.createFolder('processed');
  var briefId = s.BRIEF_DOC_ID;
  if (!briefId) {
    var doc = DocumentApp.create('Ferrn Brief');
    briefId = doc.getId();
    DriveApp.getFileById(briefId).moveTo(root);
  }
  DriveApp.getFileById(ss.getId()).moveTo(root);
  setSetting_('ENGINE_FOLDER_ID', root.getId());
  setSetting_('INBOX_FOLDER_ID', inbox.getId());
  setSetting_('PROCESSED_FOLDER_ID', processed.getId());
  setSetting_('BRIEF_DOC_ID', briefId);
  if (!settings_().API_KEY) setSetting_('API_KEY', 'fk_' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16));

  // one trigger, every 5 minutes (sending is spaced by GAP_MINUTES, so this only sets the timing grain)
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  PropertiesService.getScriptProperties().setProperty('TICK_EVERY', '5');

  writeBrief_();
  log_('info', 'setup', 'Setup complete. Inbox folder ' + inbox.getId());
  return 'Setup complete. Next: Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone). Your access key is in the Settings tab (API_KEY).';
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Ferrn')
    .addItem('1. Run setup', 'setup')
    .addItem('Run engine now', 'tick')
    .addToUi();
}

// ───────────────────────────── main loop ─────────────────────────────
function tick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    safe_('trigger', ensureTrigger_);
    safe_('schema', ensureSchema_);
    safe_('ingest', ingest_);
    safe_('replies', checkReplies_);
    safe_('stale', markStale_);
    safe_('send', function () { sendDue_(false); });
    safe_('brief', writeBrief_);
  } finally {
    lock.releaseLock();
  }
}

/** Adds new columns and settings to an existing install, once per schema version (no need to rerun setup). */
var SCHEMA_V = '4';
function ensureSchema_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('SCHEMA_V') === SCHEMA_V) return;
  addMissingColumns_();
  var st = table_('Settings'), have = {};
  st.rows.forEach(function (r) { have[r.key] = true; });
  var add = DEFAULT_SETTINGS.filter(function (d) { return !have[d[0]]; }).map(function (d) { return { key: d[0], value: d[1], help: d[2] }; });
  if (add.length) appendObjects_('Settings', add);
  props.setProperty('SCHEMA_V', SCHEMA_V);
  log_('info', 'schema', 'Engine updated to schema ' + SCHEMA_V + (add.length ? ' (new settings: ' + add.map(function (a) { return a.key; }).join(', ') + ')' : ''));
}
function addMissingColumns_() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh || !sh.getLastColumn()) return;
    var current = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var missing = HEADERS[name].filter(function (x) { return current.indexOf(x) === -1; });
    if (missing.length) sh.getRange(1, current.length + 1, 1, missing.length).setValues([missing]);
  });
}

/** Older installs ran every 10 minutes; spaced batches need a 5-minute tick. Swaps the trigger once, by itself. */
function ensureTrigger_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('TICK_EVERY') === '5') return;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  props.setProperty('TICK_EVERY', '5');
  log_('info', 'trigger', 'Engine now checks every 5 minutes (spaced sending)');
}

function safe_(name, fn) {
  try { fn(); } catch (e) { log_('error', name, String(e && e.stack || e)); }
}

// ───────────────────────────── ingest ─────────────────────────────
function ingest_() {
  var s = settings_();
  if (!s.INBOX_FOLDER_ID) return;
  var inbox = DriveApp.getFolderById(s.INBOX_FOLDER_ID);
  var processed = DriveApp.getFolderById(s.PROCESSED_FOLDER_ID);
  var files = inbox.getFiles();
  var list = [];
  while (files.hasNext()) list.push(files.next());
  list.sort(function (a, b) { return a.getDateCreated() - b.getDateCreated(); });
  list.forEach(function (f) {
    try {
      var text = f.getBlob().getDataAsString('UTF-8');
      var data = JSON.parse(text);
      var summary = processBatch_(data);
      log_('info', 'ingest', f.getName() + ': ' + summary);
      f.moveTo(processed);
    } catch (e) {
      log_('error', 'ingest', f.getName() + ': ' + e);
      f.setName('ERROR - ' + f.getName());
      f.moveTo(processed);
    }
  });
}

function processBatch_(data) {
  var leadsT = table_('Leads');
  var now = new Date();
  var keyToId = {};
  var added = 0, dups = 0, msgs = 0, upd = 0;
  var suppressed = suppressionSet_();

  (data.leads || []).forEach(function (L) {
    var key = L.key || L.company;
    var dup = findDuplicate_(leadsT.rows, L);
    if (dup || (L.email && suppressed[String(L.email).trim().toLowerCase()]) || (L.company && suppressed['company:' + String(L.company).trim().toLowerCase()])) { dups++; keyToId[key] = null; return; }
    var row = {};
    HEADERS.Leads.forEach(function (h) { row[h] = L[h] !== undefined ? L[h] : ''; });
    // Leads pushed from Studio keep their id, so the website and the sheet stay one record.
    var keepId = L.id && /^L-[A-Za-z0-9-]{4,24}$/.test(String(L.id)) && !leadsT.rows.some(function (x) { return x.id === L.id; });
    row.id = keepId ? String(L.id) : 'L-' + shortId_();
    row.created = now;
    row.email = String(row.email || '').trim().toLowerCase();
    row.status = L.status || (L.preview_url ? 'Preview ready' : 'New');
    appendObjects_('Leads', [row]);
    leadsT.rows.push(row);
    keyToId[key] = row.id;
    added++;
  });

  leadsT = table_('Leads');
  var byId = indexBy_(leadsT.rows, 'id');

  (data.lead_updates || []).forEach(function (u) {
    var r = byId[u.id];
    if (!r) return;
    var ch = {};
    LEAD_EDITABLE.forEach(function (k) { if (u[k] !== undefined) ch[k] = u[k]; });
    if (u.append_note) ch.notes = (r.notes ? r.notes + '\n' : '') + stamp_() + ' ' + u.append_note;
    updateRow_(leadsT, r, ch);
    upd++;
  });

  var newMsgs = [];
  (data.messages || []).forEach(function (m) {
    var leadId = m.lead_id || keyToId[m.lead_key];
    if (!leadId) return;
    var lead = byId[leadId];
    if (!lead) return;
    var channel = (m.channel || 'email').toLowerCase();
    var to = String(m.to || (channel === 'email' ? lead.email : lead.phone) || '').trim();
    if (!to) return;
    if (channel === 'email' && suppressed[to.toLowerCase()]) return;
    if (CLOSED_STATUSES.indexOf(lead.status) > -1 && String(m.step) !== 'R') return;
    var status = m.status || (channel === 'whatsapp' ? 'wa_pending' : (m.hold ? 'held' : 'queued'));
    if (lead.handler) status = 'held'; // a person took this lead over: AI writes drafts, nothing goes out on its own
    var sendAfter = m.send_after ? new Date(m.send_after) : '';
    var delay = Number(m.delay_days || 0);
    var stepStr = String(m.step === undefined ? 0 : m.step);
    if (!sendAfter) {
      if (stepStr === '0' || stepStr === 'R' || !delay) sendAfter = now;
      else if (lead.last_contact) sendAfter = new Date(new Date(lead.last_contact).getTime() + delay * 86400000);
      // otherwise left blank: scheduled the moment the first message goes out
    }
    newMsgs.push({
      id: 'M-' + shortId_(), lead_id: leadId, step: String(m.step === undefined ? 0 : m.step), channel: channel,
      to: to, subject: m.subject || '', body: m.body || '', delay_days: delay || '', send_after: sendAfter,
      created: now, status: status, approved: '', sent_at: '', thread_id: '', gmail_id: '', error: '', from: '',
      variant: String(m.variant || '').slice(0, 200)
    });
    msgs++;
    if (String(m.step) === '0' && ['New', 'Preview ready'].indexOf(lead.status) > -1) {
      updateRow_(leadsT, lead, { status: channel === 'whatsapp' ? 'WhatsApp ready' : 'Queued' });
    }
  });
  if (newMsgs.length) appendObjects_('Messages', newMsgs);

  if (data.inbox_updates && data.inbox_updates.length) {
    var inT = table_('Inbox');
    var inById = indexBy_(inT.rows, 'id');
    data.inbox_updates.forEach(function (u) {
      var r = inById[u.id];
      if (!r) return;
      var ch = {};
      ['status', 'classification'].forEach(function (k) { if (u[k] !== undefined) ch[k] = u[k]; });
      if (ch.status === 'handled') ch.handled_at = new Date();
      updateRow_(inT, r, ch);
    });
  }
  var msgUpd = 0;
  if (data.message_updates && data.message_updates.length) {
    var mT2 = table_('Messages'), mById = indexBy_(mT2.rows, 'id');
    data.message_updates.slice(0, 300).forEach(function (u) {
      var r = u && mById[String(u.id)];
      if (!r || ['queued', 'held'].indexOf(r.status) === -1 || String(r.step) === 'R') return;
      var ch = {};
      if (typeof u.body === 'string' && u.body.trim()) ch.body = u.body;
      if (typeof u.subject === 'string' && String(r.step) === '0') ch.subject = u.subject;
      if (u.cancel === true) { ch.status = 'cancelled'; ch.error = 'cancelled by the writer: ' + String(u.reason || 'old style'); }
      if (Object.keys(ch).length) { updateRow_(mT2, r, ch); msgUpd++; }
    });
  }
  var aiConcepts = String(settings_().AI_CONCEPTS || 'FALSE').toUpperCase() === 'TRUE';
  if (data.previews && data.previews.length && !aiConcepts) log_('info', 'batch', 'ignored ' + data.previews.length + ' concept page(s): only Michael makes concepts (AI_CONCEPTS is FALSE)');
  var previewsAdded = (data.previews && data.previews.length && aiConcepts) ? addPreviews_(data.previews, leadsT, keyToId) : 0;
  var rfpAdded = (data.rfps && data.rfps.length) ? addRfps_(data.rfps) : 0;
  var rfpUpd = 0;
  (data.rfp_updates || []).slice(0, 50).forEach(function (u) { if (u && u.id && rfpUpdate_(String(u.id), String(u.status || ''), u.note)) rfpUpd++; });
  var intAdded = (data.interactions && data.interactions.length) ? addInteractions_(data.interactions, keyToId) : 0;
  if (data.log) log_('info', 'ai-run', String(data.log).slice(0, 4000));
  return 'leads +' + added + ' (dups ' + dups + '), updates ' + upd + ', messages +' + msgs + (data.message_updates ? ', message edits ' + msgUpd : '') + (data.previews ? ', previews +' + previewsAdded : '') + (data.rfps ? ', rfps +' + rfpAdded : '') + (data.rfp_updates ? ', rfp updates ' + rfpUpd : '') + (data.interactions ? ', interactions +' + intAdded : '');
}

/** The Studio AI writer's hand-off: each item is { lead, messages, update }. A lead the engine does not have yet is
 *  added (keeping its Studio id); a lead that already has a first email is left alone. Returns { summary, result }
 *  where result[id] is queued, already or dropped (duplicate, suppressed or closed). */
function addOutreach_(p) {
  var items = (p.items || []).slice(0, 25);
  var lT = table_('Leads'), byId = indexBy_(lT.rows, 'id');
  var firstOf = function () { var f = {}; table_('Messages').rows.forEach(function (m) { if (String(m.step) === '0') f[m.lead_id] = true; }); return f; };
  var had = firstOf(), result = {}, batch = { leads: [], messages: [], lead_updates: [] };
  items.forEach(function (it) {
    var L = (it && it.lead) || {}, id = String(L.id || '');
    if (!/^L-[A-Za-z0-9-]{4,24}$/.test(id)) return;
    if (had[id]) { result[id] = 'already'; return; }
    if (!byId[id]) batch.leads.push(L);
    (it.messages || []).slice(0, 4).forEach(function (m) { var c = {}; Object.keys(m).forEach(function (k) { c[k] = m[k]; }); c.lead_id = id; delete c.lead_key; batch.messages.push(c); });
    if (it.update) { var u = {}; Object.keys(it.update).forEach(function (k) { u[k] = it.update[k]; }); u.id = id; batch.lead_updates.push(u); }
    result[id] = 'pending';
  });
  var summary = (batch.leads.length || batch.messages.length) ? processBatch_(batch) : 'nothing new';
  var now = firstOf();
  Object.keys(result).forEach(function (id) { if (result[id] === 'pending') result[id] = now[id] ? 'queued' : 'dropped'; });
  log_('info', 'ai-writer', summary);
  return { summary: summary, result: result };
}

// ───────────────────────────── Interactions ─────────────────────────────
// Comment drafts for other people's public posts, found by the morning routine. The Ferrn site files them in
// Studio › Interactions (from getDashboardData). Nothing here posts anything: Michael posts by hand.
function addInteractions_(list, keyToId) {
  ensureSheet_('Interactions');
  var t = table_('Interactions'), seen = {};
  t.rows.forEach(function (r) { seen[String(r.url)] = true; });
  var rows = [];
  list.slice(0, 20).forEach(function (x) {
    var url = String(x.url || '').trim();
    if (!/^https:\/\/(www\.)?(instagram\.com|([a-z]{2,3}\.)?linkedin\.com)\//i.test(url) || seen[url]) return;
    var comments = (x.comments || []).map(function (c) { return String(c).slice(0, 600); }).filter(String).slice(0, 3);
    if (!comments.length) return;
    seen[url] = true;
    rows.push({ id: 'X-' + Utilities.getUuid().slice(0, 8), found: new Date(), platform: /linkedin/i.test(url) ? 'linkedin' : 'instagram', url: url,
      author: String(x.author || '').slice(0, 120), company: String(x.company || '').slice(0, 160),
      lead_id: x.lead_id || (x.lead_key && keyToId ? keyToId[x.lead_key] : '') || '', post_text: String(x.post_text || '').slice(0, 2000),
      comments: JSON.stringify(comments) });
  });
  if (rows.length) appendObjects_('Interactions', rows);
  return rows.length;
}
function interactionRows_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Interactions');
  if (!sh) return [];
  return table_('Interactions').rows.slice(-60).map(function (r) {
    var c = []; try { c = JSON.parse(r.comments || '[]'); } catch (e) {}
    return { id: r.id, found: iso_(r.found), platform: r.platform, url: r.url, author: r.author, company: r.company, lead_id: r.lead_id, post_text: r.post_text, comments: c };
  });
}

// ───────────────────────────── Previews ─────────────────────────────
// The morning routine puts concept sites in the batch as {slug, lead_id|key, company, html} (one self-contained page).
// They are kept as HTML files in Drive › Ferrn Engine › previews, and the Ferrn site pulls them every 10 minutes
// (getPreviews → R2) and serves them at PREVIEW_BASE_URL + '/' + slug + '/'. No git, no Pages.
function previewsFolder_() {
  var s = settings_();
  if (s.PREVIEWS_FOLDER_ID) { try { return DriveApp.getFolderById(s.PREVIEWS_FOLDER_ID); } catch (e) {} }
  var inbox = DriveApp.getFolderById(s.INBOX_FOLDER_ID);
  var parents = inbox.getParents();
  var root = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var it = root.getFoldersByName('previews');
  var f = it.hasNext() ? it.next() : root.createFolder('previews');
  setSetting_('PREVIEWS_FOLDER_ID', f.getId());
  return f;
}
function addPreviews_(list, leadsT, keyToId) {
  ensureSheet_('Previews');
  var t = table_('Previews'), bySlug = indexBy_(t.rows, 'slug');
  var leads = indexBy_(leadsT.rows, 'id');
  var folder = previewsFolder_();
  var base = String(settings_().PREVIEW_BASE_URL || '').replace(/\/+$/, '');
  var now = new Date(), n = 0;
  list.slice(0, 10).forEach(function (pv) {
    if (!pv || !pv.html || String(pv.html).length < 200 || String(pv.html).length > 400000) return;
    var slug = String(pv.slug || pv.company || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!slug) return;
    var leadId = pv.lead_id || (pv.key && keyToId[pv.key]) || '';
    var url = base ? base + '/' + slug + '/' : '';
    var file;
    if (bySlug[slug] && bySlug[slug].file_id) {
      try { file = DriveApp.getFileById(bySlug[slug].file_id); file.setContent(String(pv.html)); } catch (e) { file = null; }
    }
    if (!file) file = folder.createFile(slug + '.html', String(pv.html), 'text/html');
    var row = { slug: slug, lead_id: leadId, company: String(pv.company || '').slice(0, 200), file_id: file.getId(), url: url, created: now, synced_at: '', bytes: String(pv.html).length };
    if (bySlug[slug]) updateRow_(t, bySlug[slug], row); else { appendObjects_('Previews', [row]); t.rows.push(row); bySlug[slug] = row; }
    if (leadId && leads[leadId] && url) {
      var ch = { preview_url: url };
      if (['New', 'Queued'].indexOf(leads[leadId].status) > -1) ch.status = 'Preview ready';
      updateRow_(leadsT, leads[leadId], ch);
    }
    n++;
  });
  return n;
}
/** Previews the Ferrn site has not stored yet (API: getPreviews). Returns at most 3 with their HTML. */
function getPreviews() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Previews');
  if (!sh) return [];
  var out = [];
  table_('Previews').rows.filter(function (r) { return !r.synced_at; }).slice(0, 3).forEach(function (r) {
    try { out.push({ slug: r.slug, lead_id: r.lead_id, company: r.company, html: DriveApp.getFileById(r.file_id).getBlob().getDataAsString('UTF-8') }); }
    catch (e) { log_('error', 'previews', r.slug + ': ' + e); }
  });
  return out;
}

// ───────────────────────────── RFPs ─────────────────────────────
// Written by the RFP scout routine (rfps-<date>.json in the inbox). Michael reviews them in Studio → RFPs.
function ensureSheet_(name) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, HEADERS[name].length).setFontWeight('bold').setBackground('#0b1b2b').setFontColor('#ffffff');
  return sh;
}
/** Adds any header in HEADERS[name] the sheet doesn't have yet (new columns after an update). Returns a fresh table. */
function ensureColumns_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  var have = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var missing = HEADERS[name].filter(function (h) { return have.indexOf(h) === -1; });
  if (missing.length) {
    sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground('#0b1b2b').setFontColor('#ffffff');
  }
  return table_(name);
}
function rfpKey_(r) {
  var u = String(r.url || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  return u || (norm_(r.title) + '|' + norm_(r.buyer));
}
function addRfps_(list) {
  ensureSheet_('RFPs');
  var t = table_('RFPs');
  var seen = {};
  t.rows.forEach(function (r) { seen[rfpKey_(r)] = true; seen[norm_(r.title) + '|' + norm_(r.buyer)] = true; });
  var now = new Date(), rows = [];
  list.slice(0, 40).forEach(function (r) {
    if (!r || !r.title || !r.url) return;
    var k = rfpKey_(r), k2 = norm_(r.title) + '|' + norm_(r.buyer);
    if (seen[k] || seen[k2]) return;
    seen[k] = seen[k2] = true;
    var dl = r.deadline ? new Date(r.deadline) : null;
    rows.push({
      id: 'R-' + shortId_(), found: now, title: String(r.title).slice(0, 300), buyer: String(r.buyer || '').slice(0, 200),
      country: String(r.country || '').slice(0, 60), url: String(r.url).slice(0, 500), source: String(r.source || '').slice(0, 200),
      deadline: dl && !isNaN(dl) ? dl : '', budget: String(r.budget || '').slice(0, 120), scope: String(r.scope || '').slice(0, 1500),
      fit_score: Math.max(0, Math.min(100, Number(r.fit_score) || 0)), fit_reasons: String(r.fit_reasons || '').slice(0, 1500),
      requirements: String(r.requirements || '').slice(0, 2000), risks: String(r.risks || '').slice(0, 1500),
      next_step: String(r.next_step || '').slice(0, 500), status: 'new', notes: String(r.notes || '').slice(0, 2000), updated: now
    });
  });
  if (rows.length) appendObjects_('RFPs', rows);
  return rows.length;
}
/** Changes an RFP's status and/or adds a dated note (Studio buttons, and rfp_updates in batch files from the bid writer). */
function rfpUpdate_(id, status, note) {
  if (!(RFP_STATUSES.indexOf(status) > -1 || note)) return false;
  var rt = table_('RFPs'), rr = indexBy_(rt.rows, 'id')[id];
  if (!rr) return false;
  var rch = { updated: new Date() };
  if (RFP_STATUSES.indexOf(status) > -1) rch.status = status;
  if (note) rch.notes = (rr.notes ? rr.notes + '\n' : '') + stamp_() + ' ' + String(note).slice(0, 1000);
  updateRow_(rt, rr, rch);
  return true;
}

function rfpRows_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('RFPs');
  return sh ? table_('RFPs').rows : [];
}

function findDuplicate_(rows, L) {
  var email = String(L.email || '').trim().toLowerCase();
  var dom = domainOf_(L.website);
  var phone = digits_(L.phone);
  var comp = norm_(L.company);
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (email && String(r.email).toLowerCase() === email) return r;
    if (dom && domainOf_(r.website) === dom) return r;
    if (phone && phone.length > 7 && digits_(r.phone).slice(-10) === phone.slice(-10)) return r;
    if (comp && norm_(r.company) === comp) return r;
  }
  return null;
}

// ───────────────────────────── sending ─────────────────────────────
/** Sends what is due, paced so each inbox looks like a person and not a bulk sender.
 *  There can be two senders: FROM_ALIAS (premium: Tier A, partner agencies, clients abroad) and VOLUME_FROM
 *  (standard leads). Each has its own caps, batch size, spacing and (VOLUME_FROM) a warm-up ramp.
 *  - replies to people who wrote back: any time in working hours, up to 3 per tick;
 *  - cold emails (first emails and follow-ups): only inside SEND_BATCHES windows, ONE per sender per tick,
 *    at least the sender's gap (+0 to 8 min) after its previous cold email, at most its batch size per window;
 *    follow-ups and new first emails alternate;
 *  - every lead keeps the sender of its first email for the whole thread.
 *  ignoreWindow (dashboard "send all now") skips windows and spacing but keeps the caps. */
function sendDue_(ignoreWindow) {
  var s = settings_();
  if (!isTrue_(s.AUTO_SEND) && !ignoreWindow) return;
  if (!ignoreWindow && !inWindow_(s)) return;
  var mT = table_('Messages');
  var lT = table_('Leads');
  var leads = indexBy_(lT.rows, 'id');
  var now = new Date();
  var today = dayKey_(now);
  var win = ignoreWindow ? null : batchWindow_(s, now);
  var senders = senders_(s, now);
  var stat = {};
  senders.forEach(function (x) { stat[x.address] = { sentToday: 0, firstToday: 0, coldInWindow: 0, lastCold: null }; });
  mT.rows.forEach(function (m) {
    if (m.status !== 'sent' || m.channel !== 'email' || !m.sent_at) return;
    var at = new Date(m.sent_at);
    if (dayKey_(at) !== today) return;
    var st = stat[String(m.from || senders[0].address).toLowerCase()] || stat[senders[0].address];
    st.sentToday++;
    if (String(m.step) === '0') st.firstToday++;
    if (String(m.step) === 'R') return;
    if (!st.lastCold || at > st.lastCold) st.lastCold = at;
    if (win && at >= win.start && at <= win.end) st.coldInWindow++;
  });
  var holdMs = Number(s.HOLD_MINUTES || 0) * 60000;
  var order = { R: 0, '3': 1, '2': 2, '1': 3, '0': 4 };
  // Follow-ups go first to people who opened; people who never opened get theirs NOOPEN_DELAY_DAYS later.
  var opened = openedLeads_(s, mT);
  var noOpenMs = Number(s.NOOPEN_DELAY_DAYS || 3) * 86400000;
  var isFol = function (m) { var st = String(m.step); return st !== '0' && st !== 'R'; };
  var due = mT.rows.filter(function (m) {
    if (!(m.status === 'queued' && m.channel === 'email' && m.send_after)) return false;
    var at = new Date(m.send_after);
    if (opened && isFol(m) && !opened[m.lead_id]) at = new Date(at.getTime() + noOpenMs);
    return at <= now;
  }).sort(function (a, b) {
    return (order[String(a.step)] || 9) - (order[String(b.step)] || 9) || new Date(a.send_after) - new Date(b.send_after);
  });
  var byKey = {};
  senders.forEach(function (x) { byKey[x.address] = x; });
  var pickSender = function (m) { var L = leads[m.lead_id]; return byKey[senderFor_(L, s, senders)] || senders[0]; };
  // replies first, any sender
  var replies = 0;
  due.filter(function (m) { return String(m.step) === 'R'; }).forEach(function (m) {
    var snd = pickSender(m), st = stat[snd.address];
    if (replies >= 3 || st.sentToday >= snd.capTotal) return;
    if (deliver_(m, leads[m.lead_id], mT, lT, s, snd.address)) { replies++; st.sentToday++; Utilities.sleep(1500); }
  });
  // cold emails, per sender
  senders.forEach(function (snd) {
    var st = stat[snd.address];
    var mine = due.filter(function (m) { return String(m.step) !== 'R' && m.status === 'queued' && pickSender(m) === snd; });
    if (!mine.length) return;
    // 0 to 8 extra minutes; a fast volume sender (gap under 5 minutes) gets 0 to 2, so it can use every 5-minute tick.
    var jmax = snd.volume && snd.gapMs < 5 * 60000 ? 3 : 9;
    var jitter = st.lastCold ? (Math.floor(st.lastCold.getTime() / 60000) * 7919 % jmax) * 60000 : 0;
    var open = ignoreWindow || (win && st.coldInWindow < snd.batch && (!st.lastCold || now - st.lastCold >= snd.gapMs + jitter));
    if (!open) return;
    if (!ignoreWindow) {
      var folOpen = mine.filter(function (m) { return String(m.step) !== '0' && opened && opened[m.lead_id]; });
      var fol = mine.filter(function (m) { return String(m.step) !== '0' && !(opened && opened[m.lead_id]); });
      var fst = mine.filter(function (m) { return String(m.step) === '0'; });
      mine = folOpen.concat(st.coldInWindow % 2 === 0 ? fst.concat(fol) : fol.concat(fst));
    }
    var cold = 0;
    for (var i = 0; i < mine.length; i++) {
      var m = mine[i];
      var isFirst = String(m.step) === '0';
      if (st.sentToday >= snd.capTotal) break;
      if (!ignoreWindow && cold >= 1) break;
      if (ignoreWindow && cold >= 12) break;
      if (isFirst && holdMs && m.approved !== 'Y' && (now - new Date(m.created)) < holdMs) continue;
      if (isFirst && st.firstToday >= snd.capFirst) continue;
      if (!deliver_(m, leads[m.lead_id], mT, lT, s, snd.address)) continue;
      st.sentToday++; cold++;
      if (isFirst) st.firstToday++;
      if (snd.volume && !s.VOLUME_START) { setSetting_('VOLUME_START', today); s.VOLUME_START = today; }
      Utilities.sleep(1500);
    }
  });
}

/** Leads with at least one opened or clicked email, from the Ferrn site's tracking (cached 20 minutes).
 *  Returns null when the site can't be reached, so follow-ups then go on their normal schedule. */
function openedLeads_(s, mT) {
  var cache = null, hit = null;
  try { cache = CacheService.getScriptCache(); hit = cache.get('OPENED_IDS'); } catch (e) { cache = null; }
  var ids = null;
  if (hit) { try { ids = JSON.parse(hit); } catch (e) { ids = null; } }
  if (!ids) {
    try {
      var base = String(s.TRACKING_BASE || 'https://www.ferrnagency.com').replace(/\/$/, '');
      var t = String(Date.now());
      var res = UrlFetchApp.fetch(base + '/api/e/opened?t=' + t + '&s=' + sign_('opened|' + t, s.API_KEY), { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) return null;
      ids = (JSON.parse(res.getContentText()) || {}).ids || [];
      if (cache) { try { cache.put('OPENED_IDS', JSON.stringify(ids), 1200); } catch (e) {} }
    } catch (e) { return null; }
  }
  var byMsg = {};
  (mT || table_('Messages')).rows.forEach(function (m) { byMsg['lh-' + String(m.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)] = m.lead_id; });
  var out = {};
  ids.forEach(function (id) { if (byMsg[id]) out[byMsg[id]] = true; });
  return out;
}

/** Run once from the editor (Run > authorizeOpens) to let the engine read email opens from the Ferrn site. */
function authorizeOpens() {
  var o = openedLeads_(settings_());
  return o ? Object.keys(o).length + ' leads with opens' : 'Could not reach the Ferrn site';
}

/** The sending addresses, with their limits. senders_[0] is always the premium address (FROM_ALIAS). */
function senders_(s, now) {
  var premium = fromCheck_(s).address.toLowerCase();
  var list = [{ address: premium, volume: false, capFirst: Number(s.DAILY_CAP_FIRST || 20), capTotal: Number(s.DAILY_CAP_TOTAL || 40),
    batch: Number(s.BATCH_SIZE || 10), gapMs: Number(s.GAP_MINUTES || 12) * 60000 }];
  var vol = String(s.VOLUME_FROM || '').trim().toLowerCase();
  if (vol && vol !== premium && senderOk_(vol)) {
    var ramp = String(s.VOLUME_RAMP || '10,5').split(',').map(Number);
    var days = s.VOLUME_START ? sendingDaysSince_(s.VOLUME_START, now, s) : 0;
    var capTotal = Math.min(Number(s.VOLUME_CAP_TOTAL || 50), (ramp[0] || 10) + (ramp[1] || 5) * days);
    list.push({ address: vol, volume: true, capTotal: capTotal, capFirst: Math.min(Number(s.VOLUME_CAP_FIRST || 25), capTotal),
      batch: Number(s.VOLUME_BATCH_SIZE || 15), gapMs: Number(s.VOLUME_GAP_MINUTES || 8) * 60000 });
  }
  return list;
}
/** Sending days (SEND_DAYS) between the warm-up start and today, not counting today. */
function sendingDaysSince_(startKey, now, s) {
  var days = String(s.SEND_DAYS || '1,2,3,4,5').split(',').map(Number), n = 0;
  var d = new Date(String(startKey).slice(0, 10) + 'T12:00:00+01:00');
  while (dayKey_(d) < dayKey_(now) && n < 400) {
    if (days.indexOf(Number(Utilities.formatDate(d, TZ, 'u'))) > -1) n++;
    d = new Date(d.getTime() + 86400000);
  }
  return n;
}
/** Gmail's "Send mail as" addresses, kept for 6 hours so the 5-minute tick doesn't spend Gmail reads on them. */
function aliases_() {
  var cache = null, hit = null;
  try { cache = CacheService.getScriptCache(); hit = cache.get('ALIASES'); } catch (e) { cache = null; }
  if (hit) return JSON.parse(hit);
  var list = [];
  try { list = GmailApp.getAliases().map(function (a) { return String(a).toLowerCase(); }); } catch (e) { return []; }
  if (cache) try { cache.put('ALIASES', JSON.stringify(list), 21600); } catch (e) {}
  return list;
}
/** Gmail can send as its own address, or as an alias it has verified under "Send mail as". */
function senderOk_(addr) {
  var me = Session.getEffectiveUser().getEmail().toLowerCase();
  if (addr === me) return true;
  return aliases_().indexOf(addr) > -1;
}
/** Which address a lead's emails come from: the one already used for it, else premium or volume by PREMIUM_RULE. */
function senderFor_(lead, s, senders) {
  senders = senders || senders_(s, new Date());
  var premium = senders[0].address, vol = senders[1] ? senders[1].address : '';
  if (!lead) return premium;
  var had = String(lead.sender || '').toLowerCase();
  if (had) return (had === premium || had === vol) ? had : premium;
  if (lead.thread_id || !vol) return premium; // already started from the main address before volume sending existed
  var rule = String(s.PREMIUM_RULE || 'A,partner,abroad').toLowerCase().split(',').map(function (x) { return x.trim(); });
  var abroad = lead.city && !/lagos|abuja|port harcourt|ibadan|nigeria|lekki|ikeja|ikoyi|victoria island|yaba|surulere|ajah|apapa/i.test(String(lead.city));
  if ((rule.indexOf('a') > -1 && String(lead.tier).toUpperCase() === 'A') || (rule.indexOf('partner') > -1 && lead.niche === 'partner') ||
    (rule.indexOf('abroad') > -1 && abroad)) return premium;
  return vol;
}

/** The SEND_BATCHES window we're in right now (Lagos time), or null. */
function batchWindow_(s, now) {
  var spec = String(s.SEND_BATCHES || '08:30-11:30,13:30-16:30');
  var day = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  var parts = spec.split(',');
  for (var i = 0; i < parts.length; i++) {
    var m = parts[i].trim().match(/^(\d{1,2}):?(\d{2})?\s*-\s*(\d{1,2}):?(\d{2})?$/);
    if (!m) continue;
    var start = lagosTime_(day, Number(m[1]), Number(m[2] || 0)), end = lagosTime_(day, Number(m[3]), Number(m[4] || 0));
    if (now >= start && now <= end) return { start: start, end: end };
  }
  return null;
}
function lagosTime_(day, h, mi) {
  return new Date(day + 'T' + ('0' + h).slice(-2) + ':' + ('0' + mi).slice(-2) + ':00+01:00'); // Lagos is UTC+1 all year
}

/** Sends one message row. Returns true when an email actually went out. */
/** Michael, 26 Nov 2026: no more "Picture a..." scenes, website criticism or "free, yours to keep" offers.
 *  Older queued emails still carry them, so they are taken out right before sending. */
var OLD_DROP_ = /\b(picture (a|an|this|the|your|someone)|imagine (a|an|this|your)|footer|outdated|yours to keep)\b/i;
function cleanOld_(body) {
  var b = String(body || '');
  if (!/picture|imagine|footer|outdated|yours to keep|for free|at no cost|\bfree\b/i.test(b)) return b;
  var paras = b.split(/\n\s*\n/).map(function (p) {
    var sentences = p.split(/(?<=[.?!])\s+(?=[A-Z"'“(])/);
    var kept = sentences.filter(function (x) { return !OLD_DROP_.test(x) && !/^\s*free[,.]?\s*(and)?\s*\.?$/i.test(x); }).map(function (x) {
      return x.replace(/,?\s+for free\b/gi, '').replace(/,?\s+(completely\s+)?at no cost( to you)?\b/gi, '')
        .replace(/\b(a|an) free\s+/gi, function (_, a) { return a.toLowerCase() === 'an' ? 'a ' : a + ' '; })
        .replace(/\bfree\s+(mock-?up|plan|homepage|demo|check|map|concept|sketch|review|audit)/gi, '$1')
        .replace(/,?\s*free,?\s*(and)?\s*\.$/i, '.');
    });
    return kept.join(' ').trim();
  }).filter(function (p) { return p.length > 0; });
  return paras.join('\n\n');
}

function deliver_(m, lead, mT, lT, s, fromAddr) {
  fromAddr = fromAddr || senderFor_(lead, s);
  var step = String(m.step);
  var isReply = step === 'R';
  if (!lead) { updateRow_(mT, m, { status: 'cancelled', error: 'lead missing' }); return false; }
  if (lead.handler && m.approved !== 'Y') { updateRow_(mT, m, { status: 'held', error: lead.handler + ' took this lead over' }); return false; }
  if (suppressionSet_()[String(m.to).toLowerCase()]) { updateRow_(mT, m, { status: 'cancelled', error: 'suppressed' }); return false; }
  if (!isReply && step !== '0' && STOP_STATUSES.indexOf(lead.status) > -1) {
    updateRow_(mT, m, { status: 'cancelled', error: 'lead is ' + lead.status }); return false;
  }
  if (!isReply && CLOSED_STATUSES.indexOf(lead.status) > -1) {
    updateRow_(mT, m, { status: 'cancelled', error: 'lead is ' + lead.status }); return false;
  }
  if (step === '0' && lead.thread_id) {
    updateRow_(mT, m, { status: 'cancelled', error: 'first email already sent' }); return false;
  }
  try {
    var threadId = (step === '0') ? '' : (lead.thread_id || '');
    var meta = threadId ? threadMeta_(threadId) : null;
    var subject = m.subject || (meta ? meta.subject : 'Quick idea for ' + lead.company);
    if (meta && !/^re:/i.test(subject)) subject = 'Re: ' + meta.subject.replace(/^re:\s*/i, '');
    var concept = null, mbody = String(m.body || '');
    if (mbody.indexOf('{{CONCEPT}}') > -1 && String(s.AI_CONCEPTS || 'FALSE').toUpperCase() !== 'TRUE') {
      updateRow_(mT, m, { status: 'held', error: 'Has a concept placeholder. Only Michael makes concepts: edit the email or send your own concept.' });
      return false;
    }
    if (!isReply) mbody = cleanOld_(mbody);
    if (mbody.indexOf('{{CONCEPT}}') > -1) {
      // "I redesigned your homepage": wait until the concept is live on the Ferrn site (and its screenshot exists).
      var pv = conceptFor_(lead.id);
      if (pv) concept = { url: pv.url, company: lead.company };
      else if (new Date() - new Date(m.created || 0) < 2 * 86400000) return false; // keep it queued and try again later
      mbody = concept ? mbody.replace('{{CONCEPT}}', concept.url) : mbody.replace(/\n*\{\{CONCEPT\}\}\n*/, '\n\n');
    }
    var body = mbody + '\n\n' + (s.SIGNATURE || '');
    if (!isReply && s.OPT_OUT_LINE) body += '\n\n' + s.OPT_OUT_LINE;
    var track = trackingOn_(s) ? { id: 'lh-' + String(m.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60), t: Date.now() } : null;
    var res = sendRaw_(m.to, subject, body, threadId, meta ? meta.lastMessageId : '', s, track, fromAddr, concept);
    var now = new Date();
    if (track && !s.TRACKING_SINCE) { setSetting_('TRACKING_SINCE', new Date(track.t).toISOString()); s.TRACKING_SINCE = new Date(track.t).toISOString(); }
    updateRow_(mT, m, { status: 'sent', sent_at: now, thread_id: res.threadId, gmail_id: res.id, error: '', from: fromAddr });
    var ch = { last_contact: now };
    if (!lead.thread_id) ch.thread_id = res.threadId;
    if (!lead.sender) ch.sender = fromAddr;
    if (step === '0') ch.status = 'Contacted';
    else if (!isReply && ['Contacted', 'Following up', 'Queued'].indexOf(lead.status) > -1) ch.status = 'Following up';
    if (isReply) ch.next_action = 'Replied to them ' + stamp_();
    updateRow_(lT, lead, ch);
    if (step === '0') scheduleFollowUps_(lead.id, now, mT);
    return true;
  } catch (e) {
    updateRow_(mT, m, { status: 'failed', error: String(e).slice(0, 300) });
    log_('error', 'send', m.id + ' ' + e);
    return false;
  }
}

function scheduleFollowUps_(leadId, from, mT) {
  mT = mT || table_('Messages');
  mT.rows.forEach(function (x) {
    if (x.lead_id !== leadId) return;
    if (['queued', 'held', 'wa_pending'].indexOf(x.status) === -1) return;
    var st = String(x.step);
    if (st === '0' || st === 'R') return;
    var d = Number(x.delay_days || 0);
    if (!d) return;
    var when = new Date(from.getTime() + d * 86400000);
    updateRow_(mT, x, { send_after: when });
  });
}

/** The live concept for a lead (synced to the Ferrn site), or null. */
function conceptFor_(leadId) {
  if (!leadId || !SpreadsheetApp.getActive().getSheetByName('Previews')) return null;
  var all = table_('Previews').rows.filter(function (r) { return r.lead_id === leadId; });
  // A newer concept for this lead (e.g. a homepage after an app screen) is still syncing: wait for it.
  if (all.some(function (r) { return !r.synced_at; })) return null;
  var rows = all.filter(function (r) { return r.url; });
  return rows.length ? rows[rows.length - 1] : null;
}
/** Replaces the concept link with a clickable screenshot of the concept (the Ferrn site saves it as shot.jpg). */
function conceptHtml_(html, concept) {
  var url = String(concept.url).replace(/\/?$/, '/');
  var a = '<a href="' + concept.url + '">' + concept.url + '</a>';
  var esc = String(concept.company || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  var block = '<a href="' + url + '" style="display:block;text-decoration:none"><img src="' + url + 'shot.jpg" width="560" alt="Homepage concept for ' + esc + '" style="display:block;width:100%;max-width:560px;height:auto;border:1px solid #e3e3e3;border-radius:8px"></a>' +
    '<span style="font-size:13px"><a href="' + url + '">Open the full concept</a></span>';
  return html.indexOf(a) > -1 ? html.replace(a, block) : html;
}

function sendRaw_(to, subject, text, threadId, inReplyTo, s, track, fromAddr, concept) {
  fromAddr = fromAddr && senderOk_(String(fromAddr).toLowerCase()) ? fromAddr : fromCheck_(s).address;
  var from = (s.SENDER_NAME ? encodeWord_(s.SENDER_NAME) + ' ' : '') + '<' + fromAddr + '>';
  var html = toHtml_(text);
  if (concept && concept.url) html = conceptHtml_(html, concept);
  if (track) html = trackHtml_(html, track, s);
  var boundary = 'ferrn_' + Utilities.getUuid().replace(/-/g, '');
  var head = [
    'From: ' + from,
    'To: ' + to,
    'Subject: ' + encodeWord_(subject),
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"'
  ];
  if (inReplyTo) { head.push('In-Reply-To: ' + inReplyTo); head.push('References: ' + inReplyTo); }
  var raw = head.join('\r\n') + '\r\n\r\n' +
    '--' + boundary + '\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
    wrap76_(Utilities.base64Encode(text, Utilities.Charset.UTF_8)) + '\r\n' +
    '--' + boundary + '\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
    wrap76_(Utilities.base64Encode(html, Utilities.Charset.UTF_8)) + '\r\n' +
    '--' + boundary + '--';
  var resource = { raw: Utilities.base64EncodeWebSafe(raw, Utilities.Charset.UTF_8) };
  if (threadId) resource.threadId = threadId;
  return Gmail.Users.Messages.send(resource, 'me');
}

// ───────────────────────────── tracking ─────────────────────────────
// Opens: a 1x1 image. Clicks: links go through the website, which records them and forwards.
// Both are signed with API_KEY (the same key the website has as ENGINE_KEY), so they can't be faked.
function trackingOn_(s) { return String(s.TRACK_EMAILS || 'TRUE').toUpperCase() !== 'FALSE' && !!s.API_KEY; }
function sign_(data, key) {
  var mac = Utilities.computeHmacSha256Signature(data, key, Utilities.Charset.UTF_8);
  return mac.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('').slice(0, 20);
}
function trackHtml_(html, track, s) {
  var base = String(s.TRACKING_BASE || 'https://www.ferrnagency.com').replace(/\/$/, '');
  var id = track.id, t = String(track.t), n = 0;
  html = html.replace(/href="(https?:\/\/[^"]+)"/g, function (_, url) {
    var u = url.replace(/&amp;/g, '&');
    return 'href="' + base + '/api/e/c/' + id + '/' + (n++) + '?t=' + t + '&amp;u=' + encodeURIComponent(u) + '&amp;s=' + sign_(id + '|' + t + '|' + u, s.API_KEY) + '"';
  });
  return html + '<img src="' + base + '/api/e/o/' + id + '.gif?t=' + t + '&amp;s=' + sign_(id + '|' + t, s.API_KEY) +
    '" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0">';
}
/** Which address Gmail will really send from. FROM_ALIAS only works once Gmail has it under
 *  Settings → Accounts → "Send mail as"; otherwise Gmail would silently use this account's address. */
function fromCheck_(s) {
  var me = Session.getEffectiveUser().getEmail();
  var want = String(s.FROM_ALIAS || '').trim();
  if (!want || want.toLowerCase() === me.toLowerCase()) return { address: me, ok: true, me: me, wanted: want || me };
  var aliases = [];
  aliases = aliases_();
  var ok = aliases.indexOf(want.toLowerCase()) > -1;
  return { address: ok ? want : me, ok: ok, me: me, wanted: want };
}

function threadMeta_(threadId) {
  var t = Gmail.Users.Threads.get('me', threadId, { format: 'metadata', metadataHeaders: ['Message-ID', 'Message-Id', 'Subject'] });
  var msgs = t.messages || [];
  var hdr = function (msg, name) {
    var h = (msg.payload && msg.payload.headers) || [];
    for (var i = 0; i < h.length; i++) if (h[i].name.toLowerCase() === name.toLowerCase()) return h[i].value;
    return '';
  };
  return {
    subject: msgs.length ? hdr(msgs[0], 'Subject') : '',
    lastMessageId: msgs.length ? hdr(msgs[msgs.length - 1], 'Message-ID') : ''
  };
}

// ───────────────────────────── replies ─────────────────────────────
function checkReplies_() {
  var s = settings_();
  var lT = table_('Leads');
  var byThread = {}, byEmail = {};
  lT.rows.forEach(function (r) {
    if (r.thread_id) byThread[r.thread_id] = r;
    if (r.email) byEmail[String(r.email).toLowerCase()] = r;
  });
  if (!lT.rows.length) return;
  var inT = table_('Inbox');
  var seen = {};
  inT.rows.forEach(function (r) { seen[r.gmail_id] = true; });
  var mine = {};
  mine[Session.getEffectiveUser().getEmail().toLowerCase()] = true;
  if (s.FROM_ALIAS) mine[String(s.FROM_ALIAS).toLowerCase()] = true;

  // Apps Script allows a personal Gmail account only so many Gmail reads a day, and the 5-minute tick
  // used them all up on 19 Nov 2026. So: check every REPLY_CHECK_MINUTES (15), only mail that arrived
  // since the last check (30 minutes of overlap; `seen` drops repeats), skip promotions/social/forums,
  // and read all threads' messages in one call.
  var props = PropertiesService.getScriptProperties();
  var everyMin = props.getProperty('REPLY_EVERY_MIN');
  everyMin = everyMin !== null ? Number(everyMin) : Number(s.REPLY_CHECK_MINUTES || 15);
  var nowMs = new Date().getTime();
  var last = Number(props.getProperty('REPLIES_AT') || 0);
  if (last && nowMs - last < everyMin * 60000) return;
  var since = last && nowMs - last < 2 * 86400000 ? Math.floor((last - 30 * 60000) / 1000) : 0;
  var q = (since ? 'after:' + since : 'newer_than:2d') + ' -from:me -in:drafts -in:trash -in:spam -category:promotions -category:social -category:forums';
  var threads = GmailApp.search(q, 0, 100);
  var msgsByThread = threads.length ? GmailApp.getMessagesForThreads(threads) : [];
  var newRows = [];
  threads.forEach(function (th, ti) {
    var threadLead = byThread[th.getId()];
    (msgsByThread[ti] || []).forEach(function (msg) {
      var gid = msg.getId();
      if (seen[gid]) return;
      var fromEmail = extractEmail_(msg.getFrom());
      if (mine[fromEmail]) return;
      var isBounce = /mailer-daemon|postmaster|mail delivery/i.test(msg.getFrom());
      var lead = threadLead || byEmail[fromEmail];
      if (!lead && isBounce) {
        var plain = msg.getPlainBody().toLowerCase();
        lead = lT.rows.filter(function (r) { return r.email && r.thread_id && plain.indexOf(String(r.email).toLowerCase()) > -1; })[0];
      }
      if (!lead) return;
      if (lead.created && msg.getDate() < new Date(lead.created)) return;
      seen[gid] = true;
      var body = isBounce ? 'Delivery failed.' : cleanReply_(msg.getPlainBody());
      var optOut = !isBounce && OPT_OUT_RE.test(body.slice(0, 600));
      newRows.push({
        id: 'I-' + shortId_(), lead_id: lead.id, thread_id: th.getId(), gmail_id: gid, from: msg.getFrom(),
        received_at: msg.getDate(), subject: msg.getSubject(), body: body.slice(0, 5000),
        status: (isBounce || optOut) ? 'handled' : 'new',
        classification: isBounce ? 'bounce' : (optOut ? 'opt-out' : ''),
        handled_at: (isBounce || optOut) ? new Date() : ''
      });
      if (isBounce) {
        updateRow_(lT, lead, { status: 'Bounced', next_action: 'Email bounced. Try WhatsApp/phone.' });
        cancelPending_(lead.id, 'bounced', true);
      } else if (optOut) {
        addSuppression_(fromEmail, 'replied: opt-out');
        if (lead.email && lead.email !== fromEmail) addSuppression_(lead.email, 'replied: opt-out');
        updateRow_(lT, lead, { status: 'Opted out', last_reply: msg.getDate(), next_action: 'Do not contact' });
        cancelPending_(lead.id, 'opted out', true);
      } else {
        var ch = { last_reply: msg.getDate(), next_action: lead.handler ? 'They replied. Over to you (' + lead.handler + ').' : 'AI will answer at the next reply check' };
        if (lead.handler) { ch.needs_you = 'Y'; ch.needs_you_reason = 'They replied — you are handling this lead.'; }
        if (['Interested', 'Call booked', 'Proposal sent', 'Won'].indexOf(lead.status) === -1) ch.status = 'Replied';
        if (ATTENTION_RE.test(body.slice(0, 1500))) {
          ch.needs_you = 'Y';
          ch.needs_you_reason = 'They mentioned a call, meeting or price. Read their reply.';
        }
        updateRow_(lT, lead, ch);
        cancelPending_(lead.id, 'they replied', false);
      }
    });
  });
  if (newRows.length) {
    appendObjects_('Inbox', newRows);
    log_('info', 'replies', newRows.length + ' new inbound message(s)');
  }
  props.setProperty('REPLIES_AT', String(nowMs));
}

/** cancels pending follow-ups (and first messages too when `all`). Replies (step R) are kept unless `all`. */
function cancelPending_(leadId, why, all) {
  var mT = table_('Messages');
  mT.rows.forEach(function (m) {
    if (m.lead_id !== leadId) return;
    if (['queued', 'held', 'wa_pending'].indexOf(m.status) === -1) return;
    var st = String(m.step);
    if (!all && (st === 'R')) return;
    if (!all && st === '0') return;
    updateRow_(mT, m, { status: 'cancelled', error: why });
  });
}

function markStale_() {
  var lT = table_('Leads');
  var mT = table_('Messages');
  var pending = {};
  mT.rows.forEach(function (m) {
    if (['queued', 'held', 'wa_pending'].indexOf(m.status) > -1) pending[m.lead_id] = true;
  });
  var cutoff = new Date(Date.now() - 7 * 86400000);
  lT.rows.forEach(function (r) {
    if (['Contacted', 'Following up'].indexOf(r.status) === -1) return;
    if (pending[r.id]) return;
    if (r.last_contact && new Date(r.last_contact) < cutoff) {
      updateRow_(lT, r, { status: 'No reply', next_action: 'Sequence finished. Revisit in 60 days.' });
    }
  });
}

// ───────────────────────────── brief for the AI routine ─────────────────────────────
/** Reply rates of first emails by variant tag (open:, close:, subject:, angle: ...), sender and niche, plus examples. */
function learnings_(lT, mT, inT) {
  var since = Date.now() - 45 * 86400000;
  var leads = indexBy_(lT.rows, 'id');
  var replied = {}, optout = {};
  inT.rows.forEach(function (r) {
    var c = String(r.classification || '').toLowerCase();
    if (/auto-reply|bounce/.test(c)) return;
    if (/not interested|unsubscribe|opt/.test(c)) optout[r.lead_id] = true; else replied[r.lead_id] = true;
  });
  lT.rows.forEach(function (r) {
    if (['Replied', 'Interested', 'Call booked', 'Proposal sent', 'Won'].indexOf(r.status) > -1) replied[r.id] = true;
    if (r.status === 'Opted out') optout[r.id] = true;
  });
  var firsts = mT.rows.filter(function (m) { return String(m.step) === '0' && m.status === 'sent' && m.channel === 'email' && m.sent_at && new Date(m.sent_at).getTime() >= since; });
  if (!firsts.length) return ['(no first emails sent in the last 45 days)'];
  var groups = {};
  var add = function (k, m) { var g = groups[k] = groups[k] || { n: 0, r: 0, o: 0 }; g.n++; if (replied[m.lead_id]) g.r++; if (optout[m.lead_id]) g.o++; };
  firsts.forEach(function (m) {
    var L = leads[m.lead_id] || {};
    add('ALL', m);
    add('sender:' + (m.from || 'main'), m);
    if (L.niche) add('niche:' + L.niche, m);
    String(m.variant || '').split('|').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean).forEach(function (t) { add(t, m); });
  });
  var rows = Object.keys(groups).sort(function (a, b) { return a === 'ALL' ? -1 : b === 'ALL' ? 1 : groups[b].n - groups[a].n; }).slice(0, 40).map(function (k) {
    var g = groups[k];
    return k + ': sent ' + g.n + ', replied ' + g.r + ' (' + Math.round(100 * g.r / g.n) + '%), opted out ' + g.o + (g.n < 8 ? ' [small sample]' : '');
  });
  var good = firsts.filter(function (m) { return replied[m.lead_id]; }).slice(-6).map(function (m) { return 'GOT A REPLY | ' + (m.variant || '-') + ' | subject: ' + m.subject + ' | opening: ' + String(m.body).split('\n').filter(String)[0].slice(0, 140); });
  var quiet = firsts.filter(function (m) { return !replied[m.lead_id] && !optout[m.lead_id]; }).slice(-6).map(function (m) { return 'NO REPLY YET | ' + (m.variant || '-') + ' | subject: ' + m.subject + ' | opening: ' + String(m.body).split('\n').filter(String)[0].slice(0, 140); });
  return rows.concat(good, quiet);
}

function writeBrief_() {
  var s = settings_();
  if (!s.BRIEF_DOC_ID) return;
  var lT = table_('Leads'), mT = table_('Messages'), inT = table_('Inbox');
  var leads = indexBy_(lT.rows, 'id');
  var out = [];
  out.push('FERRN BRIEF (machine-readable, regenerated every 10 minutes)');
  out.push('generated_at: ' + iso_(new Date()));
  out.push('');
  out.push('== CONFIG ==');
  ['INBOX_FOLDER_ID', 'PREVIEWS_REPO', 'PREVIEW_BASE_URL', 'LEADS_PER_RUN', 'PREVIEWS_PER_RUN', 'NICHES', 'CITIES',
    'OWNER_NAME', 'OWNER_WHATSAPP', 'AUTO_SEND', 'DAILY_CAP_FIRST', 'FROM_ALIAS', 'VOLUME_FROM', 'PREMIUM_RULE'].forEach(function (k) {
    out.push(k + ': ' + (s[k] || ''));
  });
  out.push('');
  var counts = {};
  lT.rows.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
  out.push('== PIPELINE COUNTS ==');
  out.push(JSON.stringify(counts));
  var nicheCount = {};
  lT.rows.forEach(function (r) { nicheCount[r.niche] = (nicheCount[r.niche] || 0) + 1; });
  out.push('leads_by_niche: ' + JSON.stringify(nicheCount));
  out.push('');

  out.push('== NEW REPLIES TO HANDLE ==');
  var newIn = inT.rows.filter(function (r) { return r.status === 'new'; });
  if (!newIn.length) out.push('(none)');
  newIn.forEach(function (r) {
    var L = leads[r.lead_id] || {};
    var lastOurs = mT.rows.filter(function (m) { return m.lead_id === r.lead_id && m.status === 'sent'; })
      .sort(function (a, b) { return new Date(b.sent_at) - new Date(a.sent_at); })[0];
    out.push('--- inbox_id: ' + r.id + ' | lead_id: ' + r.lead_id + ' | company: ' + (L.company || '') +
      ' | niche: ' + (L.niche || '') + ' | lead_status: ' + (L.status || '') + ' | preview_url: ' + (L.preview_url || ''));
    out.push('from: ' + r.from + ' | received: ' + iso_(r.received_at) + ' | subject: ' + r.subject);
    out.push('THEIR MESSAGE:\n' + String(r.body).slice(0, 2000));
    if (lastOurs) out.push('OUR LAST MESSAGE (' + iso_(lastOurs.sent_at) + '):\n' + String(lastOurs.body).slice(0, 1200));
    out.push('');
  });

  out.push('== INTERESTED / ACTIVE LEADS ==');
  lT.rows.filter(function (r) { return ['Interested', 'Call booked', 'Proposal sent'].indexOf(r.status) > -1; })
    .forEach(function (r) {
      out.push(r.id + ' | ' + r.company + ' | ' + r.niche + ' | ' + r.status + ' | preview: ' + (r.preview_url || '-') +
        ' | notes: ' + String(r.notes || '').replace(/\n/g, ' / ').slice(0, 300));
    });
  out.push('');

  out.push('== WAITING FOR OUTREACH (found by the Studio autopilot, no messages yet) ==');
  var hasMsg = {};
  mT.rows.forEach(function (m) { hasMsg[m.lead_id] = true; });
  var waiting = lT.rows.filter(function (r) {
    return r.status === 'New' && r.email && !hasMsg[r.id] && /^Autopilot/i.test(String(r.source || ''));
  }).slice(0, 40);
  if (!waiting.length) out.push('(none)');
  waiting.forEach(function (r) {
    out.push([r.id, r.company, r.website || '-', r.email, r.city, r.niche, 'tier ' + (r.tier || '-'), 'gaps: ' + String(r.gaps || '').slice(0, 300)].join(' | '));
  });
  out.push('');

  out.push('== WHAT IS WORKING (first emails, last 45 days; use it to choose subjects, openings and closes) ==');
  learnings_(lT, mT, inT).forEach(function (l) { out.push(l); });
  out.push('');

  out.push('== RFPS ALREADY FOUND (for de-duplication) ==');
  var rf = rfpRows_();
  if (!rf.length) out.push('(none)');
  rf.slice(-300).forEach(function (r) { out.push([r.id, r.title, r.buyer, r.url, r.status].join(' | ')); });
  out.push('');

  out.push('== ALL LEADS (for de-duplication) ==');
  out.push('id | company | domain | email | phone | niche | city | status | tier');
  lT.rows.forEach(function (r) {
    out.push([r.id, r.company, domainOf_(r.website), r.email, digits_(r.phone), r.niche, r.city, r.status, r.tier].join(' | '));
  });
  // Companies on Studio's Cold calls list: phoned, never emailed. Treat them as existing leads.
  var calls = {};
  table_('Suppression').rows.forEach(function (r) {
    var m = String(r.reason || '').match(/^cold call: (.*?) \| (.*?) \| (.*)$/);
    if (!m || calls[m[1].toLowerCase()]) return;
    calls[m[1].toLowerCase()] = true;
    out.push(['-', m[1], m[2], /@/.test(r.email) ? r.email : '', m[3], '-', '-', 'Cold call (do not email)', '-'].join(' | '));
  });
  DocumentApp.openById(s.BRIEF_DOC_ID).getBody().setText(out.join('\n'));
}

// ───────────────────────────── dashboard (web app) ─────────────────────────────
function doGet() {
  return ContentService.createTextOutput('Ferrn engine is running. Open your dashboard and connect it with your access key.');
}

/**
 * JSON API for the hosted dashboard (Cloudflare).
 * Body: {"key": "<API_KEY>", "fn": "getDashboardData" | "getLeadDetail" | "dashAction", "args": [...]}
 */
var API_FNS = ['getDashboardData', 'getLeadDetail', 'dashAction', 'getPreviews'];
function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = settings_().API_KEY;
    if (!key || typeof req.key !== 'string' || req.key !== key) {
      Utilities.sleep(1500);
      throw new Error('Wrong access key');
    }
    if (API_FNS.indexOf(req.fn) === -1) throw new Error('Unknown function');
    var fns = { getDashboardData: getDashboardData, getLeadDetail: getLeadDetail, dashAction: dashAction, getPreviews: getPreviews };
    out = { ok: true, data: fns[req.fn].apply(null, Array.isArray(req.args) ? req.args : []) };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function getDashboardData() {
  var s = settings_();
  var fromInfo = fromCheck_(s);
  var lT = table_('Leads'), mT = table_('Messages'), inT = table_('Inbox');
  var leads = indexBy_(lT.rows, 'id');
  var now = new Date();
  var today = dayKey_(now);
  var monthKey = Utilities.formatDate(now, TZ, 'yyyy-MM');
  var holdMs = Number(s.HOLD_MINUTES || 0) * 60000;

  var sentToday = 0, sentWeek = 0, contacted = 0, replied = 0, calls = 0, wonMonth = 0, pipelineValue = 0;
  mT.rows.forEach(function (m) {
    if (m.status === 'sent' || m.status === 'wa_sent') {
      if (m.sent_at && dayKey_(new Date(m.sent_at)) === today) sentToday++;
      if (m.sent_at && now - new Date(m.sent_at) < 7 * 86400000) sentWeek++;
    }
  });
  lT.rows.forEach(function (r) {
    if (['New', 'Preview ready', 'Queued', 'WhatsApp ready'].indexOf(r.status) === -1) contacted++;
    if (['Replied', 'Interested', 'Call booked', 'Proposal sent', 'Won'].indexOf(r.status) > -1) replied++;
    if (['Call booked', 'Proposal sent', 'Won'].indexOf(r.status) > -1) calls++;
    if (r.status === 'Won' && r.last_contact && Utilities.formatDate(new Date(r.last_contact), TZ, 'yyyy-MM') === monthKey) wonMonth += Number(r.est_value || 0);
    if (['Replied', 'Interested', 'Call booked', 'Proposal sent'].indexOf(r.status) > -1) pipelineValue += Number(r.est_value || 0);
  });

  var lite = function (r) {
    return {
      id: r.id, company: r.company, niche: r.niche, city: r.city, email: r.email, phone: r.phone, website: r.website,
      contact_name: r.contact_name, tier: r.tier, status: r.status, est_value: Number(r.est_value || 0),
      preview_url: r.preview_url, gaps: r.gaps, pitch: r.pitch, next_action: r.next_action,
      needs_you: r.needs_you, needs_you_reason: r.needs_you_reason, notes: r.notes, handler: r.handler || '',
      last_contact: iso_(r.last_contact), last_reply: iso_(r.last_reply), created: iso_(r.created)
    };
  };
  var msgLite = function (m) {
    var L = leads[m.lead_id] || {};
    var sendAt = m.send_after ? new Date(m.send_after) : null;
    if (String(m.step) === '0' && holdMs && m.approved !== 'Y') {
      var h = new Date(new Date(m.created).getTime() + holdMs);
      if (!sendAt || h > sendAt) sendAt = h;
    }
    return {
      id: m.id, lead_id: m.lead_id, company: L.company || '', step: String(m.step), channel: m.channel, to: m.to,
      subject: m.subject, body: m.body, status: m.status, send_at: iso_(sendAt), sent_at: iso_(m.sent_at), from: m.from || '', variant: m.variant || '',
      error: m.error, wa_link: m.channel === 'whatsapp' ? waLink_(m.to, m.body) : '',
      tracked: !!(m.channel === 'email' && s.TRACKING_SINCE && m.sent_at && new Date(m.sent_at) >= new Date(s.TRACKING_SINCE))
    };
  };

  var needsYou = lT.rows.filter(function (r) { return r.needs_you === 'Y'; }).map(lite);
  var held = mT.rows.filter(function (m) { return m.status === 'held'; }).map(msgLite);
  var soonCut = new Date(now.getTime() + 24 * 3600000);
  var sendingSoon = mT.rows.filter(function (m) {
    if (m.status !== 'queued' || m.channel !== 'email') return false;
    var x = msgLite(m);
    return !x.send_at || new Date(x.send_at) <= soonCut;
  }).map(msgLite).sort(function (a, b) { return String(a.send_at).localeCompare(String(b.send_at)); }).slice(0, 60);
  var whatsapp = mT.rows.filter(function (m) {
    return m.status === 'wa_pending' && m.send_after && new Date(m.send_after) <= soonCut;
  }).map(msgLite).slice(0, 60);
  var recentSent = mT.rows.filter(function (m) { return m.status === 'sent' || m.status === 'wa_sent' || m.status === 'failed'; })
    .sort(function (a, b) { return new Date(b.sent_at || b.created) - new Date(a.sent_at || a.created); })
    .slice(0, 40).map(msgLite);
  var inbox = inT.rows.slice(-80).reverse().map(function (r) {
    var L = leads[r.lead_id] || {};
    return { id: r.id, lead_id: r.lead_id, company: L.company || '', from: r.from, received_at: iso_(r.received_at),
      subject: r.subject, body: r.body, status: r.status, classification: r.classification };
  });
  var statusCounts = {};
  lT.rows.forEach(function (r) { statusCounts[r.status] = (statusCounts[r.status] || 0) + 1; });
  var logs = table_('Log').rows.slice(-25).reverse().map(function (r) {
    return { time: iso_(r.time), level: r.level, event: r.event, detail: String(r.detail).slice(0, 400) };
  });

  return {
    generated_at: iso_(now),
    settings: {
      AUTO_SEND: isTrue_(s.AUTO_SEND), HOLD_MINUTES: Number(s.HOLD_MINUTES || 0), DAILY_CAP_FIRST: Number(s.DAILY_CAP_FIRST || 0),
      DAILY_CAP_TOTAL: Number(s.DAILY_CAP_TOTAL || 0), SEND_BATCHES: s.SEND_BATCHES || '08:30-11:30,13:30-16:30', BATCH_SIZE: Number(s.BATCH_SIZE || 10), GAP_MINUTES: Number(s.GAP_MINUTES || 12), FROM_ALIAS: s.FROM_ALIAS, MONTHLY_TARGET: Number(s.MONTHLY_TARGET || 30000000),
      FROM_ACTUAL: fromInfo.address, FROM_OK: fromInfo.ok, GMAIL_ACCOUNT: fromInfo.me, TRACK_EMAILS: trackingOn_(s),
      PREVIEW_BASE_URL: s.PREVIEW_BASE_URL, SEND_START_HOUR: s.SEND_START_HOUR, SEND_END_HOUR: s.SEND_END_HOUR,
      sheet_url: SpreadsheetApp.getActive().getUrl()
    },
    kpis: { leads: lT.rows.length, contacted: contacted, replied: replied, calls: calls, sentToday: sentToday,
      sentWeek: sentWeek, wonMonth: wonMonth, pipelineValue: pipelineValue },
    statusCounts: statusCounts,
    needsYou: needsYou, held: held, sendingSoon: sendingSoon, whatsapp: whatsapp, recentSent: recentSent,
    inbox: inbox, leads: lT.rows.slice().reverse().map(lite), logs: logs,
    interactions: interactionRows_(),
    rfps: rfpRows_().slice(-150).reverse().map(function (r) {
      return { id: r.id, found: iso_(r.found), title: r.title, buyer: r.buyer, country: r.country, url: r.url, source: r.source,
        deadline: iso_(r.deadline), budget: r.budget, scope: r.scope, fit_score: Number(r.fit_score) || 0, fit_reasons: r.fit_reasons,
        requirements: r.requirements, risks: r.risks, next_step: r.next_step, status: r.status || 'new', notes: r.notes, updated: iso_(r.updated) };
    })
  };
}

/** Full history for one lead (dashboard drawer). */
function getLeadDetail(id) {
  var L = indexBy_(table_('Leads').rows, 'id')[id];
  if (!L) return null;
  var msgs = table_('Messages').rows.filter(function (m) { return m.lead_id === id; }).map(function (m) {
    return { id: m.id, step: String(m.step), channel: m.channel, subject: m.subject, body: m.body, status: m.status,
      send_after: iso_(m.send_after), sent_at: iso_(m.sent_at), error: m.error,
      wa_link: m.channel === 'whatsapp' ? waLink_(m.to, m.body) : '' };
  });
  var inbox = table_('Inbox').rows.filter(function (r) { return r.lead_id === id; }).map(function (r) {
    return { id: r.id, from: r.from, received_at: iso_(r.received_at), body: r.body, status: r.status, classification: r.classification };
  });
  var lead = {};
  Object.keys(L).forEach(function (k) { if (k !== '_row') lead[k] = L[k] instanceof Date ? iso_(L[k]) : L[k]; });
  return { lead: lead, messages: msgs, inbox: inbox };
}

/** Every button in the dashboard calls this. */
function dashAction(action, p) {
  p = p || {};
  var mT = table_('Messages'), lT = table_('Leads');
  var msg = p.id ? indexBy_(mT.rows, 'id')[p.id] : null;
  var lead = p.lead_id ? indexBy_(lT.rows, 'id')[p.lead_id] : null;
  var s = settings_();
  switch (action) {
    case 'approve':
      if (msg) updateRow_(mT, msg, { status: msg.channel === 'whatsapp' ? 'wa_pending' : 'queued', approved: 'Y',
        send_after: msg.send_after && new Date(msg.send_after) > new Date() ? msg.send_after : new Date() });
      break;
    case 'hold':
      if (msg) updateRow_(mT, msg, { status: 'held' });
      break;
    case 'cancel':
      if (msg) updateRow_(mT, msg, { status: 'cancelled', error: 'cancelled by you' });
      break;
    case 'edit':
      if (msg) updateRow_(mT, msg, { subject: p.subject !== undefined ? p.subject : msg.subject, body: p.body !== undefined ? p.body : msg.body });
      break;
    case 'sendNow':
      if (msg && msg.channel === 'email') {
        updateRow_(mT, msg, { approved: 'Y' });
        var L = indexBy_(lT.rows, 'id')[msg.lead_id];
        var ok = deliver_(msg, L, mT, lT, s);
        if (!ok) throw new Error('Not sent: ' + (msg.error || 'see Log'));
      }
      break;
    case 'waSent':
      if (msg) {
        var t = new Date();
        updateRow_(mT, msg, { status: 'wa_sent', sent_at: t });
        var L2 = indexBy_(lT.rows, 'id')[msg.lead_id];
        if (L2) {
          var ch = { last_contact: t };
          if (String(msg.step) === '0') ch.status = 'Contacted';
          else if (['Contacted', 'Following up', 'WhatsApp ready'].indexOf(L2.status) > -1) ch.status = 'Following up';
          updateRow_(lT, L2, ch);
          if (String(msg.step) === '0') scheduleFollowUps_(L2.id, t, mT);
        }
      }
      break;
    case 'takeOver':
      // A person handles this lead from now on: hold everything automated that hasn't gone out.
      if (lead) {
        lT = ensureColumns_('Leads'); lead = indexBy_(lT.rows, 'id')[p.lead_id];
        updateRow_(lT, lead, { handler: String(p.by || 'You').slice(0, 60), next_action: 'Handled by ' + String(p.by || 'you').slice(0, 60) + ' — automation paused', needs_you: '' });
        mT.rows.forEach(function (x) {
          if (x.lead_id === lead.id && ['queued', 'wa_pending'].indexOf(x.status) > -1) updateRow_(mT, x, { status: 'held', error: 'taken over by ' + String(p.by || 'you').slice(0, 60) });
        });
      }
      break;
    case 'release':
      // Back to the automation. Held messages stay held until approved one by one.
      if (lead) {
        lT = ensureColumns_('Leads'); lead = indexBy_(lT.rows, 'id')[p.lead_id];
        updateRow_(lT, lead, { handler: '', next_action: 'Back with the automation' });
      }
      break;
    case 'deleteLead':
      // Removes the lead for good: pending messages are cancelled and the address is suppressed so the
      // routine never re-adds or emails it.
      if (lead) {
        mT.rows.forEach(function (x) {
          if (x.lead_id === lead.id && ['queued', 'held', 'wa_pending'].indexOf(x.status) > -1) updateRow_(mT, x, { status: 'cancelled', error: 'lead deleted' });
        });
        if (lead.email) addSuppression_(String(lead.email).toLowerCase(), 'deleted in Studio');
        lT.sheet.deleteRow(lead._row);
        log_('info', 'deleteLead', lead.id + ' ' + lead.company + (p.by ? ' by ' + p.by : ''));
      }
      break;
    case 'resolve':
      if (lead) updateRow_(lT, lead, { needs_you: '', needs_you_reason: '', next_action: p.note || lead.next_action });
      break;
    case 'setStatus':
      if (lead) {
        var c = { status: p.status };
        if (p.status === 'Won' || p.status === 'Lost') { c.needs_you = ''; c.last_contact = new Date(); }
        if (p.est_value !== undefined && p.est_value !== '') c.est_value = Number(p.est_value);
        updateRow_(lT, lead, c);
        if (STOP_STATUSES.indexOf(p.status) > -1) cancelPending_(lead.id, 'status set to ' + p.status, CLOSED_STATUSES.indexOf(p.status) > -1);
      }
      break;
    case 'note':
      if (lead) updateRow_(lT, lead, { notes: (lead.notes ? lead.notes + '\n' : '') + stamp_() + ' ' + p.note });
      break;
    case 'markInbox':
      var inT = table_('Inbox');
      var r = indexBy_(inT.rows, 'id')[p.id];
      if (r) updateRow_(inT, r, { status: 'handled', classification: r.classification || 'handled by you', handled_at: new Date() });
      break;
    case 'rfpStatus':
      rfpUpdate_(p.id, p.status, p.note);
      break;
    case 'previewSynced':
      // The Ferrn site stored the file; record the live URL on the preview and the lead.
      if (p.slug) {
        var pt = table_('Previews'), pr = indexBy_(pt.rows, 'slug')[p.slug];
        if (pr) {
          updateRow_(pt, pr, { synced_at: new Date(), url: p.url || pr.url });
          if (pr.lead_id && p.url) {
            var plt = table_('Leads'), pl = indexBy_(plt.rows, 'id')[pr.lead_id];
            if (pl) { var pch = { preview_url: p.url }; if (['New', 'Queued'].indexOf(pl.status) > -1) pch.status = 'Preview ready'; updateRow_(plt, pl, pch); }
          }
        }
      }
      break;
    case 'addOutreach':
      // From the Studio AI writer (10 Dec 2026): researched leads with their own email sequence. Returns per-lead results.
      return addOutreach_(p);
    case 'addLeads':
      // From the Studio autopilot: leads with a published email, ready for the morning routine to write to.
      return processBatch_({ leads: (p.leads || []).slice(0, 50) });
    case 'doNotEmail':
      // From Studio Cold calls: companies Michael phones instead. Never emailed, never added again by the
      // morning run (they are listed under ALL LEADS in the brief), keyed by email or else by company name.
      (p.items || []).slice(0, 500).forEach(function (x) {
        var company = String(x.company || '').trim();
        var why = ('cold call: ' + [company, String(x.domain || '').toLowerCase(), digits_(x.phone)].join(' | ')).slice(0, 300);
        if (x.email) addSuppression_(String(x.email).trim(), why);
        if (company) addSuppression_('company:' + company.toLowerCase(), why);
      });
      break;
    case 'setSetting':
      if (['AUTO_SEND', 'HOLD_MINUTES', 'DAILY_CAP_FIRST', 'DAILY_CAP_TOTAL', 'SEND_BATCHES', 'BATCH_SIZE', 'GAP_MINUTES', 'VOLUME_FROM', 'PREMIUM_RULE', 'VOLUME_CAP_FIRST', 'VOLUME_CAP_TOTAL', 'VOLUME_BATCH_SIZE', 'VOLUME_GAP_MINUTES', 'VOLUME_RAMP', 'PREVIEW_BASE_URL', 'MONTHLY_TARGET', 'CITIES', 'NICHES', 'LEADS_PER_RUN', 'TRACK_EMAILS', 'NOOPEN_DELAY_DAYS', 'AI_CONCEPTS'].indexOf(p.key) > -1) setSetting_(p.key, String(p.value).slice(0, 500));
      break;
    case 'runNow':
      tick();
      break;
    default:
      throw new Error('Unknown action ' + action);
  }
  return getDashboardData();
}

// ───────────────────────────── table helpers ─────────────────────────────
function table_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  var values = sh.getDataRange().getValues();
  var headers = values.shift() || [];
  var rows = values.map(function (v, i) {
    var o = { _row: i + 2 };
    headers.forEach(function (h, j) { o[h] = v[j]; });
    return o;
  });
  return { sheet: sh, headers: headers, rows: rows };
}

function appendObjects_(name, objs) {
  if (!objs.length) return;
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var data = objs.map(function (o) {
    return headers.map(function (h) { var v = o[h]; return v === undefined || v === null ? '' : cellSafe_(v); });
  });
  sh.getRange(sh.getLastRow() + 1, 1, data.length, headers.length).setValues(data);
}

function updateRow_(t, rowObj, changes) {
  Object.keys(changes).forEach(function (k) {
    var col = t.headers.indexOf(k);
    if (col === -1) return;
    var v = changes[k];
    t.sheet.getRange(rowObj._row, col + 1).setValue(v === undefined || v === null ? '' : cellSafe_(v));
    rowObj[k] = v;
  });
}

function cellSafe_(v) {
  // stop text that starts with = + - @ being treated as a formula
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function indexBy_(rows, key) {
  var o = {};
  rows.forEach(function (r) { o[r[key]] = r; });
  return o;
}

function settings_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Settings');
  var o = {};
  if (!sh) return o;
  sh.getDataRange().getValues().slice(1).forEach(function (r) { if (r[0]) o[r[0]] = String(r[1]); });
  return o;
}

function setSetting_(key, value) {
  var t = table_('Settings');
  var r = t.rows.filter(function (x) { return x.key === key; })[0];
  if (r) updateRow_(t, r, { value: value });
  else appendObjects_('Settings', [{ key: key, value: value, help: '' }]);
}

function suppressionSet_() {
  var o = {};
  table_('Suppression').rows.forEach(function (r) { if (r.email) o[String(r.email).toLowerCase()] = true; });
  return o;
}

function addSuppression_(email, reason) {
  email = String(email || '').toLowerCase();
  if (!email || suppressionSet_()[email]) return;
  appendObjects_('Suppression', [{ email: email, reason: reason, added: new Date() }]);
}

function log_(level, event, detail) {
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName('Log');
    if (!sh) return;
    sh.appendRow([new Date(), level, event, String(detail).slice(0, 4500)]);
    if (sh.getLastRow() > 3000) sh.deleteRows(2, 500);
  } catch (e) { /* ignore */ }
}

// ───────────────────────────── small utils ─────────────────────────────
function shortId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 8); }
function isTrue_(v) { return String(v).toUpperCase() === 'TRUE' || v === true; }
function stamp_() { return Utilities.formatDate(new Date(), TZ, 'dd MMM HH:mm'); }
function dayKey_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function iso_(d) {
  if (!d) return '';
  var x = d instanceof Date ? d : new Date(d);
  return isNaN(x.getTime()) ? '' : x.toISOString();
}
function norm_(s) { return String(s || '').toLowerCase().replace(/\b(ltd|limited|plc|nigeria|nig|company|co|inc)\b/g, '').replace(/[^a-z0-9]/g, ''); }
function digits_(s) { return String(s || '').replace(/\D/g, ''); }
function domainOf_(url) {
  var u = String(url || '').trim().toLowerCase();
  if (!u) return '';
  u = u.replace(/^https?:\/\//, '').replace(/^www\./, '');
  return u.split('/')[0].split('?')[0];
}
function extractEmail_(from) {
  var m = String(from || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(from || '')).trim().toLowerCase();
}
function inWindow_(s) {
  var now = new Date();
  var day = Number(Utilities.formatDate(now, TZ, 'u'));
  var hour = Number(Utilities.formatDate(now, TZ, 'H'));
  var days = String(s.SEND_DAYS || '1,2,3,4,5').split(',').map(Number);
  return days.indexOf(day) > -1 && hour >= Number(s.SEND_START_HOUR || 8) && hour <= Number(s.SEND_END_HOUR || 17);
}
function cleanReply_(text) {
  var lines = String(text || '').split(/\r?\n/);
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^On .+wrote:\s*$/.test(l) || /^-{2,}\s*Original Message/i.test(l) || /^From:\s/.test(l) && i > 0 ||
      /^Sent from my (iPhone|Android|phone)/i.test(l)) break;
    if (/^>/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n').trim();
}
function toHtml_(text) {
  var esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  esc = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1a1a1a">' +
    esc.split(/\n\n+/).map(function (p) { return '<p style="margin:0 0 12px">' + p.replace(/\n/g, '<br>') + '</p>'; }).join('') + '</div>';
}
function encodeWord_(s) {
  return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Utilities.base64Encode(s, Utilities.Charset.UTF_8) + '?=';
}
function wrap76_(b64) { return b64.replace(/(.{76})/g, '$1\r\n'); }
function waLink_(phone, text) {
  var d = digits_(phone);
  if (d.indexOf('0') === 0 && d.length === 11) d = '234' + d.slice(1);
  return 'https://wa.me/' + d + '?text=' + encodeURIComponent(text || '');
}
