-- LES CONTACTS DE RÉCUPÉRATION (27/11/2026, chantier 2).
--
-- Un secret dédié, partagé en 2 sur 3 entre trois contacts ; les demandes
-- d'aide, et les réponses des contacts. Voir `E2eeContactRecuperation` dans
-- le schéma. Rejouable (deployer.sh applique tous les fichiers de ce dossier).

CREATE TABLE IF NOT EXISTS "e2ee_contacts_recuperation" (
    "id"             UUID        NOT NULL DEFAULT gen_random_uuid(),
    "proprietaire"   UUID        NOT NULL,
    "contact"        UUID        NOT NULL,
    "generation"     INTEGER     NOT NULL,
    "indice"         SMALLINT    NOT NULL,
    "part"           TEXT        NOT NULL,
    "version_compte" INTEGER     NOT NULL,
    "etat"           VARCHAR(10) NOT NULL DEFAULT 'invite',
    "cree_le"        TIMESTAMPTZ NOT NULL DEFAULT now(),
    "repond_le"      TIMESTAMPTZ,
    CONSTRAINT "e2ee_contacts_recuperation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_contacts_recuperation_proprietaire_fkey" FOREIGN KEY ("proprietaire")
        REFERENCES "users"("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "e2ee_contacts_recuperation_contact_fkey" FOREIGN KEY ("contact")
        REFERENCES "users"("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "e2ee_contacts_recuperation_proprietaire_contact_key"
    ON "e2ee_contacts_recuperation" ("proprietaire", "contact");
CREATE INDEX IF NOT EXISTS "e2ee_contacts_recuperation_contact_etat_idx"
    ON "e2ee_contacts_recuperation" ("contact", "etat");

CREATE TABLE IF NOT EXISTS "e2ee_demandes_contacts" (
    "id"           UUID        NOT NULL DEFAULT gen_random_uuid(),
    "proprietaire" UUID        NOT NULL,
    "appareil"     VARCHAR(64) NOT NULL,
    "cle_publique" VARCHAR(64) NOT NULL,
    "generation"   INTEGER     NOT NULL,
    "sollicites"   UUID[]      NOT NULL DEFAULT '{}',
    "etat"         VARCHAR(12) NOT NULL DEFAULT 'ouverte',
    "cree_le"      TIMESTAMPTZ NOT NULL DEFAULT now(),
    "expire_le"    TIMESTAMPTZ NOT NULL,
    CONSTRAINT "e2ee_demandes_contacts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_demandes_contacts_proprietaire_fkey" FOREIGN KEY ("proprietaire")
        REFERENCES "users"("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "e2ee_demandes_contacts_proprietaire_etat_idx"
    ON "e2ee_demandes_contacts" ("proprietaire", "etat");

CREATE TABLE IF NOT EXISTS "e2ee_reponses_contact" (
    "id"        UUID        NOT NULL DEFAULT gen_random_uuid(),
    "demande"   UUID        NOT NULL,
    "contact"   UUID        NOT NULL,
    "accord"    BOOLEAN     NOT NULL,
    "indice"    SMALLINT    NOT NULL,
    "enveloppe" TEXT,
    "cree_le"   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "e2ee_reponses_contact_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e2ee_reponses_contact_demande_fkey" FOREIGN KEY ("demande")
        REFERENCES "e2ee_demandes_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "e2ee_reponses_contact_contact_fkey" FOREIGN KEY ("contact")
        REFERENCES "users"("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "e2ee_reponses_contact_demande_contact_key"
    ON "e2ee_reponses_contact" ("demande", "contact");
