-- ============================================
-- SCI Le Nid — Migration v2
-- À exécuter dans Supabase SQL Editor
-- ============================================

-- 1. Table messages (communication)
CREATE TABLE IF NOT EXISTS messages (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id text NOT NULL,
  texte text NOT NULL,
  created_at timestamptz DEFAULT now(),
  pinned boolean DEFAULT false,
  pin_duration_hours integer,
  pin_started_at timestamptz
);
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "messages_all" ON messages FOR ALL USING (true) WITH CHECK (true);
ALTER PUBLICATION supabase_realtime ADD TABLE messages;

-- 2. Table user_pins (mots de passe)
CREATE TABLE IF NOT EXISTS user_pins (
  user_id text PRIMARY KEY,
  pin text NOT NULL,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE user_pins ENABLE ROW LEVEL SECURITY;
CREATE POLICY "pins_all" ON user_pins FOR ALL USING (true) WITH CHECK (true);

-- 3. Colonnes pin dashboard sur echeances
ALTER TABLE echeances ADD COLUMN IF NOT EXISTS pinned_dashboard boolean DEFAULT false;
ALTER TABLE echeances ADD COLUMN IF NOT EXISTS pin_duration_hours integer;
ALTER TABLE echeances ADD COLUMN IF NOT EXISTS pin_started_at timestamptz;
