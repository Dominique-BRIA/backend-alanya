/**
 * LES INSTANCES DE L'API ALANYA (04/12/2026).
 *
 * Un processus Node n'utilise QU'UN SEUL FIL. Le serveur du backend en a douze
 * (Xeon E-2236, 6 cœurs / 12 fils) : une instance unique en laissait onze au
 * repos. Ce fichier en décrit plusieurs, chacune sur son propre port, et nginx
 * les répartit (`upstream alanya_api`, `least_conn`).
 *
 *     pm2 start  deploiement/ecosystem-api.config.cjs   # première mise en service
 *     pm2 reload deploiement/ecosystem-api.config.cjs   # ce que fait deployer.sh
 *     pm2 save                                          # pour survivre au redémarrage
 *
 * ⚠️ LE NOM DU FICHIER EST SIGNIFIANT : `.config.cjs`, et pas `.cjs` tout seul.
 * pm2 ne reconnaît un fichier de configuration qu'à son extension — `.json`,
 * `.yml`, `.config.js`, `.config.cjs`. Sous tout autre nom il le prend pour un
 * PROGRAMME À EXÉCUTER : il lance le fichier lui-même, en un unique processus
 * inutile, et aucune instance n'est créée (constaté le 04/12/2026).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 🔴 UN PORT PAR INSTANCE, ET NON LE MODE « GRAPPE » DE pm2.
 *
 * `pm2 start npm -i 6` aurait l'air plus simple, mais il duplique `npm` : les
 * six enfants tentent de se lier au MÊME port et récoltent des `EADDRINUSE`,
 * puis redémarrent en boucle. Un port par instance se diagnostique aussi
 * beaucoup mieux : on interroge une instance précise quand elle se comporte mal.
 *
 * 🔴 LE SERVEUR TEMPS RÉEL RESTE UNIQUE, et il n'est pas décrit ici.
 *
 * `ws-server.mjs` garde les connexions WebSocket ouvertes dans SA mémoire, et
 * le pont interne (`WS_INTERNAL_SOCKET`) ne parle qu'à un seul processus. En
 * lancer deux, et un message diffusé par l'un n'atteindrait pas les clients
 * branchés sur l'autre. Un seul fil lui suffit largement.
 *
 * 🔴 SEULE LA PREMIÈRE INSTANCE PORTE LES TÂCHES DE FOND.
 *
 * `src/instrumentation.ts` est exécuté une fois PAR PROCESSUS. Sans ce
 * partage, les diffusions du compte officiel seraient interrogées toutes les
 * 5 secondes au lieu de 30, les purges tourneraient six fois pour le même
 * travail, et le rattrapage de bienvenue — gardé par un simple booléen de
 * module, donc un par processus — pourrait servir deux fois le même compte.
 * D'où `TACHES_DE_FOND=0` sur toutes sauf la première.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ⚠️ AUCUN CHEMIN NI NUMÉRO DE VERSION ÉCRIT EN DUR. `process.execPath` est le
 * Node qui fait tourner pm2 ; `npm` se trouve à côté de lui. Une montée de
 * version de Node suit donc d'elle-même, au lieu de laisser un chemin mort
 * comme celui de la sauvegarde nocturne (`v24.23.0` figé dans la crontab).
 *
 * ⚠️ LA BASE N'EST PAS UN OBSTACLE, c'est vérifié : PgBouncer tourne en mode
 * `transaction` avec `default_pool_size = 40` et `max_prepared_statements =
 * 200` (ce dernier est ce qui rend Prisma compatible avec ce mode). Les ~78
 * connexions clientes de six instances sont multiplexées sur 40 connexions
 * serveur, loin des 200 de `max_connections`. Rien à ajouter à `DATABASE_URL`.
 */
const path = require("node:path");

/** Racine du dépôt : ce fichier vit dans `deploiement/`. */
const RACINE = path.resolve(__dirname, "..");

/**
 * Six, et non douze. Au-delà du nombre de cœurs PHYSIQUES (6), chaque instance
 * de plus n'apporte presque rien — les deux fils d'un même cœur se partagent
 * ses unités de calcul — et consomme de la mémoire et des connexions. Six
 * laisse de la marge au temps réel, à la console de gestion et à nginx.
 */
const NB_INSTANCES = 6;

/** 3010 et suivants : 3000 à 3002 restent pris par l'ancienne forme. */
const PORT_BASE = 3010;

const NODE = process.execPath;
const NPM = path.join(path.dirname(NODE), "npm");

module.exports = {
  apps: Array.from({ length: NB_INSTANCES }, (_, i) => ({
    name: `alanya-api-${i + 1}`,
    cwd: RACINE,
    script: NPM,
    args: "start",
    interpreter: NODE,
    exec_mode: "fork",
    instances: 1,
    autorestart: true,
    /** Une fuite de mémoire ne doit pas emporter la machine : pm2 relance. */
    max_memory_restart: "1500M",
    /**
     * 8 secondes pour finir les requêtes en cours avant d'être tué. Le défaut
     * (1,6 s) couperait des envois de médias au milieu pendant un rechargement.
     */
    kill_timeout: 8000,
    env: {
      PORT: String(PORT_BASE + i),
      NODE_ENV: "production",
      ...(i === 0 ? {} : { TACHES_DE_FOND: "0" }),
    },
  })),
};
