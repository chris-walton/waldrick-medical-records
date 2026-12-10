-- Blood pressure, heart rate and weight tracking.
-- One row per reading. kind = 'bp' uses systolic/diastolic and optional pulse;
-- kind = 'hr' is a heart rate on its own (pulse only); kind = 'weight' uses weight_kg
-- plus optional height_cm (for growing children) and waist_cm.
-- Values are stored in metric; the UI converts to lb / ft-in for display.
-- measured_at is the wall-clock time the reading was taken, 'YYYY-MM-DDTHH:MM', with no
-- time zone, so a 7am reading stays 7am regardless of where it is viewed.
CREATE TABLE vitals (
  id                TEXT PRIMARY KEY,
  family_member_id  TEXT NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('bp', 'hr', 'weight')),
  measured_at       TEXT NOT NULL,
  systolic          INTEGER,           -- mmHg
  diastolic         INTEGER,           -- mmHg
  pulse             INTEGER,           -- beats per minute
  weight_kg         REAL,
  height_cm         REAL,              -- height at time of reading; null = use member height
  waist_cm          REAL,
  notes             TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE INDEX idx_vitals_member_kind ON vitals(family_member_id, kind, measured_at);

-- Current height, used for BMI when a weight reading has no height of its own.
ALTER TABLE family_members ADD COLUMN height_cm REAL;
