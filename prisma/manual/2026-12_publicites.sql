-- PUBLICITÉS DU PANNEAU D'INFORMATIONS (18/12/2026, demande du user).
--
-- Quand on ouvre une conversation sur le web, le panneau de droite montre
-- d'abord une publicité — image ou vidéo — sur les deux tiers de sa hauteur ;
-- les informations de la conversation restent dessous. Au bout de
-- `duree_secondes`, l'encart disparaît et elles reprennent toute la place.
--
-- ⚠️ CETTE BASE EST PARTAGÉE AVEC alanyaCenter, qui la décrit dans SON PROPRE
-- schéma Prisma (63 de nos 135 modèles y figurent déjà). La console de
-- Choufouane doit donc recopier `model Publicite` et `model PubliciteVue` à
-- l'identique chez elle, sinon son client Prisma ignorera ces tables.
--
-- ⚠️ `media_url` EST UN CHEMIN RELATIF dans le seau ouvert, jamais une adresse
-- complète — même convention que `users.avatar_url`. L'adresse publique est
-- fabriquée à la lecture. La politique de contenu du web n'autorise que nos
-- hôtes : un média rangé ailleurs ne s'afficherait pas, et sans erreur visible,
-- juste un cadre vide. Un chemin relatif rend la faute impossible.
--
-- Additif et rejouable sans effet.

CREATE TABLE IF NOT EXISTS "publicites" (
  "id"             BIGSERIAL     PRIMARY KEY,
  "nom"            VARCHAR(120)  NOT NULL,
  -- `image` | `video`
  "type"           VARCHAR(10)   NOT NULL,
  "media_url"      VARCHAR(1000) NOT NULL,
  "affiche_url"    VARCHAR(1000),
  "legende"        VARCHAR(300),
  "lien"           VARCHAR(1000),
  -- 0 = l'encart reste tant que la conversation est ouverte.
  "duree_secondes" INTEGER       NOT NULL DEFAULT 60,
  -- `par_session` | `chaque_ouverture`
  "frequence"      VARCHAR(20)   NOT NULL DEFAULT 'par_session',
  "criteres"       JSONB,
  "plateformes"    TEXT[]        NOT NULL DEFAULT '{}',
  "debut"          TIMESTAMPTZ,
  "fin"            TIMESTAMPTZ,
  "priorite"       INTEGER       NOT NULL DEFAULT 0,
  "active"         BOOLEAN       NOT NULL DEFAULT TRUE,
  "annonceur"      VARCHAR(160),
  "cree_par"       VARCHAR(64),
  "cree_le"        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  "maj_le"         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- La seule lecture chaude : « quelles publicités sont diffusables maintenant ».
CREATE INDEX IF NOT EXISTS "idx_publicites_actives"
  ON "publicites" ("active", "debut", "fin");

-- Ce que l'annonceur achète : qui l'a vue, combien de fois, qui a cliqué.
-- Tient aussi la règle `par_session`, par `vue_le`.
CREATE TABLE IF NOT EXISTS "publicites_vues" (
  "publicite_id" BIGINT      NOT NULL REFERENCES "publicites"("id") ON DELETE CASCADE,
  "alanyaID"     UUID        NOT NULL REFERENCES "users"("alanyaID") ON DELETE CASCADE,
  "vue_le"       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "nombre"       INTEGER     NOT NULL DEFAULT 1,
  "clics"        INTEGER     NOT NULL DEFAULT 0,
  PRIMARY KEY ("publicite_id", "alanyaID")
);
