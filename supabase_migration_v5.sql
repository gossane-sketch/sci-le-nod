-- ============================================
-- SCI Le Nid — Migration v5 : Montant par associé + date versement
-- ============================================

-- 1. Config montant mensuel par associé
CREATE TABLE IF NOT EXISTS versement_config (
  user_id text PRIMARY KEY,
  montant_mensuel numeric DEFAULT 0
);
ALTER TABLE versement_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "vconfig_all" ON versement_config FOR ALL USING (true) WITH CHECK (true);
ALTER PUBLICATION supabase_realtime ADD TABLE versement_config;

-- 2. Insérer les 4 associés avec montant à 0
INSERT INTO versement_config (user_id, montant_mensuel) VALUES
  ('frederique', 0), ('raphael', 0), ('jose', 0), ('virginia', 0)
ON CONFLICT (user_id) DO NOTHING;

-- 3. Date de versement sur la table versements
ALTER TABLE versements ADD COLUMN IF NOT EXISTS date_versement date;
