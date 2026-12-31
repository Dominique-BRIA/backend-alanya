-- LE SUIVI EN DIRECT SUR UNE CARTE (réunion du 30/12/2026, point A11).
--
-- 1. `suivi_direct` : qui suit qui, pourquoi, de quand à quand. C'est le
--    journal, et c'est aussi ce qui dit au téléphone suivi de l'afficher.
-- 2. `geo_consentement.version` : 2 = la personne a accepté l'écran qui PARLE
--    du suivi en direct. Les accords d'avant (1) valent pour les relevés toutes
--    les cinq minutes, pas pour le direct : ils sont redemandés.
-- 3. La fonction `deplacements.suivre`.
--
-- Rejouable.
CREATE TABLE IF NOT EXISTS "suivi_direct" (
  "id"            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  "suiveur_id"    UUID         NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "cible_id"      UUID         NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "motif"         VARCHAR(300) NOT NULL,
  "debut"         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "dernier_signe" TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "fin"           TIMESTAMPTZ,
  CONSTRAINT "suivi_direct_pas_soi" CHECK ("suiveur_id" <> "cible_id")
);
CREATE INDEX IF NOT EXISTS "suivi_direct_ouverts_idx" ON "suivi_direct" ("cible_id", "dernier_signe") WHERE "fin" IS NULL;
CREATE INDEX IF NOT EXISTS "suivi_direct_debut_idx" ON "suivi_direct" ("debut" DESC);

ALTER TABLE "geo_consentement" ADD COLUMN IF NOT EXISTS "version" SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE "gestion_fonction" DROP CONSTRAINT IF EXISTS "gestion_fonction_connue";
ALTER TABLE "gestion_fonction" ADD CONSTRAINT "gestion_fonction_connue" CHECK ("fonction" IN
  ('empreintes.demander', 'empreintes.autoriser', 'diffusions.valider', 'deplacements.suivre', 'acces.limite'));
