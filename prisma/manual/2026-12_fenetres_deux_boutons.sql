-- FENÊTRES : UN SECOND BOUTON (11/12/2026, demande du user : « deux boutons
-- max et non 1 »).
--
-- `bouton2_action` NUL : pas de second bouton. Sinon `fermer` | `lien` |
-- `mise_a_jour`, comme le premier. Les applications déjà installées ne lisent
-- que le premier (`bouton`) ; les nouvelles lisent la liste `boutons`.
--
-- Additif et rejouable sans effet.

ALTER TABLE "fenetres_app" ADD COLUMN IF NOT EXISTS "bouton2_libelle" VARCHAR(60);
ALTER TABLE "fenetres_app" ADD COLUMN IF NOT EXISTS "bouton2_action"  VARCHAR(20);
ALTER TABLE "fenetres_app" ADD COLUMN IF NOT EXISTS "bouton2_lien"    VARCHAR(500);
