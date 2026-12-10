-- LOGOS DE FÊTE DU SITE (10/12/2026).
--
-- La console dépose des logos (Noël, Nouvel An, 20 mai…) et choisit celui que
-- le SITE affiche : tout de suite (`actif`), ou entre deux dates (`debut`,
-- `fin`). Aucun logo en vigueur : le site garde son logo habituel. Le
-- téléphone n'est pas concerné (décision du user).
--
-- L'image est réduite et convertie en WebP par la console AVANT l'envoi
-- (256 px, quelques dizaines de Ko) ; le fichier vit dans
-- `storage/logos/<empreinte>.webp`, servi avec un cache d'un an.
--
-- Additif et rejouable sans effet.

CREATE TABLE IF NOT EXISTS "logos_site" (
    "id"       BIGSERIAL PRIMARY KEY,
    "nom"      VARCHAR(80) NOT NULL,
    "fichier"  VARCHAR(64) NOT NULL,
    "taille"   INTEGER NOT NULL,
    "actif"    BOOLEAN NOT NULL DEFAULT FALSE,
    "debut"    TIMESTAMPTZ,
    "fin"      TIMESTAMPTZ,
    "cree_par" VARCHAR(64),
    "cree_le"  TIMESTAMPTZ NOT NULL DEFAULT now(),
    "maj_le"   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "logos_site_dates" CHECK ("fin" IS NULL OR "debut" IS NULL OR "fin" > "debut")
);
