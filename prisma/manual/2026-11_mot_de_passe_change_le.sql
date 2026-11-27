-- LA DATE DU DERNIER CHANGEMENT DE MOT DE PASSE (27/11/2026).
--
-- Une serrure « mot de passe » de la sauvegarde chiffrée posée AVANT cette date
-- est périmée : elle s'ouvre encore avec l'ANCIEN mot de passe. L'appareil qui
-- a la clé la refait à la connexion — et, grâce à cette date, ne paie le calcul
-- (Argon2id, une à deux secondes) que lorsque c'est nécessaire.
--
-- Rejouable (deployer.sh applique tous les fichiers de ce dossier).
ALTER TABLE "users"
    ADD COLUMN IF NOT EXISTS "mot_de_passe_change_le" TIMESTAMPTZ;

-- Les serrures posées avant cette colonne n'ont jamais été éprouvées : on les
-- déclare à vérifier UNE fois. L'appareil qui a la clé la refait (même mot de
-- passe, sel neuf), et la question ne se repose plus. Rejouable : seules les
-- lignes encore vides sont touchées.
UPDATE "users" SET "mot_de_passe_change_le" = now()
 WHERE "mot_de_passe_change_le" IS NULL
   AND "alanyaID" IN (SELECT "alanyaID" FROM "e2ee_serrures" WHERE "type" = 'motdepasse');
