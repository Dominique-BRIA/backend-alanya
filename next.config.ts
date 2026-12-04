import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * 🔴 LA RACINE DU PROJET, DITE EXPLICITEMENT.
   *
   * 🐛 CONSTATÉ EN PRODUCTION LE 26/09/2026. Next devine sa racine en cherchant
   * un fichier de verrouillage, et il en a trouvé DEUX : celui du projet, et un
   * `package-lock.json` égaré dans le dossier personnel du serveur. Il a choisi
   * le second.
   *
   * Conséquence : il parcourait tout `/home/ubuntu` pour tracer les
   * dépendances, au lieu du seul dossier du projet. La construction le disait —
   * « the whole project was traced unintentionally » — mais c'est le genre
   * d'avertissement qu'on lit comme du bruit. Du temps de construction perdu à
   * chaque déploiement, et des chemins de trace qui ne désignent plus rien de
   * ce qu'on croit.
   *
   * ⚠️ `process.cwd()` EST FIABLE ICI, et pas un pari : `npm run build` s'exécute
   * toujours dans le dossier du paquet, et `deployer.sh` fait `cd "$RACINE"`
   * avant tout le reste. Deviner à partir du disque était le problème ; on
   * arrête de deviner.
   */
  turbopack: { root: process.cwd() },

  /*
   * 🔴 LA TAILLE D'UN TÉLÉVERSEMENT, AU-DELÀ DE 10 Mo (07/10/2026).
   *
   * Depuis Next 15.5, toute requête qui traverse `src/middleware.ts` — c'est
   * le cas de TOUT `/api/`, téléversement compris — voit son corps copié
   * pour le middleware, et cette copie s'arrête à `proxyClientMaxBodySize`,
   * 10 Mo par défaut. Au-delà, Next prévient dans le journal et ne transmet
   * que les 10 premiers Mo : le fichier arrive tronqué. La limite métier est
   * `MEDIA_MAX_SIZE_MB` (250, demande du user) ; celle-ci doit la couvrir,
   * enveloppe multipart comprise.
   */
  experimental: {
    proxyClientMaxBodySize: "260mb",
  },

  compress: false,

  /*
   * 🔴 L'ADRESSE DE L'ESPACE DÉVELOPPEUR : alanyavox.com/developer (demande du
   * user, 07/11/2026 — le mot en anglais).
   *
   * La console vit dans le client web, servi sous `/webapp/`. Le domaine
   * transmet à ce serveur tout ce qui n'est pas `/webapp/` (c'est ce qui sert
   * déjà les liens `/u/…` et `/i/…`) : on renvoie donc `/developer` et ses
   * sous-pages vers la même page du client web.
   *
   * ⚠️ 307 et non 308 : une redirection permanente est gardée par les
   * navigateurs, et on ne pourrait plus déplacer la console sans eux.
   */
  async redirects() {
    return [
      /*
       * 🔴 LA RACINE MÈNE AU CLIENT WEB (demande du user, 04/12/2026).
       *
       * `source: "/"` ne vise QUE la racine exacte : `/api/…` (mobile et web),
       * `/ws`, `/u/`, `/i/`, `/g/`, `/.well-known/…` et `/gestion` ne sont pas
       * touchés. La page d'accueil (`src/app/page.tsx`) reste dans le code :
       * retirer cette entrée la remet en service.
       *
       * ⚠️ 307 et non 308, pour la même raison que `/developer` ci-dessous.
       */
      { source: "/", destination: "/webapp/", permanent: false },
      {
        source: "/developer/:chemin*",
        destination: "/webapp/developer/:chemin*",
        permanent: false,
      },
    ];
  },

  async headers() {
    return [
      {
        // Applique les headers CORS à toutes les routes /api/*
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,POST,PATCH,DELETE,OPTIONS" },
          // Doit rester IDENTIQUE à `CORS_HEADERS` de `src/middleware.ts` :
          // les deux déclarent la même chose à deux niveaux, et une divergence
          // ne se verrait qu'au préflight d'un navigateur. `X-Api-Key` y a été
          // ajouté le 18/08/2026 — sans lui, l'API v1 est inutilisable depuis
          // une page web alors qu'elle documente cet en-tête.
          { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization, X-Api-Key" },
        ],
      },
    ];
  },
};

export default nextConfig;
