-- DEUX PERSONNES POUR UNE DIFFUSION (réunion du 30/12/2026, point A7).
--
-- L'un rédige, l'autre relit tout et valide : rien ne part avant. Une diffusion
-- naît donc `a_valider` ; la validation la rend `planifiee`, le refus `refusee`.
--
-- Celles qui étaient déjà planifiées le restent : elles ont été lancées sous
-- l'ancienne règle, et les bloquer en silence ferait manquer un envoi attendu.
--
-- Rejouable.

ALTER TABLE "diffusion" ADD COLUMN IF NOT EXISTS "cree_par_nom" VARCHAR(100);
ALTER TABLE "diffusion" ADD COLUMN IF NOT EXISTS "decide_par" VARCHAR(64);
ALTER TABLE "diffusion" ADD COLUMN IF NOT EXISTS "decide_par_nom" VARCHAR(100);
ALTER TABLE "diffusion" ADD COLUMN IF NOT EXISTS "decide_le" TIMESTAMPTZ;
ALTER TABLE "diffusion" ADD COLUMN IF NOT EXISTS "motif_refus" VARCHAR(500);

ALTER TABLE "diffusion" DROP CONSTRAINT IF EXISTS "diffusion_statut_valide";
ALTER TABLE "diffusion" ADD CONSTRAINT "diffusion_statut_valide"
  CHECK ("statut" IN ('a_valider', 'refusee', 'planifiee', 'en_cours', 'terminee', 'annulee', 'echec'));

ALTER TABLE "diffusion" ALTER COLUMN "statut" SET DEFAULT 'a_valider';

-- L'auteur ne valide jamais la sienne, d'où que vienne l'écriture.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'diffusion_deux_personnes') THEN
    ALTER TABLE "diffusion" ADD CONSTRAINT "diffusion_deux_personnes"
      CHECK ("decide_par" IS NULL OR "decide_par" <> "cree_par");
  END IF;
END $$;
