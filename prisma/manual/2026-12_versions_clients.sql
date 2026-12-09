-- VERSIONS DES APPLICATIONS ET FENÊTRES DE LA CONSOLE (09/12/2026).
--
-- 1. `appareils_versions` : la dernière version vue de chaque appareil d'un
--    compte (téléphone ou navigateur), notée par le serveur temps réel à la
--    connexion. Sert au ciblage des annonces et des fenêtres, à la page
--    « Versions » de la console, et à la mise à jour obligatoire.
--    Un appareil qui n'envoie rien porte une version antérieure à ce lot.
--
-- 2. `fenetres_app` : les fenêtres que la console fait apparaître au
--    démarrage du site et du téléphone (information, mise à jour conseillée).
--    `fenetres_app_vues` : qui l'a déjà vue (fréquence « une fois »).
--
-- Les réglages (version minimale, refus des applications sans version, lien
-- Play Store, APK déposé) vivent dans `gestion_reglage` (clés `application.*`).
--
-- Additif et rejouable sans effet.

CREATE TABLE IF NOT EXISTS "appareils_versions" (
    "alanyaID"   UUID NOT NULL REFERENCES "users"("alanyaID") ON DELETE CASCADE,
    "appareil"   VARCHAR(64) NOT NULL,
    "plateforme" VARCHAR(10) NOT NULL,
    "build"      INTEGER,
    "version"    VARCHAR(40),
    "vu_le"      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY ("alanyaID", "appareil")
);

CREATE INDEX IF NOT EXISTS "idx_appareils_versions_plateforme"
    ON "appareils_versions" ("plateforme", "build");

CREATE TABLE IF NOT EXISTS "fenetres_app" (
    "id"             BIGSERIAL PRIMARY KEY,
    "titre"          VARCHAR(120) NOT NULL,
    "texte"          TEXT NOT NULL,
    "bouton_libelle" VARCHAR(60),
    "bouton_action"  VARCHAR(20) NOT NULL DEFAULT 'fermer',
    "bouton_lien"    VARCHAR(500),
    "plateformes"    TEXT[] NOT NULL DEFAULT '{}',
    "build_min"      INTEGER,
    "build_max"      INTEGER,
    "criteres"       JSONB,
    "debut"          TIMESTAMPTZ,
    "fin"            TIMESTAMPTZ,
    "frequence"      VARCHAR(20) NOT NULL DEFAULT 'une_fois',
    "active"         BOOLEAN NOT NULL DEFAULT TRUE,
    "cree_par"       VARCHAR(64),
    "cree_le"        TIMESTAMPTZ NOT NULL DEFAULT now(),
    "maj_le"         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "fenetres_app_action" CHECK ("bouton_action" IN ('fermer', 'lien', 'mise_a_jour')),
    CONSTRAINT "fenetres_app_frequence" CHECK ("frequence" IN ('une_fois', 'chaque_demarrage'))
);

CREATE TABLE IF NOT EXISTS "fenetres_app_vues" (
    "fenetre_id" BIGINT NOT NULL REFERENCES "fenetres_app"("id") ON DELETE CASCADE,
    "alanyaID"   UUID NOT NULL REFERENCES "users"("alanyaID") ON DELETE CASCADE,
    "vue_le"     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY ("fenetre_id", "alanyaID")
);
