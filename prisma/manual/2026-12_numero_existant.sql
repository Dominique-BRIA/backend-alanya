-- L'API AVEC UN NUMÉRO QUI EXISTE DÉJÀ (demande du 28/12/2026).
--
-- Une enseigne peut maintenant être LIÉE au compte de son propriétaire
-- (`developer_accounts.user_id` = `proprietaire_id`) : ses messages partent du
-- numéro que ses clients connaissent. Le serveur est alors un APPAREIL DE PLUS
-- de ce compte. Ses clés privées sont scellées avec une clé maîtresse gardée
-- HORS de la base (`CLE_APPAREIL_SERVEUR`).
--
-- Et, pour toutes les enseignes, une file des envois au webhook : un message
-- non reçu est réessayé, puis reste demandable pendant quelques jours.
--
-- Rejouable. N'ajoute que des tables et deux colonnes.

CREATE TABLE IF NOT EXISTS "appareil_serveur" (
  "user_id"   UUID        PRIMARY KEY REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "device_id" INTEGER     NOT NULL,
  "noyau"     BYTEA       NOT NULL,
  "cree_le"   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "appareil_serveur_session" (
  "user_id" UUID        NOT NULL REFERENCES "appareil_serveur" ("user_id") ON DELETE CASCADE ON UPDATE CASCADE,
  "adresse" VARCHAR(80) NOT NULL,
  "etat"    BYTEA       NOT NULL,
  PRIMARY KEY ("user_id", "adresse")
);

-- La clé d'un fichier chiffré que le logiciel peut encore télécharger ou envoyer.
CREATE TABLE IF NOT EXISTS "media_serveur" (
  "media_id"  UUID        NOT NULL REFERENCES "media_files" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id"   UUID        NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "scelle"    BYTEA       NOT NULL,
  "televerse" BOOLEAN     NOT NULL DEFAULT false,
  "expire_le" TIMESTAMPTZ NOT NULL,
  PRIMARY KEY ("media_id", "user_id")
);
CREATE INDEX IF NOT EXISTS "media_serveur_expire_idx" ON "media_serveur" ("expire_le");

-- Les conversations où l'on a déjà dit qu'un logiciel peut lire et répondre.
CREATE TABLE IF NOT EXISTS "numero_api_avis" (
  "conv_id" UUID        NOT NULL REFERENCES "conversation" ("conversID") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" UUID        NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "cree_le" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("conv_id", "user_id")
);

CREATE TABLE IF NOT EXISTS "webhook_livraison" (
  "id"             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  "developer_id"   UUID         NOT NULL REFERENCES "developer_accounts" ("developer_id") ON DELETE CASCADE ON UPDATE CASCADE,
  "message_id"     UUID         NOT NULL,
  -- Scellé, et vidé dès que le logiciel l'a reçu.
  "corps"          BYTEA,
  "essais"         INTEGER      NOT NULL DEFAULT 0,
  "prochain_essai" TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "dernier_echec"  VARCHAR(120),
  "cree_le"        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "expire_le"      TIMESTAMPTZ  NOT NULL,
  "recu_le"        TIMESTAMPTZ,
  UNIQUE ("developer_id", "message_id")
);
CREATE INDEX IF NOT EXISTS "webhook_livraison_dues_idx" ON "webhook_livraison" ("prochain_essai") WHERE "recu_le" IS NULL;
CREATE INDEX IF NOT EXISTS "webhook_livraison_expire_idx" ON "webhook_livraison" ("expire_le");

ALTER TABLE "developer_webhooks" ADD COLUMN IF NOT EXISTS "alerte_panne_le" TIMESTAMPTZ;
ALTER TABLE "developer_webhooks" ADD COLUMN IF NOT EXISTS "alerte_expiration_le" TIMESTAMPTZ;
