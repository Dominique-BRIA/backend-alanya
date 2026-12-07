#!/usr/bin/env bash
#
# Déploiement du backend Alanya — API Next.js + serveur WebSocket.
#
# À exécuter SUR LE SERVEUR, depuis le dossier du dépôt :
#     ./deployer.sh
#
# Le script s'arrête à la première erreur. Rien n'est appliqué en base avant
# qu'une sauvegarde ait réussi.
#
set -euo pipefail

# ─────────────────────────────────────────────────────────────────────────────
# À VÉRIFIER UNE FOIS, puis plus jamais.
# ─────────────────────────────────────────────────────────────────────────────
BRANCHE="feature/vocal-attente-loop"
DEPOT_SSH="git@github.com:Dominique-BRIA/backend-alanya.git"

# Noms des deux processus chez ton gestionnaire (pm2 ou systemd).
PROC_API="alanya-api"
PROC_WS="alanya-ws"

# Où déposer les sauvegardes de base.
DOSSIER_SAUVEGARDES="$HOME/sauvegardes-alanya"

# Ports d'écoute, pour le contrôle de fin.
# 3010 : la première des six instances de l'API (3010 à 3015, 04/12/2026) ;
# le port 3000 n'écoute plus, et le contrôle de fin y voyait une panne.
PORT_API="${PORT:-3010}"
PORT_WS="${WS_PORT:-3001}"

# ─────────────────────────────────────────────────────────────────────────────

RACINE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$RACINE"

vert()  { printf '\033[0;32m%s\033[0m\n' "$*"; }
jaune() { printf '\033[0;33m%s\033[0m\n' "$*"; }
rouge() { printf '\033[0;31m%s\033[0m\n' "$*"; }
etape() { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }

echec() { rouge "✗ $*"; exit 1; }

# ── 1. Contrôles préalables ─────────────────────────────────────────────────
etape "1/10  Contrôles préalables"

[ -f package.json ] && [ -f ws-server.mjs ] \
  || echec "Ce dossier n'est pas le dépôt backend Alanya."

[ -f .env ] || echec "Aucun fichier .env dans $RACINE."

# Node ≥ 20.9 : Next.js 16 refuse de construire en dessous.
NODE_MAJEUR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINEUR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJEUR" -lt 20 ] || { [ "$NODE_MAJEUR" -eq 20 ] && [ "$NODE_MINEUR" -lt 9 ]; }; then
  echec "Node $(node -v) : il faut au moins 20.9 pour Next.js 16."
fi
vert "  Node $(node -v)"

# Un dépôt sali ferait échouer le pull au pire moment.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  rouge "  Modifications locales non validées :"
  git status --short --untracked-files=no
  echec "Valide ou remise ces changements avant de déployer."
fi

# ── 2. LE PIÈGE DU PONT INTERNE ─────────────────────────────────────────────
#
# L'API et le serveur WebSocket sont DEUX PROCESSUS qui se parlent par une
# socket de fichier. Sans elle, l'API écrit en base et personne n'est prévenu :
# une réunion terminée continue de filmer, un exclu continue de parler.
#
# Quand WS_INTERNAL_SOCKET n'est pas posée, chacun retombe sur
# « <son dossier courant>/.ws-interne.sock ». Les deux ne se trouvent donc QUE
# s'ils tournent avec le même dossier courant — ce que rien ne garantit chez un
# gestionnaire de processus. Une valeur explicite supprime la question.
etape "2/10  Pont interne API ↔ WebSocket"

if grep -qE '^\s*WS_INTERNAL_URL\s*=\s*\S' .env; then
  vert "  Mode réseau (WS_INTERNAL_URL posée)."
  grep -qE '^\s*WS_INTERNAL_SECRET\s*=\s*\S' .env \
    || echec "Mode réseau sans WS_INTERNAL_SECRET : le serveur WebSocket refusera de démarrer."
elif grep -qE '^\s*WS_INTERNAL_SOCKET\s*=\s*\S' .env; then
  CHEMIN_SOCKET="$(grep -E '^\s*WS_INTERNAL_SOCKET\s*=' .env | tail -1 | cut -d= -f2- | tr -d '"'"'"' ')"
  vert "  Socket de fichier : $CHEMIN_SOCKET"
else
  jaune "  ⚠ WS_INTERNAL_SOCKET n'est PAS posée."
  jaune "    Les deux processus retomberont sur « <dossier courant>/.ws-interne.sock »."
  jaune "    Ils ne se trouveront que s'ils partagent le même dossier courant."
  jaune "    Recommandé — ajoute cette ligne à .env, puis relance :"
  jaune "        WS_INTERNAL_SOCKET=$RACINE/.ws-interne.sock"
  read -r -p "  Continuer quand même ? [o/N] " REPONSE
  [ "${REPONSE:-n}" = "o" ] || echec "Déploiement interrompu."
fi

# ── 3. LE PIÈGE DE REDIS ────────────────────────────────────────────────────
#
# Même classe de panne que le pont ci-dessus : une variable absente, et du code
# parfaitement déployé ne fait RIEN, sans la moindre erreur.
#
# `REDIS_URL` absente, tout continue de fonctionner — c'est la règle du dépôt,
# et elle est tenue. Mais QUATRE choses cessent d'agir en silence :
#
#   • la déduplication des envois : un message rejoué après coupure repart en
#     double, et personne ne saura l'expliquer ;
#   • la limitation de débit devient LOCALE À CHAQUE PROCESSUS : « 5 tentatives
#     de connexion par minute » en autorise 5 × le nombre de processus ;
#   • le bus : celui qui patiente dans une file attend jusqu'à 4 s de plus ;
#   • les caches de lecture : tout redescend en base.
#
# Aucune de ces quatre ne produit d'erreur. D'où ce contrôle.
etape "3/10  Redis"

if grep -qE '^\s*REDIS_URL\s*=\s*\S' .env; then
  vert "  REDIS_URL posée."

  # ⚠️ ON INTERROGE REDIS AVEC L'URL DU `.env`, PAS AVEC UN `redis-cli` NU.
  #
  # 🐛 LE CONTRÔLE MENTAIT (18/09/2026). Redis demande un mot de passe ; un
  # `redis-cli ping` sans identifiants reçoit « NOAUTH » — une RÉPONSE d'erreur,
  # pas un échec de connexion — et redis-cli sort avec le code 0. Le script
  # annonçait donc « Redis répond (PING) », puis lisait une configuration vide et
  # concluait « maxmemory n'est pas borné » alors qu'il n'en savait rien.
  #
  # Deux mensonges dans le même bloc : un service déclaré joignable sans l'être,
  # et une alerte sur un plafond peut-être déjà posé. `-u` porte le mot de passe
  # de l'URL, comme l'application elle-même.
  #
  # 🐛 ET L'EXTRACTION ELLE-MEME ETAIT FAUSSE (18/09/2026). La premiere version
  # faisait `tr -d` sur les guillemets et les espaces : cela les supprime PARTOUT
  # DANS LA VALEUR, pas seulement autour. Un mot de passe contenant l'un de ces
  # caracteres partait ampute, et Redis repondait « WRONGPASS » — a juste titre.
  # Elle ne retirait pas non plus le retour chariot d'un `.env` en fins de ligne
  # Windows, qui se serait colle a la fin du mot de passe.
  #
  # On ne retire donc QUE le `\r` de fin, et QU'UNE paire de guillemets
  # englobants — jamais rien a l'interieur.
  URL_REDIS="$(sed -n 's/^[[:space:]]*REDIS_URL[[:space:]]*=[[:space:]]*//p' .env | tail -1 | tr -d '\r')"
  case "$URL_REDIS" in
    \"*\") URL_REDIS="${URL_REDIS#\"}"; URL_REDIS="${URL_REDIS%\"}" ;;
    \'*\') URL_REDIS="${URL_REDIS#\'}"; URL_REDIS="${URL_REDIS%\'}" ;;
  esac
  if command -v redis-cli >/dev/null 2>&1; then
    # `grep -q PONG` et non le code de sortie : c'est la RÉPONSE qui dit la
    # vérité, le code de sortie vaut 0 même quand Redis refuse l'accès.
    if redis-cli -u "$URL_REDIS" ping 2>/dev/null | grep -q PONG; then
      vert "  Redis répond (PING)."

      # ⚠️ SANS `maxmemory`, Redis prendra tout ce que la machine lui laisse, et
      # personne ne s'en apercevra avant que le noyau ne tue un processus.
      MAXMEM="$(redis-cli -u "$URL_REDIS" config get maxmemory 2>/dev/null | tail -1 || echo 0)"
      if [ "${MAXMEM:-0}" = "0" ]; then
        jaune "  ⚠ maxmemory n'est pas borné : Redis peut consommer toute la RAM."
        # ⚠️ `noeviction` ET NON `allkeys-lru`, et ce n'est pas un détail.
        # Redis ne porte pas que le cache de lecture : il porte aussi la
        # DÉDUPLICATION DES ENVOIS. Une clé de déduplication évincée, et un
        # message rejoué après coupure repart EN DOUBLE. Avec `noeviction`, le
        # cache plein fait simplement échouer l'écriture, et `cache-redis.mjs`
        # retombe sur PostgreSQL — ce cas-là est traité.
        jaune "    Recommandé :  redis-cli -u \"\$REDIS_URL\" config set maxmemory 2gb"
        jaune "                  redis-cli -u \"\$REDIS_URL\" config set maxmemory-policy noeviction"
        jaune "    Puis rendre-le durable dans /etc/redis/redis.conf."
      else
        vert "  maxmemory : $MAXMEM octets."
        POLITIQUE="$(redis-cli -u "$URL_REDIS" config get maxmemory-policy 2>/dev/null | tail -1)"
        if [ -n "$POLITIQUE" ] && [ "$POLITIQUE" != "noeviction" ]; then
          jaune "  ⚠ maxmemory-policy = $POLITIQUE (attendu : noeviction)."
          jaune "    Une clé de déduplication évincée fait repartir un message EN DOUBLE."
        fi
      fi
    else
      # ⚠️ AVANT D'ALERTER, ON DEMANDE A L'APPLICATION. C'est elle qui compte :
      # un `redis-cli` qui echoue alors que `/api/health` annonce un cache actif
      # designe un probleme de CETTE commande, pas du service. L'inverse serait
      # une fausse alerte a chaque deploiement — et une vraie panne noyee dedans.
      SANTE="$(curl -s --max-time 3 "http://127.0.0.1:${PORT_API}/api/health" 2>/dev/null || true)"
      if printf '%s' "$SANTE" | grep -q '"actif":true'; then
        vert "  Redis répond (l'application déclare son cache actif)."
        jaune "  ⚠ redis-cli n'a pas pu s'authentifier — mot de passe à caractères"
        jaune "    spéciaux, ou ACL. Le plafond mémoire n'a donc pas pu être vérifié."
      else
      rouge "  ⚠ REDIS_URL est posée mais Redis NE RÉPOND PAS."
      jaune "    Le déploiement peut continuer — tout retombera sur PostgreSQL —"
      jaune "    mais les quatre mécanismes ci-dessus seront inertes."
      read -r -p "  Continuer quand même ? [o/N] " REPONSE
      [ "${REPONSE:-n}" = "o" ] || echec "Déploiement interrompu."
      fi
    fi
  else
    jaune "  redis-cli absent : impossible de vérifier que le service répond."
  fi
else
  jaune "  ⚠ REDIS_URL n'est PAS posée dans .env."
  jaune "    Le déploiement va réussir, et ces quatre mécanismes ne feront RIEN :"
  jaune "      • déduplication des envois (doublons après coupure réseau)"
  jaune "      • limitation de débit partagée (limite × nombre de processus)"
  jaune "      • annonce d'agent libre (4 s d'attente en plus dans les files)"
  jaune "      • caches de lecture (tout redescend en base)"
  jaune "    Aucun ne produira d'erreur. Pour l'activer :"
  jaune "        REDIS_URL=redis://127.0.0.1:6379"
  read -r -p "  Continuer sans Redis ? [o/N] " REPONSE
  [ "${REPONSE:-n}" = "o" ] || echec "Déploiement interrompu."
fi

# ⚠️ LE BUS OUVRE DEUX CONNEXIONS DE PLUS PAR PROCESSUS, et c'est structurel :
# Redis interdit à un client abonné d'exécuter autre chose, le bus ne peut donc
# pas réutiliser la connexion du cache. Compter 3 connexions par processus.

# ── 4. Récupération du code ─────────────────────────────────────────────────
etape "4/10  Récupération de $BRANCHE"

AVANT="$(git rev-parse HEAD)"
git fetch "$DEPOT_SSH" "$BRANCHE" || echec "Impossible de joindre GitHub."
git checkout "$BRANCHE" 2>/dev/null || git checkout -b "$BRANCHE" FETCH_HEAD
git merge --ff-only FETCH_HEAD || echec "Fusion impossible : la branche locale a divergé."
APRES="$(git rev-parse HEAD)"

if [ "$AVANT" = "$APRES" ]; then
  jaune "  Déjà à jour ($(git log --oneline -1))"
else
  vert "  $(git rev-list --count "$AVANT..$APRES") nouveau(x) commit(s) :"
  git log --oneline "$AVANT..$APRES" | sed 's/^/    /'
fi

# ── 4. Sauvegarde de la base ────────────────────────────────────────────────
#
# AVANT toute migration, et le déploiement s'arrête si elle échoue. Une
# migration ne se défait pas : c'est la seule marche arrière qui existe.
etape "5/10  Sauvegarde de la base"

# ⚠️ LA BASE EN DIRECT, JAMAIS À TRAVERS PgBouncer (04/12/2026). Depuis que la
# base vit sur son propre serveur, l'application passe par PgBouncer en mode
# transaction : `pg_dump` et les migrations, qui posent des réglages de
# session, n'y ont pas leur place. DATABASE_URL_DIRECTE désigne PostgreSQL
# lui-même ; à défaut, DATABASE_URL (base locale d'avant).
# ⚠️ `|| true` : sans la variable, grep échoue, et `set -o pipefail` arrêterait
# tout le déploiement (vécu le 04/12/2026, à la sauvegarde).
URL_BASE="$( { grep -E '^\s*DATABASE_URL_DIRECTE\s*=' .env || true; } | tail -1 | cut -d= -f2- | tr -d '"'"'"' ')"
[ -n "$URL_BASE" ] || URL_BASE="$(grep -E '^\s*DATABASE_URL\s*=' .env | tail -1 | cut -d= -f2- | tr -d '"'"'"' ')"
[ -n "$URL_BASE" ] || echec "DATABASE_URL introuvable dans .env."

mkdir -p "$DOSSIER_SAUVEGARDES"
HORODATAGE="$(date +%Y%m%d-%H%M%S)"
FICHIER_SAUVEGARDE="$DOSSIER_SAUVEGARDES/alanya-$HORODATAGE.sql.gz"

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump "$URL_BASE" | gzip > "$FICHIER_SAUVEGARDE" \
    || echec "La sauvegarde a échoué — AUCUNE migration n'a été appliquée."
  vert "  $FICHIER_SAUVEGARDE ($(du -h "$FICHIER_SAUVEGARDE" | cut -f1))"

  # ⚠️ ET UNE COPIE HORS DE CETTE MACHINE. Une sauvegarde posée sur le disque
  # qu'elle protège n'est pas une sauvegarde, c'est une copie : le disque lâche,
  # et l'on perd la base ET ses sauvegardes le même jour.
  #
  # ⚠️ NE FAIT PAS ÉCHOUER LE DÉPLOIEMENT. Backblaze injoignable est une gêne,
  # pas une raison de laisser le service sur une version périmée — la copie
  # locale, elle, est déjà là. Le cron quotidien rattrapera.
  if grep -qE '^\s*B2_BUCKET\s*=\s*\S' .env; then
    if node --env-file=.env scripts/sauvegarde-b2.mjs --local "$FICHIER_SAUVEGARDE"; then
      vert "  Copie distante posée sur Backblaze."
    else
      jaune "  ⚠ Copie distante ÉCHOUÉE — seule la copie locale existe."
      jaune "    Le déploiement continue ; vérifie la sauvegarde distante ensuite."
    fi
  else
    jaune "  ⚠ Pas de copie distante : B2_BUCKET n'est pas configuré."
    jaune "    Cette sauvegarde vit sur la machine qu'elle protège."
  fi
else
  rouge "  pg_dump absent : impossible de sauvegarder."
  jaune "  Installe-le (« sudo apt install postgresql-client ») ou sauvegarde à la main."
  read -r -p "  Migrer SANS sauvegarde ? [o/N] " REPONSE
  [ "${REPONSE:-n}" = "o" ] || echec "Déploiement interrompu."
fi

# ── 5. Dépendances ──────────────────────────────────────────────────────────
etape "6/10  Dépendances"
# `npm install` et NON `npm ci --omit=dev` : `prisma` est une devDependency,
# et l'écarter rendrait `npx prisma generate` introuvable au pas suivant.
npm install || echec "npm install a échoué."
npx prisma generate || echec "prisma generate a échoué."
vert "  Client Prisma régénéré."

# ── 6. Migrations ───────────────────────────────────────────────────────────
#
# On MONTRE ce qui va s'appliquer avant de l'appliquer.
#
# ⚠️ CE PROJET N'UTILISE PAS `prisma migrate deploy`.
#
# Le schéma se pose par `prisma/manual/*.sql`, joués par ce script. Les dossiers
# de `prisma/migrations/` ne servent qu'à tenir l'historique Prisma : une
# migration qui n'a pas son jumeau dans `manual/` n'atteint JAMAIS la base.
# C'est exactement ce qui est arrivé au plafond de réunion, resté inappliqué
# plusieurs jours alors qu'on le croyait livré.
#
# Tous ces fichiers sont écrits en IF NOT EXISTS : les rejouer est sans effet.
etape "7/10  SQL manuel (le vrai mécanisme de migration)"

# 🐛 UN CONTRÔLE A ÉTÉ RETIRÉ ICI, LE 26/09/2026, PARCE QU'IL MENTAIT.
#
# Il listait les dossiers de `prisma/migrations/` sans « jumeau » dans
# `prisma/manual/`, et en signalait sept à chaque déploiement. Deux défauts :
#
#   • il cherchait le nom du dossier DANS LE CONTENU des fichiers manuels
#     (`grep -rqil`), pas dans leurs noms — `meeting_invitation_auto` était donc
#     signalé manquant alors que son jumeau s'appliquait trois lignes plus bas ;
#
#   • et surtout, il comparait deux choses qui n'ont aucune raison de se
#     correspondre. `prisma/migrations/` est de l'HISTOIRE MORTE. La structure
#     d'une base neuve vient de `schema.prisma` ; `prisma/manual/` ne porte que
#     ce que Prisma ne sait pas exprimer. Les six autres « manquantes » créaient
#     des objets tous présents dans `schema.prisma` — vérifié.
#
# 🔴 UN AVERTISSEMENT QUI CRIE AU LOUP À CHAQUE DÉPLOIEMENT EST PIRE QUE PAS
# D'AVERTISSEMENT : on apprend à ne plus le lire. Et pendant qu'on ne le lisait
# plus, DEUX VRAIS DÉFAUTS dormaient dans `prisma/manual/`, que ce contrôle
# n'aurait jamais pu voir — deux fichiers qui échouaient sur une base NEUVE, donc
# vingt fichiers jamais posés le jour d'une restauration.
#
# Le contrôle qui pose LA BONNE QUESTION est `scripts/verifier-base-neuve.sh` :
# il bâtit une base jetable depuis `schema.prisma`, y rejoue la série, puis la
# rejoue une seconde fois. Il n'a pas sa place ici — il crée et détruit une base
# — mais sur un poste de développement, avant de dépendre d'une restauration.

bash scripts/apply-manual-sql.sh || echec "apply-manual-sql.sh a échoué — la base est dans l'état d'avant."
vert "  SQL manuel appliqué."

# ── 7. Construction ─────────────────────────────────────────────────────────
#
# AVANT le redémarrage : une construction ratée laisse l'ancienne version en
# ligne, ce qui est très préférable à une coupure.
etape "8/10  Construction"
npm run build || echec "next build a échoué — l'ancienne version tourne toujours."
vert "  Construction terminée."

# ── 8. Redémarrage des DEUX processus ───────────────────────────────────────
etape "9/10  Redémarrage"

# ⚠️ DEUX FORMES D'INSTALLATION, ET CE SCRIPT SERT LES DEUX.
#
# Depuis le 04/12/2026, l'API tourne en PLUSIEURS instances derrière nginx,
# décrites par `~/ecosystem-api.cjs` et nommées `alanya-api-1`, `-2`, … Un
# `pm2 restart alanya-api` ne trouverait plus rien et ce script s'arrêterait
# juste après avoir construit la nouvelle version — le pire moment.
#
# `pm2 reload <fichier>` relance exactement les applications que ce fichier
# décrit, l'une après l'autre : les autres instances continuent de répondre
# pendant qu'une redémarre, donc nginx ne voit jamais l'API entièrement absente.
#
# La forme à UNE instance (`$PROC_API`) reste servie telle quelle : l'ancien
# serveur et un poste de développement n'ont pas ce fichier.
FICHIER_INSTANCES="$RACINE/deploiement/ecosystem-api.config.cjs"

if command -v pm2 >/dev/null 2>&1 && [ -f "$FICHIER_INSTANCES" ] \
   && pm2 describe alanya-api-1 >/dev/null 2>&1; then
  pm2 reload "$FICHIER_INSTANCES" --update-env \
    || echec "Rechargement des instances de l'API impossible."
  pm2 restart "$PROC_WS" --update-env || echec "Redémarrage de $PROC_WS impossible."
  pm2 save >/dev/null 2>&1 || true
  NB_INSTANCES="$(pm2 jlist 2>/dev/null | grep -o '"name":"alanya-api-[0-9]*"' | wc -l)"
  vert "  pm2 : $NB_INSTANCES instance(s) de l'API rechargées, $PROC_WS redémarré."
elif command -v pm2 >/dev/null 2>&1 && pm2 describe "$PROC_API" >/dev/null 2>&1; then
  # `--update-env` : sans lui, pm2 réutilise l'environnement du démarrage
  # d'origine, et une variable ajoutée à .env resterait ignorée.
  pm2 restart "$PROC_API" --update-env || echec "Redémarrage de $PROC_API impossible."
  pm2 restart "$PROC_WS"  --update-env || echec "Redémarrage de $PROC_WS impossible."
  pm2 save >/dev/null 2>&1 || true
  vert "  pm2 : $PROC_API et $PROC_WS redémarrés."
elif systemctl list-units --full --all 2>/dev/null | grep -q "$PROC_API"; then
  sudo systemctl restart "$PROC_API" || echec "Redémarrage de $PROC_API impossible."
  sudo systemctl restart "$PROC_WS"  || echec "Redémarrage de $PROC_WS impossible."
  vert "  systemd : $PROC_API et $PROC_WS redémarrés."
else
  rouge "  Ni pm2 ni systemd ne connaissent « $PROC_API » ni « alanya-api-1 »."
  jaune "  Corrige PROC_API / PROC_WS en tête de ce script, puis redémarre à la main :"
  jaune "      pm2 list        # ou : systemctl list-units | grep alanya"
  jaune "  Première mise en service : les processus n'existent pas encore, ce script"
  jaune "  ne fait que les REDÉMARRER. Démarre-les une fois à la main :"
  jaune "      pm2 start deploiement/ecosystem-api.config.cjs   # les instances de l'API"
  jaune "      pm2 start ws-server.mjs --name $PROC_WS --node-args=--env-file=.env"
  jaune "      pm2 save"
  exit 1
fi

# nginx ne sert que de façade : il n'a pas besoin de redémarrer pour que le
# code change. On le recharge seulement si sa configuration a bougé.
if command -v nginx >/dev/null 2>&1 && ! sudo nginx -t >/dev/null 2>&1; then
  rouge "  ⚠ La configuration nginx est invalide — NE PAS la recharger en l'état."
fi

# ── 9. Contrôle ─────────────────────────────────────────────────────────────
etape "10/10  Contrôle"

sleep 4
# `curl -w` écrit déjà 000 quand rien ne répond : ne pas en ajouter un second.
ETAT_API="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT_API/api/health" || true)"
case "$ETAT_API" in
  200|204) vert "  API : $ETAT_API" ;;
  404)     jaune "  API : 404 sur /api/health — elle répond, la route n'existe simplement pas." ;;
  000)     rouge "  API : aucune réponse sur le port $PORT_API." ;;
  *)       rouge "  API : $ETAT_API" ;;
esac

if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":$PORT_WS"; then
  vert "  WebSocket : à l'écoute sur $PORT_WS"
else
  rouge "  WebSocket : rien n'écoute sur $PORT_WS"
fi

echo
vert "══ Déployé : $(git log --oneline -1) ══"
echo
jaune "Si quelque chose cloche :"
echo "    pm2 logs $PROC_API --lines 60      # ou : journalctl -u $PROC_API -n 60"
echo "    pm2 logs $PROC_WS  --lines 60"
echo
jaune "Revenir en arrière (code seulement, PAS les migrations) :"
echo "    git reset --hard $AVANT && npm run build && pm2 restart $PROC_API $PROC_WS"
echo
jaune "Restaurer la base :"
echo "    gunzip -c $FICHIER_SAUVEGARDE | psql \"<DATABASE_URL_DIRECTE, ou DATABASE_URL>\""
