// Accès centralisé et typé aux variables d'environnement.
// On échoue tôt (au démarrage) si une variable critique manque.

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variable d'environnement manquante : ${name}`);
  }
  return value;
}

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

export const env = {
  nodeEnv: optional("NODE_ENV", "development"),
  isProd: process.env.NODE_ENV === "production",

  databaseUrl: () => required("DATABASE_URL"),

  /// Origine publique du serveur, utilisée pour bâtir les URL renvoyées aux
  /// clients. Elle vit ici et NON dans les données : le jour où le domaine
  /// change, ou où les fichiers passent derrière un serveur dédié, c'est cette
  /// seule valeur qui bouge — aucune ligne à migrer.
  /// Sans barre finale : les chemins qu'on lui accole commencent par « / ».
  publicBaseUrl: optional("PUBLIC_BASE_URL", "https://api.alanya.cloud").replace(/\/+$/, ""),

  /**
   * LE SECRET QUI LAISSE UNE AUTRE CONSOLE DÉPOSER LE MÉDIA D'UNE PUBLICITÉ
   * (19/12/2026). Lu par `POST /api/service/publicites/media`.
   *
   * 🔴 VIDE PAR DÉFAUT, ET LA ROUTE REFUSE TOUT TANT QU'IL L'EST. Un secret
   * absent ne doit JAMAIS valoir « pas de contrôle » : ce serait une porte
   * ouverte sur notre seau ouvert, le jour où quelqu'un déploie sans poser la
   * variable. Mieux vaut une fonctionnalité qui ne marche pas qu'un dépôt
   * anonyme.
   *
   * Pourquoi un secret plutôt que les identifiants R2 chez l'autre console :
   * la convention de nommage du seau n'existe qu'ici. Partagée, elle existerait
   * en deux endroits, et le jour où l'une change, les médias de l'autre
   * deviennent introuvables.
   */
  cleServicePublicites: optional("CLE_SERVICE_PUBLICITES"),

  /// La clé qui laisse la plateforme des organisations BLOQUER un de ses
  /// comptes (30/12/2026). À part de la précédente : ce n'est pas le même
  /// pouvoir. Absente, les routes `/api/service/comptes/*` refusent tout.
  cleServiceComptes: optional("CLE_SERVICE_COMPTES"),

  /// Origine publique de l'APPLICATION WEB — et non du serveur.
  ///
  /// 🔴 ELLES ONT DIVERGÉ LE 12/12/2026. Jusque-là un seul domaine servait les
  /// deux, et `publicBaseUrl` suffisait pour tout. Depuis, l'API répond sur
  /// `api.alanya.cloud` et le site sur `web.alanya.cloud` : une adresse bâtie
  /// avec l'origine du serveur pour désigner une page du SITE donne un 404.
  ///
  /// Le cas qui l'a révélé : `lienPageTelechargement()`. La page `/telecharger`
  /// appartient au client web, et son lien s'affiche dans la fenêtre de mise à
  /// jour obligatoire — il aurait mené nulle part, sans erreur visible ailleurs
  /// que chez l'utilisateur bloqué.
  ///
  /// Défaut : web.alanya.cloud, le domaine du site depuis décembre 2026 (et plus
  /// un repli sur `publicBaseUrl` : les deux ne coïncident plus nulle part).
  /// alanyavox.com peut être abandonné (23/12/2026) ; la production déclare de
  /// toute façon `WEB_BASE_URL` et `PUBLIC_BASE_URL`.
  webBaseUrl: optional("WEB_BASE_URL", "https://web.alanya.cloud").replace(/\/+$/, ""),

  jwt: {
    accessSecret: () => required("JWT_ACCESS_SECRET"),
    refreshSecret: () => required("JWT_REFRESH_SECRET"),
    accessTtl: optional("JWT_ACCESS_TTL", "15m"),
    refreshTtl: optional("JWT_REFRESH_TTL", "7d"),
  },

  otp: {
    ttlMinutes: Number(optional("OTP_TTL_MINUTES", "10")),
  },

  /// Courrier sortant. Qui envoie : `choisirFournisseur` (src/lib/courriel.mjs).
  mail: {
    // auto | postmark | bird | smtp. Absent = auto : chaque courriel part par
    // SON fournisseur (`VOIE_DU_MOTIF`, src/lib/courriel.mjs) dès que la clé de
    // celui-ci est posée, sinon par SMTP. `postmark` ou `bird` forcent tout vers
    // l'un d'eux (secours) ; `smtp` force l'ancien relais — le retour arrière.
    provider: () => optional("MAIL_PROVIDER", "auto"),
    host: optional("SMTP_HOST"),
    port: Number(optional("SMTP_PORT", "587")),
    user: optional("SMTP_USER"),
    pass: optional("SMTP_PASS"),
    // Expéditeur du relais SMTP. Gmail réécrit tout autre expéditeur que le
    // compte lui-même : il reste donc distinct de celui de Postmark, et revenir
    // en arrière ne demande de toucher qu'à MAIL_PROVIDER.
    from: optional("MAIL_FROM", "Alanya <no-reply@alanya.app>"),

    postmark: {
      // Jeton du SERVEUR Postmark (onglet API Tokens du serveur), pas celui du
      // compte. Il ne sait qu'envoyer — contrairement au mot de passe Gmail.
      serverToken: () => optional("POSTMARK_SERVER_TOKEN"),
      // Doit appartenir à un domaine VÉRIFIÉ dans Postmark (DKIM posé), sinon
      // chaque envoi est refusé (ErrorCode 400). `alanya.cloud` l'est ; choisi
      // par le user le 03/10/2026, comme l'expéditeur de Bird.
      from: () => optional("POSTMARK_FROM", "Alanya Work <info@alanya.cloud>"),
      // Flux transactionnel créé d'office avec chaque serveur Postmark.
      messageStream: () => optional("POSTMARK_MESSAGE_STREAM", "outbound"),
    },

    bird: {
      // Clé d'API de l'espace Bird (`bk_<région>_…`). Elle porte sa région :
      // l'hôte de l'API en est déduit (`hoteBird`, src/lib/courriel.mjs).
      apiKey: () => optional("BIRD_API_KEY"),
      // Facultatif : force l'hôte de l'API si Bird en change un jour.
      apiUrl: () => optional("BIRD_API_URL"),
      // Doit appartenir à un domaine VÉRIFIÉ chez Bird, sinon 422. Au
      // 03/10/2026, le seul vérifié est `alanya.cloud`.
      from: () => optional("BIRD_FROM", "Alanya Work <info@alanya.cloud>"),
    },
  },

  push: {
    enabled(): boolean {
      const flag = optional("PUSH_ENABLED", "false").toLowerCase();
      if (flag === "0" || flag === "false") return false;
      return Boolean(optional("FIREBASE_SERVICE_ACCOUNT_BASE64"));
    },
  },

  firebase: {
    serviceAccountBase64: () => optional("FIREBASE_SERVICE_ACCOUNT_BASE64"),
    projectId: () => optional("FIREBASE_PROJECT_ID"),
    mailCollection: () => optional("FIREBASE_MAIL_COLLECTION", "mail"),
    isConfigured(): boolean {
      return Boolean(optional("FIREBASE_SERVICE_ACCOUNT_BASE64"));
    },
  },

  /// L'assistant intégré. Voir `src/lib/assistant.ts`, seul fichier qui sait
  /// quel service répond réellement.
  ///
  /// ⚠️ DEUX NOMS ACCEPTÉS POUR CHAQUE VALEUR, et l'ancien vient en second.
  /// Les `.env` déjà en place — production comprise — portent les noms de
  /// l'époque où le fournisseur était nommé partout. Les renommer d'autorité
  /// aurait vidé la clé au premier déploiement, et l'assistant serait tombé en
  /// « indisponible » sans que rien ne l'explique. Le jour où les `.env` sont
  /// migrés, la seconde forme peut disparaître.
  assistant: {
    apiKey: optional("ASSISTANT_API_KEY") || optional("GEMINI_API_KEY"),
    // Modèle courant, surchargeable sans redéploiement.
    model:
      optional("ASSISTANT_MODEL") ||
      optional("GEMINI_MODEL") ||
      "gemini-2.5-flash",
    /// Notre moteur de recherche (SearXNG), pour la recherche web de
    /// l'assistant (14/11/2026). Installé sur le VPS par
    /// `scripts/installer-searxng.sh`, il n'écoute que sur la machine.
    /// `non` coupe la recherche : l'assistant répond alors sans outil.
    moteurRecherche: (() => {
      const v = optional("ASSISTANT_MOTEUR_RECHERCHE", "http://127.0.0.1:8888").trim();
      return v.toLowerCase() === "non" ? "" : v;
    })(),
  },

  media: {
    storageDir: optional("MEDIA_STORAGE_DIR", "./storage/media"),
    maxSizeMb: Number(optional("MEDIA_MAX_SIZE_MB", "500")),
    // Envois en morceaux (voir `src/lib/envoi-morceaux.mjs`) : où le fichier
    // se reconstitue avant d'être rangé, et la taille d'un morceau (Ko, 1024
    // par défaut, bornée entre 256 et 8192).
    envoisDir: optional("ENVOIS_MORCEAUX_DIR", "./storage/envois"),
    tailleMorceauKo: optional("ENVOI_TAILLE_MORCEAU_KO"),
    // Backend de stockage : "local" (défaut) ou "b2" (Backblaze B2 cloud).
    provider: optional("MEDIA_STORAGE_PROVIDER", "local").toLowerCase() as "local" | "b2",

    // Configuration Backblaze B2 (API compatible S3).
    b2: {
      endpoint: optional("B2_ENDPOINT", "s3.us-west-004.backblazeb2.com"),
      region: optional("B2_REGION", "us-west-004"),
      bucket: optional("B2_BUCKET", "alanya"),
      keyId: optional("B2_KEY_ID"),
      applicationKey: optional("B2_APPLICATION_KEY"),
      // Préfixe appliqué à toutes les clés d'objets dans le bucket (organisation).
      keyPrefix: optional("B2_KEY_PREFIX", "media/"),
      // Durée de validité des URLs présignées (en secondes) — 1h par défaut.
      presignExpiresInSec: Number(optional("B2_PRESIGN_EXPIRES_IN_SEC", "3600")),
      isConfigured(): boolean {
        return Boolean(
          optional("B2_BUCKET") && optional("B2_KEY_ID") && optional("B2_APPLICATION_KEY"),
        );
      },
    },

    /**
     * CLOUDFLARE R2 POUR LE SEAU PRIVÉ — décision du user, 10/10/2026.
     *
     * Un INTERRUPTEUR, pas un remplacement : `STOCKAGE_PRIVE=r2` fait passer le
     * seau privé (fichiers des discussions) chez Cloudflare R2 ; sans lui, ou si
     * une variable R2 manque, tout reste chez Backblaze comme avant. Retirer la
     * ligne suffit à revenir en arrière.
     *
     * ⚠️ NE CHANGE QUE LE SEAU PRIVÉ. Le seau ouvert a son propre interrupteur
     * (`STOCKAGE_PUBLIC=r2`, voir `lib/adresse-publique.mjs`). Les sauvegardes
     * de la base (`scripts/sauvegarde-b2.mjs`, `B2_*`) restent chez Backblaze —
     * garder les sauvegardes chez un autre fournisseur que les fichiers est
     * voulu : une panne ou un compte bloqué chez l'un n'emporte pas les deux.
     */
    r2: {
      demande: optional("STOCKAGE_PRIVE", "b2").trim().toLowerCase() === "r2",
      // `<compte>.r2.cloudflarestorage.com` — avec ou sans `https://`.
      endpoint: optional("R2_ENDPOINT").trim().replace(/^https?:\/\//, "").replace(/\/+$/, ""),
      region: optional("R2_REGION", "auto"),
      bucket: optional("R2_BUCKET"),
      keyId: optional("R2_KEY_ID"),
      secretKey: optional("R2_SECRET_ACCESS_KEY"),
      isConfigured(): boolean {
        return Boolean(
          optional("R2_ENDPOINT") &&
            optional("R2_BUCKET") &&
            optional("R2_KEY_ID") &&
            optional("R2_SECRET_ACCESS_KEY"),
        );
      },
    },

    /**
     * LE BUCKET PUBLIC — accueils de répondeur et sonneries.
     *
     * 🔴 CE QUI Y VA EST LU PAR N'IMPORTE QUI, SANS COMPTE. C'est tout
     * l'intérêt : plus d'URL signée, plus d'aller-retour par le serveur, et le
     * navigateur peut garder le fichier en cache. Un accueil doit démarrer à
     * l'instant où la sonnerie s'arrête — chaque étape supprimée compte.
     *
     * ⚠️ ET C'EST AUSSI TOUT LE DANGER. N'y placer QUE ce qui est de toute
     * façon entendu par tous les appelants : l'accueil qu'on enregistre, la
     * sonnerie qu'on choisit. JAMAIS un message laissé PAR quelqu'un — c'est un
     * enregistrement privé, il reste dans le bucket fermé.
     *
     * ⚠️ SA PROPRE CLÉ. Une clé Backblaze vise UN bucket, ou TOUS. Prendre
     * « tous » donnerait accès à des buckets qui ne sont pas les nôtres ; on
     * crée donc une seconde clé, limitée à celui-ci. Chez Cloudflare de même.
     *
     * Non configuré = tout retombe dans le bucket privé, et rien ne casse.
     *
     * 🔴 SES VARIABLES NE SONT PAS LUES ICI, mais dans `lib/adresse-publique.mjs`
     * (`cibleOuverte`) : `ws-server.mjs` doit prendre la même décision et ne
     * peut pas importer de TypeScript. Une seule lecture, pour qu'API et
     * WebSocket ne divergent jamais.
     *   Backblaze : B2_PUBLIC_BUCKET, B2_PUBLIC_KEY_ID, B2_PUBLIC_APPLICATION_KEY
     *   Cloudflare (`STOCKAGE_PUBLIC=r2`) : R2_PUBLIC_BUCKET, R2_PUBLIC_KEY_ID,
     *     R2_PUBLIC_SECRET_ACCESS_KEY, R2_PUBLIC_URL (+ R2_ENDPOINT du privé)
     *   Préfixe, commun aux deux : B2_PUBLIC_KEY_PREFIX (« public/ »)
     */
  },

  // Serveurs ICE : uniquement via Coturn avec identifiants HMAC éphémères
  // (route /api/calls/ice). C'est suffisant et plus sûr que des identifiants
  // statiques. Les anciennes variables TURN_URL/TURN_USERNAME/TURN_CREDENTIAL et
  // le helper env.webrtc.iceServers() (code mort) ont été retirés.
  coturn: {
    secret: () => optional("COTURN_SECRET", "alanya1960-Secure"),
    /**
     * Nos relais, désormais sous leurs noms dédiés (02/11/2026) : STUN et TURN
     * sur 3478, TURN chiffré (TLS) sur 443. Sondé le 03/11/2026 : les deux
     * accordent l'allocation avec le même secret, et présentent un certificat
     * valide sur 443 ; le 5349 ne répond plus.
     */
    domains: () => optional("COTURN_DOMAINS", "turn.kemita.eu,turn.alanya226.com").split(",").map(d => d.trim()).filter(Boolean),
    /** Les relais qui acceptent TURN sur TLS, et leur port. */
    tlsDomains: () => optional("COTURN_TLS_DOMAINS", "turn.kemita.eu,turn.alanya226.com").split(",").map(d => d.trim()).filter(Boolean),
    tlsPort: () => Number(optional("COTURN_TLS_PORT", "443")) || 443,
  },
  /**
   * Le TURN de Cloudflare, en premier choix (03/11/2026) — voir
   * `turn-cloudflare.ts`. Absent = non utilisé.
   */
  cloudflareTurn: {
    keyId: () => optional("CLOUDFLARE_TURN_ID").trim() || null,
    apiToken: () => optional("CLOUDFLARE_TURN_API_TOKEN").trim() || null,
  },
  /**
   * Le SFU de Cloudflare (Realtime SFU), pour les groupes et les réunions
   * (07/11/2026) — voir `sfu-cloudflare.ts`. Une application distincte de la
   * clé TURN. Absent = le SFU ne peut pas être choisi dans la console.
   */
  // Noms posés dans le .env de production : CLOUDFLARE_SFU_ID et
  // CLOUDFLARE_SFU_API_TOKEN (07/11/2026). Les anciens noms restent lus.
  cloudflareSfu: {
    appId: () =>
      optional("CLOUDFLARE_SFU_ID").trim() || optional("CLOUDFLARE_SFU_APP_ID").trim() || null,
    appToken: () =>
      optional("CLOUDFLARE_SFU_API_TOKEN").trim() || optional("CLOUDFLARE_SFU_APP_TOKEN").trim() || null,
  },
} as const;
