-- LES FONCTIONS D'ADMINISTRATION ET LA VÉRIFICATION D'EMPREINTES À DEUX
-- (réunion du 30/12/2026, points A7 et A10 de la feuille de route).
--
-- 1. `gestion_fonction` : ce qu'un compte de la console peut faire EN PLUS de
--    son rôle. Le super-admin les distribue mais ne se les donne pas : aucun
--    compte, même le plus puissant, ne réunit seul toutes les fonctions.
--      empreintes.demander   demande et consulte une vérification d'empreinte
--      empreintes.autoriser  autorise la demande d'un AUTRE, et voit le résultat
--      diffusions.valider    valide la diffusion rédigée par un AUTRE
--      acces.limite          le compte n'a QUE ses fonctions, rien de son rôle
--
-- 2. `gestion_empreinte_demande` : une demande de vérification, son motif, la
--    décision du second responsable, et le résultat figé à l'autorisation.
--
-- 3. `gestion_empreinte_acces` : le journal des accès à un résultat.
--
-- ⚠️ LA RÈGLE DES DEUX PERSONNES EST AUSSI EN BASE (CHECK) : une ligne décidée
-- par son propre demandeur est refusée, d'où que vienne l'écriture.
--
-- Rejouable. N'ajoute que des tables : rien d'existant n'est modifié.

CREATE TABLE IF NOT EXISTS "gestion_fonction" (
  "user_id"    UUID         NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "fonction"   VARCHAR(40)  NOT NULL,
  "donnee_par" VARCHAR(64)  NOT NULL,
  "donnee_le"  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "fonction"),
  CONSTRAINT "gestion_fonction_connue" CHECK ("fonction" IN
    ('empreintes.demander', 'empreintes.autoriser', 'diffusions.valider', 'acces.limite'))
);

CREATE TABLE IF NOT EXISTS "gestion_empreinte_demande" (
  "id"                BIGSERIAL    PRIMARY KEY,
  "demandeur_id"      UUID         NOT NULL,
  "demandeur_nom"     VARCHAR(100) NOT NULL,
  "motif"             VARCHAR(500) NOT NULL,
  "empreinte_visible" CHAR(32),
  "empreinte_cachee"  CHAR(32),
  "fichier_nom"       VARCHAR(255),
  "fichier_nature"    VARCHAR(20),
  "fichier_taille"    BIGINT,
  "fichier_sha256"    CHAR(64),
  "fichier_chiffre"   BOOLEAN      NOT NULL DEFAULT FALSE,
  "statut"            VARCHAR(12)  NOT NULL DEFAULT 'en_attente',
  "demande_ip"        VARCHAR(64),
  "demande_navigateur" VARCHAR(45),
  "demande_systeme"   VARCHAR(45),
  "cree_le"           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "expire_le"         TIMESTAMPTZ  NOT NULL,
  "decideur_id"       UUID,
  "decideur_nom"      VARCHAR(100),
  "decide_le"         TIMESTAMPTZ,
  "motif_refus"       VARCHAR(500),
  "resultat"          JSONB,
  CONSTRAINT "gestion_empreinte_demande_statut" CHECK ("statut" IN ('en_attente', 'autorisee', 'refusee')),
  CONSTRAINT "gestion_empreinte_demande_objet" CHECK
    ("empreinte_visible" IS NOT NULL OR "fichier_sha256" IS NOT NULL),
  CONSTRAINT "gestion_empreinte_demande_motif" CHECK (length(btrim("motif")) >= 10),
  CONSTRAINT "gestion_empreinte_demande_deux_personnes" CHECK
    ("decideur_id" IS NULL OR "decideur_id" <> "demandeur_id"),
  CONSTRAINT "gestion_empreinte_demande_resultat" CHECK
    ("resultat" IS NULL OR ("statut" = 'autorisee' AND "decideur_id" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "gestion_empreinte_demande_liste_idx"
  ON "gestion_empreinte_demande" ("statut", "cree_le" DESC);

-- ⚠️ Pas de cascade : le journal survit à tout.
CREATE TABLE IF NOT EXISTS "gestion_empreinte_acces" (
  "id"          BIGSERIAL    PRIMARY KEY,
  "demande_id"  BIGINT       NOT NULL REFERENCES "gestion_empreinte_demande" ("id"),
  "user_id"     UUID         NOT NULL,
  "nom"         VARCHAR(100) NOT NULL,
  "email"       VARCHAR(100),
  "geste"       VARCHAR(12)  NOT NULL,
  "ip"          VARCHAR(64),
  "navigateur"  VARCHAR(45),
  "systeme"     VARCHAR(45),
  "cree_le"     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT "gestion_empreinte_acces_geste" CHECK
    ("geste" IN ('demande', 'autorisation', 'refus', 'consultation', 'rapport'))
);
CREATE INDEX IF NOT EXISTS "gestion_empreinte_acces_date_idx"
  ON "gestion_empreinte_acces" ("cree_le" DESC);
CREATE INDEX IF NOT EXISTS "gestion_empreinte_acces_demande_idx"
  ON "gestion_empreinte_acces" ("demande_id");
