-- ============================================
-- SCI Le Nid — Migration v3 : Revenus / Dépenses / Solde initial
-- ============================================

-- 1. Ajouter le type (revenu ou depense) sur la table depenses
ALTER TABLE depenses ADD COLUMN IF NOT EXISTS type text DEFAULT 'depense';

-- 2. Table de configuration du compte (solde de départ)
CREATE TABLE IF NOT EXISTS compte_config (
  id text PRIMARY KEY DEFAULT 'main',
  solde_initial numeric DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE compte_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "config_all" ON compte_config FOR ALL USING (true) WITH CHECK (true);
ALTER PUBLICATION supabase_realtime ADD TABLE compte_config;

-- 3. Insérer la ligne de config par défaut
INSERT INTO compte_config (id, solde_initial) VALUES ('main', 0) ON CONFLICT DO NOTHING;
