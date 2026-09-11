-- ============================================
-- SCI Le Nid — Migration v4 : Versements associés
-- ============================================

-- 1. Table versements (contributions mensuelles des associés)
CREATE TABLE IF NOT EXISTS versements (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id text NOT NULL,
  mois text NOT NULL,
  montant numeric NOT NULL,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE versements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "versements_all" ON versements FOR ALL USING (true) WITH CHECK (true);
ALTER PUBLICATION supabase_realtime ADD TABLE versements;

-- 2. Montant mensuel attendu par associé dans la config
ALTER TABLE compte_config ADD COLUMN IF NOT EXISTS versement_mensuel numeric DEFAULT 0;

-- 3. Sécurité : s'assurer que la ligne config existe
INSERT INTO compte_config (id, solde_initial, versement_mensuel)
VALUES ('main', 0, 0)
ON CONFLICT (id) DO NOTHING;
