-- LE CODE DE RÉCUPÉRATION, HACHÉ (28/11/2026).
--
-- Il ouvre désormais aussi la sauvegarde des messages : il ne se garde plus
-- en clair. Les codes neufs ne sont rangés qu'en empreinte (bcrypt). Les codes
-- d'avant restent dans "idRecuperation" le temps qu'un appareil les relie à la
-- sauvegarde, puis sont hachés et effacés par l'API.
--
-- Rejouable (deployer.sh applique tous les fichiers de ce dossier).
ALTER TABLE "users"
    ADD COLUMN IF NOT EXISTS "id_recuperation_empreinte" VARCHAR(100);
