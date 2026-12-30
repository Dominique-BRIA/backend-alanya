-- LE SUIVI DE DOSSIER PAR L'API (réunion du 30/12/2026, A1 et A4).
--
-- Une seule API pour toute la plateforme, ouverte par une clé créée dans la
-- console d'administration : elle n'appartient ni à une organisation, ni à un
-- centre de messagerie. Chaque message part au nom de l'ORGANISATION, par un
-- compte à sens unique (`type_compte` 7) créé au premier envoi.
--
-- Rejouable. N'ajoute que des tables.

CREATE TABLE IF NOT EXISTS "cle_plateforme" (
  "id"          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  "nom"         VARCHAR(80)  NOT NULL,
  "empreinte"   VARCHAR(64)  NOT NULL UNIQUE,
  "prefixe"     VARCHAR(20)  NOT NULL,
  "actif"       BOOLEAN      NOT NULL DEFAULT true,
  "creee_par"   VARCHAR(120) NOT NULL,
  "creee_le"    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "utilisee_le" TIMESTAMPTZ
);

-- Le compte au nom duquel une organisation informe ses usagers.
CREATE TABLE IF NOT EXISTS "organisation_emetteur" (
  "id_company" INTEGER NOT NULL PRIMARY KEY REFERENCES "company" ("idcompany") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id"    UUID    NOT NULL UNIQUE REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Une ligne = un avis envoyé. Les libellés sont recopiés : un service renommé
-- plus tard ne doit pas réécrire ce que la personne a reçu.
CREATE TABLE IF NOT EXISTS "dossier_avis" (
  "id"           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  "cle_id"       UUID         REFERENCES "cle_plateforme" ("id") ON DELETE SET NULL,
  "id_client"    VARCHAR(100),
  "evenement"    VARCHAR(20)  NOT NULL CHECK ("evenement" IN ('pris_en_charge', 'transfere', 'piece_manquante')),
  "reference"    VARCHAR(60),
  "id_company"   INTEGER      NOT NULL REFERENCES "company" ("idcompany") ON DELETE CASCADE ON UPDATE CASCADE,
  "organisation" VARCHAR(100) NOT NULL,
  "unite"        VARCHAR(100) NOT NULL,
  "service"      VARCHAR(100) NOT NULL,
  "vers_service" VARCHAR(100),
  "piece"        VARCHAR(200),
  "user_id"      UUID         NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "message_id"   UUID,
  "cree_le"      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "dossier_avis_cle_client" ON "dossier_avis" ("cle_id", "id_client");
CREATE INDEX IF NOT EXISTS "dossier_avis_recents" ON "dossier_avis" ("cree_le" DESC);
