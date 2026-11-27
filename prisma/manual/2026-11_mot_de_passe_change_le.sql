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

-- Les serrures posées avant cette colonne ne sont PAS datées « à vérifier » :
-- le bandeau « confirmez votre mot de passe » la redemanderait alors à tout le
-- monde. Chaque appareil qui a la clé les éprouve une fois, en silence, quand
-- la date est vide.

-- LA RÉINITIALISATION, LE BLOC DE CONTRÔLE ET LE PASSAGE DE LA CLÉ (27/11/2026).
ALTER TABLE "users"
    ADD COLUMN IF NOT EXISTS "mot_de_passe_reinitialise_le" TIMESTAMPTZ;
ALTER TABLE "users"
    ADD COLUMN IF NOT EXISTS "e2ee_controle_archive" VARCHAR(128);

CREATE TABLE IF NOT EXISTS "e2ee_demandes_cle" (
    "id"                   UUID         NOT NULL DEFAULT gen_random_uuid(),
    "alanyaID"             UUID         NOT NULL,
    "appareil"             VARCHAR(64)  NOT NULL,
    "libelle"              VARCHAR(120) NOT NULL DEFAULT '',
    "cle_publique"         VARCHAR(64)  NOT NULL,
    "mot_de_passe_verifie" BOOLEAN      NOT NULL DEFAULT false,
    "etat"                 VARCHAR(12)  NOT NULL DEFAULT 'ouverte',
    "enveloppe"            TEXT,
    "cree_le"              TIMESTAMPTZ  NOT NULL DEFAULT now(),
    "expire_le"            TIMESTAMPTZ  NOT NULL,
    "servi_le"             TIMESTAMPTZ,
    CONSTRAINT "e2ee_demandes_cle_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_demandes_cle_alanyaID_fkey" FOREIGN KEY ("alanyaID")
        REFERENCES "users"("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "e2ee_demandes_cle_alanyaID_etat_idx"
    ON "e2ee_demandes_cle" ("alanyaID", "etat");
