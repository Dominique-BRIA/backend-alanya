-- LES SERRURES « CONTACTS » ET « CODE » (28/11/2026).
--
-- 🐛 La contrainte e2ee_serrures_appareil_selon_type n'admettait, sans
-- appareil, que 'motdepasse' et 'recuperation' : la serrure « contacts »
-- (chantier 2, 27/11/2026) y était refusée par la base. Et la serrure « code »
-- (le code de récupération du compte, qui ouvre désormais aussi la sauvegarde)
-- arrive maintenant. Les deux suivent la PERSONNE : appareil vide.
--
-- Rejouable : on retire la contrainte, on la repose dans sa forme actuelle.
BEGIN;

ALTER TABLE "e2ee_serrures" DROP CONSTRAINT IF EXISTS "e2ee_serrures_appareil_selon_type";
ALTER TABLE "e2ee_serrures"
  ADD CONSTRAINT "e2ee_serrures_appareil_selon_type"
  CHECK (
    ("type" = 'trousseau' AND "appareil" <> '')
    OR ("type" IN ('motdepasse', 'recuperation', 'contacts', 'code') AND "appareil" = '')
  );

COMMIT;
