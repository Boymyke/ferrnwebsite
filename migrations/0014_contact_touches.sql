-- Touchpoints with a contact: each conversation (met, call, email, WhatsApp, meeting), what it was about,
-- and the next touch agreed at that point. The contact keeps the latest next touch for sorting.
CREATE TABLE IF NOT EXISTS contact_touches (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL,
  at TEXT NOT NULL,             -- date of the conversation (YYYY-MM-DD)
  kind TEXT NOT NULL DEFAULT 'call',   -- met | call | email | whatsapp | meeting | linkedin | other
  summary TEXT NOT NULL,        -- what it was about / what was said
  next_touch TEXT,              -- next touch date agreed then
  next_touch_note TEXT,         -- what to do at the next touch
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_contact_touches_contact ON contact_touches(contact_id, at);
