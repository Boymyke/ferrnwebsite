-- Contacts: people we meet at events and in person. Not clients yet, potential ones.
-- Where we met them, how to reach them, what their company does and the next touch to have with them.
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT,
  company TEXT,
  what_they_do TEXT,            -- what the person or company does
  website TEXT,
  email TEXT,
  phone TEXT,
  linkedin TEXT,
  city TEXT,
  country TEXT,
  met_at TEXT,                  -- event or place, e.g. "Lagos Startup Week 2026"
  met_on TEXT,                  -- date we met (YYYY-MM-DD)
  met_context TEXT,             -- what we talked about, who introduced us
  interest TEXT,                -- what they might need from Ferrn
  status TEXT NOT NULL DEFAULT 'New',   -- New | Keep warm | Following up | Interested | Became a lead | Not a fit
  next_touch TEXT,              -- date of the next touch point (YYYY-MM-DD)
  next_touch_note TEXT,         -- what that touch is: send the deck, invite to coffee, share a case study
  last_touch TEXT,              -- date of the last contact (YYYY-MM-DD)
  tags TEXT,
  notes TEXT,
  lead_id TEXT,                 -- set when the contact becomes a lead
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT,
  updated_at TEXT,
  updated_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_contacts_next_touch ON contacts(next_touch);
CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);
