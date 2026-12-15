-- Rumble Aid Supabase Schema & Seed Data
-- Run this in your Supabase Dashboard -> SQL Editor -> New Query

-- 1. Create Tables
CREATE TABLE IF NOT EXISTS ambulances (
  id TEXT PRIMARY KEY,
  driver_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('ALS', 'BLS')),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'BUSY')) DEFAULT 'AVAILABLE'
);

CREATE TABLE IF NOT EXISTS hospitals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  cardiac_beds INTEGER NOT NULL DEFAULT 0,
  trauma_beds INTEGER NOT NULL DEFAULT 0,
  maternity_beds INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS emergencies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_lat DOUBLE PRECISION NOT NULL,
  patient_lng DOUBLE PRECISION NOT NULL,
  triage_type TEXT NOT NULL,
  is_bystander BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  assigned_ambulance_id TEXT REFERENCES ambulances(id),
  assigned_hospital_id TEXT REFERENCES hospitals(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Disable Row Level Security (RLS) for hackathon testing
ALTER TABLE ambulances DISABLE ROW LEVEL SECURITY;
ALTER TABLE hospitals DISABLE ROW LEVEL SECURITY;
ALTER TABLE emergencies DISABLE ROW LEVEL SECURITY;

-- 3. Enable Realtime on all 3 tables
ALTER PUBLICATION supabase_realtime ADD TABLE ambulances;
ALTER PUBLICATION supabase_realtime ADD TABLE hospitals;
ALTER PUBLICATION supabase_realtime ADD TABLE emergencies;

-- 4. Seed 3 Ambulances (2 ALS, 1 BLS) in Pune
INSERT INTO ambulances (id, driver_name, type, lat, lng, status) VALUES
  ('ALS-01', 'R. Deshmukh', 'ALS', 18.5245, 73.8485, 'AVAILABLE'),
  ('ALS-02', 'S. Kulkarni', 'ALS', 18.5310, 73.8640, 'AVAILABLE'),
  ('BLS-03', 'A. Patil', 'BLS', 18.5140, 73.8590, 'AVAILABLE')
ON CONFLICT (id) DO NOTHING;

-- 5. Seed 3 Real Pune Hospitals
INSERT INTO hospitals (id, name, lat, lng, cardiac_beds, trauma_beds, maternity_beds) VALUES
  ('hosp-ruby', 'Ruby Hall Clinic', 18.5336, 73.8772, 6, 4, 3),
  ('hosp-sahyadri', 'Sahyadri Hospital', 18.5112, 73.8396, 4, 5, 4),
  ('hosp-jehangir', 'Jehangir Hospital', 18.5293, 73.8758, 5, 3, 5)
ON CONFLICT (id) DO NOTHING;
