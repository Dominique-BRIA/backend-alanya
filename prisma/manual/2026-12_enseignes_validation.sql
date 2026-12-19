-- LA VALIDATION DES ENSEIGNES (19/12/2026, décision du user).
--
-- Une enseigne créée depuis l'espace développeur reste EN ATTENTE : elle
-- n'écrit qu'au numéro de son propriétaire (essais) tant que la console
-- Alanya ou le superroot de la plateforme partenaires ne l'a pas validée.
--
--   statut        en_attente | active | refusee | suspendue
--   motif         le motif du refus ou de la suspension (montré au propriétaire)
--   decide_le     quand la dernière décision a été prise
--   decide_par    qui l'a prise (nom lisible, pas un identifiant)
--   decide_depuis console | partenaires
--   notifie_le    quand le propriétaire a été prévenu par le compte officiel ;
--                 NUL après une décision = message à envoyer (le serveur le
--                 fait dans les 30 secondes, d'où que vienne la décision)
--
-- Les enseignes qui existaient avant restent ACTIVES (décision du user), sans
-- message. Rejouable : l'activation des anciennes ne se fait qu'à l'ajout de
-- la colonne, jamais plus tard (sinon elle validerait les nouvelles demandes).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'developer_accounts' AND column_name = 'statut'
  ) THEN
    ALTER TABLE "developer_accounts"
      ADD COLUMN "statut" VARCHAR(12) NOT NULL DEFAULT 'en_attente';
    UPDATE "developer_accounts"
      SET "statut" = 'active';
  END IF;
END $$;

ALTER TABLE "developer_accounts" ADD COLUMN IF NOT EXISTS "motif" VARCHAR(500);
ALTER TABLE "developer_accounts" ADD COLUMN IF NOT EXISTS "decide_le" TIMESTAMPTZ;
ALTER TABLE "developer_accounts" ADD COLUMN IF NOT EXISTS "decide_par" VARCHAR(120);
ALTER TABLE "developer_accounts" ADD COLUMN IF NOT EXISTS "decide_depuis" VARCHAR(12);
ALTER TABLE "developer_accounts" ADD COLUMN IF NOT EXISTS "notifie_le" TIMESTAMPTZ;

-- Les anciennes enseignes n'ont rien à annoncer.
UPDATE "developer_accounts"
  SET "notifie_le" = COALESCE("notifie_le", now())
  WHERE "decide_le" IS NULL AND "statut" = 'active';

-- Les bornes en base : deux systèmes écrivent dans cette table.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'developer_accounts_statut_check') THEN
    ALTER TABLE "developer_accounts" ADD CONSTRAINT "developer_accounts_statut_check"
      CHECK ("statut" IN ('en_attente', 'active', 'refusee', 'suspendue'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'developer_accounts_decide_depuis_check') THEN
    ALTER TABLE "developer_accounts" ADD CONSTRAINT "developer_accounts_decide_depuis_check"
      CHECK ("decide_depuis" IS NULL OR "decide_depuis" IN ('console', 'partenaires'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "developer_accounts_statut_idx"
  ON "developer_accounts" ("statut", "created_at");
CREATE INDEX IF NOT EXISTS "developer_accounts_a_notifier_idx"
  ON "developer_accounts" ("decide_le") WHERE "notifie_le" IS NULL;
