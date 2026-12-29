# État des trois serveurs — mis à jour le 29/12/2026

> **À lire avant de toucher à un serveur.** Ce fichier existe pour la même raison que
> `2026-10-16-remarques-prof.md` : le travail se fait depuis plusieurs machines et plusieurs
> comptes Claude, la discussion se perd, le fichier reste. **Celui qui avance met cette page à
> jour dans le même lot que son travail.**

## Les trois machines

| Rôle | Accès | Ce qui y vit |
|---|---|---|
| **Backend** | `ssh ubuntu@54.38.47.211` — `NodeJsServer` | API (**6 instances**), temps réel, console, **l'application web**, nginx, SearXNG, **Redis** (depuis le 08/12) |
| **Base** | `ssh ubuntu@ns3017353.ip-149-202-81.eu` **depuis le poste de Dominique** (le backend n'a pas de clé vers elle) — `ServerDB` | PostgreSQL 18, PgBouncer (Redis y est **arrêté** depuis le 08/12) |
| **Ancien VPS** | `ssh ubuntu@141.95.170.46` | Relais vers le backend, **et sa propre copie du site** pour `web.alanya.cloud` (depuis le 12/12, voir plus bas) |

Le backend est du matériel physique (`systemd-detect-virt` → `none`) : Xeon E-2236, 6 cœurs /
12 fils, 31 Gio, 2 × 3,6 To en RAID 1 sain.

⚠️ **L'ancien VPS ne sert plus que de portier.** Sa seule configuration active
(`sites-enabled/alanya-vers-nouveau`) relaie `location /` vers `https://54.38.47.211`, sans
aucune exception. Son API est arrêtée depuis le 04/12 à 19 h 10, et sa base locale est figée
sur le port 5434. Tant que le DNS n'est pas basculé, c'est lui qui répond au nom de domaine.

---

## Les adresses, et ce qui répond à chacune

| Adresse | Qui répond |
|---|---|
| `alanyavox.com/` | **l'application web** (depuis le 05/12 ; c'était le backend) |
| `alanyavox.com/webapp/…` | redirection 301 vers `/…`, **fin du chemin conservée** |
| `alanyavox.com/api/…` | le backend — **n'a jamais bougé** |
| `alanyavox.com/ws` | le temps réel — **n'a jamais bougé** |
| `alanyavox.com/gestion` | la console — **n'a jamais bougé** |
| `/g/`, `/i/`, `/u/`, `/_next/`, `/badges/`, `/ivr/`, les logos, `/.well-known/` | le backend |

🔴 **Le backend ne déménagera pas.** Les APK déjà installés appellent `/api/` ; déplacer ce
chemin les casserait tous d'un coup, sans recours à distance.

---

## Fait le 04/12 au soir

- **Migration et bascule, par Dominique** (18 h 58 – 19 h 11) : tunnel privé, PgBouncer, base
  copiée et vérifiée table par table, certificats repris, ancien serveur en relais. Scripts
  dans `~/serveurs-alanya` sur le backend. ⚠️ **Ces scripts ne sont dans aucun dépôt.**
- **Mot de passe Redis changé** sur les deux machines (voir le piège n° 1).
- **Six instances de l'API** derrière nginx (`25b2353`, `3bd35eb`) : ports 3010–3015,
  `deploiement/ecosystem-api.config.cjs`, bloc `upstream alanya_api` dans
  `/etc/nginx/conf.d/alanya-upstream.conf`, `pm2 save` posé. Le port 3000 n'écoute plus.
- **Tâches de fond cantonnées à `alanya-api-1`** (`TACHES_DE_FOND=0` sur les autres).

## Fait le 05/12

- ✅ **La clé de déploiement est posée** par Dominique. `./deployer.sh` fonctionne par un
  simple `ssh`, pour tout le monde. Les trois dépôts ont chacun la leur, et chaque dépôt sait
  laquelle employer par sa configuration Git locale (`core.sshCommand`) — donc aucun alias SSH
  dans les scripts, et `deployer.sh` est inchangé de ce côté.
- ✅ **L'application web est passée à la racine** (dépôt web `a96b976` pour la partie
  versionnée). `VITE_APP_BASE_PATH=/`, reconstruite sur le backend, nginx réécrit, redirection
  depuis `/webapp/`. Vérifié depuis l'Internet public de bout en bout.
- ✅ **Garde posée dans `~/serveurs-alanya/commun.sh`** : `ecrire_nginx()` ne réécrit plus le
  fichier du site s'il porte la marque « application web A LA RACINE ». Sans elle, une seule
  exécution du script effaçait tous les chemins nommés ci-dessous — **sans erreur**.
  ⚠️ **Le gabarit lui-même garde l'ancienne forme.** À Dominique de le mettre à jour quand il
  voudra ; le fichier vivant `/etc/nginx/sites-available/alanya` est la référence.

## Fait le 07/12

- ✅ **Partition EFI recopiée** sur le second disque, sur les deux machines :
  `/usr/local/sbin/alanya-synchro-efi`, relancé après chaque installation de paquets par
  `/etc/apt/apt.conf.d/99-alanya-synchro-efi`.
- ✅ **Alertes de disque par courriel** (msmtp, `/etc/msmtprc`, `/etc/aliases`) sur les deux
  machines ; essai `mdadm --test` reçu.
- ✅ **La copie de la nuit en clair (`sauvegarde-b2`, 3 h 30) est arrêtée** dans la crontab du
  backend (ancienne crontab : `~/crontab.avant-arret-sauvegarde-b2`). pgBackRest la remplace.
- `maxmemory` de Redis était déjà à 2 Go.

## Fait le 08/12 — Redis revient sur le backend

- **Pourquoi** : Redis ne garde presque rien (aucune clé durable, moins de 2 Mo) ; il sert
  surtout de **bus** entre les 6 API et le temps réel. Par le tunnel, chaque message coûtait
  2,4 ms aller ; en local, quelques centièmes.
- **Backend** : paquet `redis-server` 7.0.15, réglages repris du serveur de base dans
  `/etc/redis/alanya.conf` (même piège n° 1, même mot de passe, 2 Go, AOF chaque seconde), mais
  **écoute sur `127.0.0.1` et `::1` seulement**. `REDIS_URL` vise `127.0.0.1:6379` ; ancien
  `.env` gardé en `.env.avant-redis-local-20261208-084332`.
- **Serveur de base** : `redis-server` **arrêté et désactivé** (`systemctl disable --now`) ;
  le paquet et `/etc/redis/alanya.conf` y restent.
- ⚠️ **Les connexions à Redis s'ouvrent à la première utilisation**, pas au démarrage : juste
  après une relance, aucune connexion n'est un état normal. Le temps réel ne se connecte que
  lorsqu'un client patiente dans une file.
- **Retour en arrière** : `sudo systemctl enable --now redis-server` sur le serveur de base,
  remettre la copie du `.env`, puis `pm2 reload deploiement/ecosystem-api.config.cjs
  --update-env` et `pm2 restart alanya-ws --update-env`.

## Fait le 10/12 — versions des applications

- Chaque application envoie `X-Alanya-Version: <plateforme>/<build>[/<version>]` et
  se connecte au temps réel avec `plateforme`, `build`, `version`, `appareil`. Le
  serveur garde la dernière version de chaque appareil : table `appareils_versions`
  (migration `prisma/manual/2026-12_versions_clients.sql`, avec `fenetres_app` et
  `fenetres_app_vues`). Code : `src/lib/version-client.ts`, `src/lib/fenetres-app.ts`.
- Réglages de la console dans `gestion_reglage` : `application.reglages` (versions
  minimales, refus des applications sans version, lien Play Store) et
  `application.apk` (l'APK déposé).
- ⚠️ **L'APK déposé depuis la console vit sur le disque du backend**, dans
  `~/backend-alanya/storage/application/alanya-<build>.apk` (un seul fichier, le
  précédent est effacé au dépôt suivant). Il est servi par
  `/api/app/telechargement/apk`, pour la page publique `alanyavox.com/telecharger`.
- Le refus des applications sans version (réglage console, éteint par défaut)
  répond **426 `MISE_A_JOUR_OBLIGATOIRE`** : même place que la maintenance
  (connexion, rafraîchissement, routes authentifiées, `/api/me`). La console, la
  clé d'API et les pages publiques ne sont jamais refusées.

- **Aperçu des liens** (`/api/link-preview`) : il ne lit plus que des pages
  publiques (mêmes gardes que la recherche web de l'Assistant, `lireHtml()` de
  `src/lib/web/lecture-page.ts`). Une adresse interne répond 400 `ADRESSE_REFUSEE`.
- **Groupes chiffrés** : à la connexion au temps réel, `ws-server.mjs` signale à un
  compte (20 s après, une fois par 10 min, 50 groupes au plus) les groupes où il
  peut compléter des clés manquantes (`e2ee_manquants`).
- **APK publiés depuis la CI** : téléchargés sur le backend dans
  `~/apk-ci/build-<numéro>/`, puis publiés vers `storage/application/`.

## Fait le 10/12 (suite) — groupes chiffrés v2 et logos du site

- **Groupes chiffrés** (étapes 2 à 5) : `GET /api/conversations/:id/e2ee` rend
  `format2` (tous les membres lisent le format 2) ; le serveur accepte les corps
  `0x02`. N'importe quel membre déclenche le chiffrement d'un groupe ;
  `GET /api/e2ee/groupes-a-chiffrer` sert aux applications à chiffrer les groupes
  prêts dès leur démarrage. Historique caché : le nouveau venu reçoit la version de
  clé en vigueur à son arrivée.
- **Personne retirée d'un groupe** : `GET …/messages` répond 403 `PLUS_MEMBRE`
  (avec qui l'a retirée), et le temps réel la prévient par `groupe_retire`. Le pont
  de `ws-server.mjs` accepte la famille de signaux `groupe_*` : **le temps réel doit
  être redémarré** avec ce lot.
- **Logos de fête du site** (pas du téléphone) : table `logos_site` (migration
  `prisma/manual/2026-12_logos_site.sql`), page « Logos du site » de la console.
  ⚠️ **Les images vivent sur le disque du backend**, dans
  `~/backend-alanya/storage/logos/<empreinte>.webp` (256 px, quelques Ko, réduites
  par la console avant l'envoi). Servies par `/api/app/logo/<fichier>` (cache d'un
  an) ; le logo du moment par `/api/app/logo` (une minute au plus). Rien à ajouter
  dans nginx : tout passe par `/api/`.

## Fait le 11/12

- **Sessions coupées tout de suite** : le jeton d'accès porte `sid` (sa ligne
  `refresh_tokens`) ; l'API (`withAuth`, `requireUserOuvert`) et le temps réel
  (connexion, puis balayage toutes les 20 s, fermeture 4001) refusent une
  session révoquée (`src/lib/session-ouverte.mjs`, mémoire de 5 s). Restent sur
  l'ancien délai de 15 min : lecture d'un média, son du répondeur, export.
- **Console** : nombre de sessions web par compte (`PUT /api/admin/users/:id/sessions`,
  permission `users.sessions`, super-admin).
- **APK** : reprise après coupure (`Range`, 206, `ETag`) ; un APK par processeur
  depuis la CI (64 bits principal `alanya-<n>.apk`, 32 bits `alanya-<n>-32bits.apk`,
  champ `ancien` de `application.apk`, `?type=ancien`). ⚠️ Ne jamais revenir à
  l'APK universel (Android numérote les APK séparés 2000 + n et 1000 + n).
- **Groupes, façon A** : nouvelle clé à chaque arrivée quand l'historique est
  caché (motif `ARRIVEE`, `rotationArrivee`, `versionMinCle`).
- **Médias** : transfert d'un média chiffré par référence (`POST /api/media/:id/reprise`) ;
  un fichier partagé n'est plus effacé tant qu'une ligne le désigne
  (`DELETE /api/media/:id`, suppression d'un groupe depuis la console).

- **Serveur de la base : HTTPS pour `partners.alanya.cloud`** (la plateforme
  partenaires, que le collègue viendra héberger). nginx + certbot ; certificat
  Let's Encrypt jusqu'au 11/03/2027, renouvellement automatique vérifié
  (`certbot renew --dry-run`) ; HTTP redirigé vers HTTPS ; page d'attente neutre
  dans `/var/www/partners`, bloc `/etc/nginx/sites-available/partners-alanya-cloud`.
  Pare-feu : 80 et 443 ouverts ; la base et PgBouncer n'écoutent toujours que
  sur le tunnel et en local.
- **Agent OVH « OneApp Executor » arrêté** sur le serveur de la base (accord du
  user) : il occupait le port 80. Dossier déplacé en `~/oneapp.arrete-20261211` ;
  son lanceur cloud-init (`/var/lib/cloud/scripts/per-instance/10-oneapp-launch`)
  ne s'exécute qu'à la première installation.
- **APK 807 publié** en deux morceaux (64 bits 97 Mo, 32 bits 83 Mo).
- **Groupes : nouvelle clé à chaque départ** (serveur `27e0b6f`, déployé le 11/12 à 08 h 02) :
  un départ ou une exclusion rend la rotation nécessaire (`rotationRequise` avec les départs) ;
  tant qu'elle n'est pas faite, un envoi avec la clé en cours est refusé (`VERSION_PERIMEE`) si
  un membre a une application capable (téléphone n° 807 et plus, site du 11/12). Sauvegarde
  d'avant : `~/sauvegardes-alanya/alanya-20261211-080223.sql.gz`.
- **Site `6625330` déployé** : comptes multiples dans le navigateur (se déconnecter garde le
  compte, données rangées dans la base IndexedDB `alanya-comptes-ranges` du navigateur ;
  « Dissocier » le retire). Aucun changement serveur pour ce lot.
- **APK 808 publiée** (comptes multiples ; 64 bits 97 Mo, 32 bits 84 Mo), 807 retirée.
- **Fenêtres à deux boutons** (serveur `7a915b4`, migration `2026-12_fenetres_deux_boutons.sql`
  appliquée par le déploiement : colonnes `bouton2_*`) ; le démarrage sert `boutons` et garde
  `bouton`. Site `66825d0` et console `9cd9a9c` déployés : aperçu sur téléphone des fenêtres et
  de la mise à jour obligatoire, icône d'onglet Alanya pour la console. Le téléphone affichera
  le second bouton à partir de l'APK 809.
- **APK 809 publiée** (fenêtres à deux boutons sur le téléphone), 808 retirée.
- **Serveur `fe1678e` déployé** : média, son du répondeur et export (`?token=`) refusés dès
  que la session est fermée (`requireUserOuvertOuJeton`) — plus de délai de 15 min. Garde
  des membres : 3 exceptions justifiées. **Site `3f096d8`** : barre latérale repliée avec
  « Changer de compte » et « Se déconnecter », « Plus tard » d'une demande de clé tenu 24 h.
- **Demandes de clé qui revenaient chaque jour** (`e2ee_demandes_cle` : un téléphone servi deux
  fois, jamais livré) : la clé temporaire est rangée dans le coffre du téléphone depuis l APK 810.
- **APK 810 publiée** le 11/12 (clé temporaire dans le coffre), 809 retirée.
- **Versions dans la console** (serveur `acdb02f`, console `5ce22b4`, déployés le 11/12) : listes
  déroulantes des versions connues, format vérifié (Android/iPhone 1..999999, site 8 chiffres),
  statistiques par plateforme, comptes par version (`GET /api/admin/application/versions`),
  versions dans la fiche utilisateur ; lien de la fiche App Store (`lienAppStore`). Aucune
  migration. Branche iPhone `feat/ios` alignée (mobile `19b1b85`, serveur `c1e73a4`), non déployée.
- **Inscriptions inachevées** (serveur `8202b08`, console `2dcb7a5`, déployés le 11/12) : compte
  créé à l'étape du numéro, jamais terminé (ni nom ni mot de passe). Masquées dans la console et
  le tableau de bord, filtre dédié, et nouvelle purge « Inscriptions inachevées » (activée, 7 jours,
  conversation de bienvenue effacée avec le compte). Au déploiement : 29 en base, 28 au-delà de
  7 jours — effacées au premier passage horaire des purges, ou par « Purger maintenant ».

## Reste à faire

1. **Le DNS** vers `54.38.47.211`, puis `certbot renew --dry-run`. Tout fonctionne déjà par le
   relais ; la bascule supprime un détour réseau à chaque requête et rend l'ancien VPS inutile.
   Aucune reconstruction du web n'est nécessaire : il appelle le nom de domaine, pas une IP.
2. ✅ **Ménage sur le backend (10/12)** : le paquet Node 22 n'était déjà plus installé ; son
   dépôt (`nodesource.sources`) est retiré, gardé en `~/nodesource.sources.retire-20261210`.
   Node = nvm v24.23.0, `/usr/local/bin/node` en est un lien. La crontab est vide depuis
   l'arrêt de la tâche de 3 h 30 (07/12) ; l'ancienne passait déjà par ce lien. ⚠️ Lancer
   `deployer.sh` par ssh demande de charger nvm d'abord (`. ~/.nvm/nvm.sh`), sinon pm2
   est introuvable et le script s'arrête au redémarrage, après avoir construit.
3. Prévenir les testeurs qui ont **ajouté l'application à leur écran d'accueil** : retirer et
   remettre le raccourci (la portée du service d'arrière-plan a changé).

---

## Les pièges vérifiés, qui coûtent une soirée chacun

1. 🔴 **Le mot de passe Redis ne se change PAS avec `requirepass`.** Dernière ligne de
   `/etc/redis/redis.conf` : `include /etc/redis/alanya.conf`, chargé **après tout le reste**,
   qui contient `user default off` et `user alanya on >MOTDEPASSE …`. C'est un **utilisateur
   ACL** ; `requirepass` ne gouverne que `default`, qui est coupé. Le modifier ne produit
   **aucun effet et aucune erreur**. Il faut éditer la ligne `user alanya` dans `alanya.conf`
   puis redémarrer — `ACL SAVE` échouerait, `aclfile` n'est pas utilisé.
2. **`ws-server.mjs` lit `PORT` AVANT `WS_PORT`.** Un `PORT=` dans `.env` ferait démarrer le
   temps réel sur le port de l'API.
3. **Le fichier pm2 doit s'appeler `.config.cjs`**, pas `.cjs`. Sous un autre nom, pm2 le prend
   pour un programme à exécuter : il lance le fichier, aucune instance n'est créée, et il ne
   dit rien.
4. **`deployer.sh` ne fait que REDÉMARRER.** Première mise en service :
   `pm2 start deploiement/ecosystem-api.config.cjs`, `pm2 start ws-server.mjs --name alanya-ws
   --node-args=--env-file=.env`, puis `pm2 save`.
5. 🔴 **LE REPLI DE L'APPLICATION AVALE TOUT CE QU'ON N'A PAS NOMMÉ.** Depuis que
   `location /` sert l'application web, un chemin absent de la configuration nginx reçoit
   `index.html` **avec un statut 200**. Pas de 404, pas d'erreur : juste la mauvaise réponse.
   L'en-tête de `src/services/pdf-worker.ts` (dépôt web) l'avait écrit des années plus tôt :
   *« un repli SPA qui renvoie autre chose fait tout échouer même avec un statut 200 »*.
   **Le contrôle doit porter sur le TYPE de la réponse, pas sur son code.**
6. 🔴 **ET LA LISTE DES ROUTES NE SUFFIT PAS : IL Y A AUSSI DES FICHIERS.** `next build`
   imprime 292 routes, dont 5 hors `/api` (`/`, `/g/[code]`, `/i/[jeton]`, `/u/[numero]`,
   `/apple-icon.png`). Mais `backend-alanya/public/` contient **neuf fichiers servis à la
   racine du domaine**, qu'aucune liste de routes ne montre :

   | Fichier | Ce qui casse sans lui |
   |---|---|
   | `/logo-alanya-officiel.png`, `/logo-alanya.png` | la photo du compte officiel |
   | `/badges/officiel.png`, `/verifie.png`, `/enseigne.png` | les badges à côté des noms |
   | `/ivr/*.mp3` (3) | les accueils et musiques d'attente des centres d'appels |
   | `/.well-known/assetlinks.json` | **la vérification des liens Android** |

   Le dernier est le plus coûteux : Android télécharge ce fichier pour autoriser l'application
   à ouvrir les liens `/u/`, `/i/` et `/g/`. S'il reçoit la page de l'application web à la
   place, la vérification échoue et **tous les liens partagés cessent d'ouvrir l'application
   mobile** — ils ouvrent le navigateur. Sans erreur, sans message.

   ⚠️ **Ajouter un fichier dans `backend-alanya/public/` oblige à ajouter un bloc dans nginx.**
7. **Le sous-domaine `api.alanyavox.com` est une fausse bonne idée.** Il changerait l'origine,
   donc la politique de contenu (fabriquée à la construction par `greffonCsp` depuis
   `VITE_API_BASE_URL`) et le CORS. C'est le chemin qui casse les aperçus. Le déménagement à la
   racine, lui, a gardé la même origine : il n'y a rien eu à refaire de ce côté.

## Les contrôles qui disent tout

Santé du backend (base, cache, les trois seaux de stockage) :

```sh
curl -s http://127.0.0.1:3010/api/health
```

Les neuf fichiers servis à la racine — **aucun ne doit répondre `text/html`** :

```sh
for f in /logo-alanya-officiel.png /logo-alanya.png /badges/officiel.png /badges/verifie.png \
         /badges/enseigne.png /ivr/accueil.mp3 /ivr/attente-lift-me-up.mp3 \
         /ivr/attente-together-again-jazz.mp3 /.well-known/assetlinks.json; do
  printf "%-44s " "$f"
  curl -sk -o /dev/null -w "%{http_code} %{content_type}\n" -H "Host: alanyavox.com" "https://127.0.0.1$f"
done
```

Les pages du backend doivent citer `_next` — un `x0` veut dire que l'application les a avalées :

```sh
for p in /u/00000000 /i/essai /g/essai; do
  printf "%-16s _next x%s\n" "$p" "$(curl -sk -H 'Host: alanyavox.com' "https://127.0.0.1$p" | grep -c '_next')"
done
```

## Le 12/12 — appels enregistrés annoncés, comptes de test

- **Un appel ne s'enregistre plus sans être annoncé** aux deux personnes (message
  vocal et mention à l'écran). `/accept` répond toujours `enregistrer: false` — les
  applications d'avant cessent donc d'enregistrer dès la mise en service — et
  `enregistrementAAnnoncer` pour les nouvelles. Trame `call_recording`
  (`annonce`, `recu`, `fin`) dans `ws-server.mjs` : **le temps réel doit être
  redémarré** avec ce lot.
- La preuve est sur l'appel : `calls.enregistrement_annonce_le` (migration
  `prisma/manual/2026-12_annonce_enregistrement.sql`). Sans elle,
  `POST /api/call-recordings` répond 403 `ANNONCE_ABSENTE` ; les enregistrements
  d'avant encore en attente sur un téléphone sont donc refusés et effacés.
- **Comptes de test** (console, page Application) : numéros Alanya rangés dans
  `application.reglages.comptesTest`, ouverts sur plusieurs téléphones à la fois.
  Dix au plus ; vider le champ rétablit la règle pour les connexions suivantes.

## Le 14/12 — réserver une conversation : entreprises seulement

- La « prise de main » (`conversation_lock`) n'est plus permise qu'aux comptes rattachés à
  une entreprise (`users.idcompany`). Rendre la main reste permis à tous. Migration
  `prisma/manual/2026-12_reservations_entreprises.sql` : lève les réservations des comptes
  sans entreprise (20 sur 23 en production le 13/12).
- L'envoi HTTP (`POST …/messages`, `…/forward`) refuse désormais d'écrire dans une
  conversation réservée par un autre appareil (423 `CONVERSATION_RESERVEE`) : le téléphone
  passe par là, et le contrôle n'existait que dans le temps réel. L'appareil est lu par la
  session (`sid`), jamais par ce que dit le client. **Le temps réel doit être redémarré.**
- `GET /api/conversations/:id/verrou` (pour le téléphone) et `reservable` dans la liste.

## Le 19/12 — API développeur à la forme de Meta, testeur dans la console

- ⚠️ **Le site a DEUX copies à déployer.** `alanyavox.com` est servi par le backend
  (54.38.47.211, `~/alanyavox/app`). `web.alanya.cloud`, l'adresse de l'équipe depuis le
  12/12, est servi par l'**ancien VPS** (141.95.170.46) depuis **sa propre copie**
  `~/alanyavox/app` (clone de STAGE-WEB, branche main, nginx `web-alanya-cloud`, posé par le
  collègue). Déployer le site = `git pull --ff-only && npm run build` **sur les deux**. Le nom
  du fichier JS diffère d'une copie à l'autre : c'est normal, le numéro de build est la minute.
- **API v1 à la forme de l'API WhatsApp Cloud de Meta** (50ef9be) : champs en anglais
  (`to`, `type`, `text.body`, `interactive`, `messaging_product: "alanya"`…), erreurs en
  anglais, webhook dans l'enveloppe de Meta. Aucune migration.
- **Testeur dans la console développeur** (8d4b598, site 5a103cf) : nouvelle route
  `POST /api/developer/essai` (session de la console, pas de clé ; le propriétaire de
  l'enseigne seulement ; 60 essais par minute ; inscrits au journal avec le préfixe
  `console`). Les traitements des routes v1 sont passés dans `src/lib/developer/v1/`, les
  `route.ts` ne font plus que les appeler. Aucune migration, temps réel non concerné.
- L'espace développeur du site prend le thème Blanc (clair) ou Noir (sombre), avec leur
  motif.
- Contrôles après mise en service : `POST /api/developer/essai` sans connexion → 401 JSON ;
  `POST /api/v1/messages` sans clé → `API_KEY_MISSING` en anglais ; santé OK ; fichiers de la
  racine en image/audio/JSON ; 6 instances + temps réel + console en ligne.

## Le 23/12 — alanyavox.com peut être abandonné : web.alanya.cloud et api.alanya.cloud

Décision du user : **alanyavox.com peut disparaître à tout moment**. Le site est
`web.alanya.cloud`, le serveur `api.alanya.cloud` (déjà les valeurs de `WEB_BASE_URL` et
`PUBLIC_BASE_URL` en production).

- **nginx de l'ancien VPS (`web-alanya-cloud`) relaie maintenant au serveur** ce que le site
  n'a pas : `/u/`, `/i/`, `/_next/`, `/.well-known/assetlinks.json`, `/logo-alanya.png`,
  `/logo-alanya-officiel.png`, `/apple-icon.png`. Le relais commun est dans
  `/etc/nginx/snippets/relais-api-alanya.conf` (vers `https://api.alanya.cloud`, SNI). Copie
  d'avant : `/etc/nginx/sites-available/web-alanya-cloud.avant-relais-20261223`.
  **`/g/` n'est PAS relayé** : c'est la page « rejoindre un groupe » du site (le bouton
  « Continuer sur le web » de la page `/g/` du serveur y mène, sans boucle).
- Vérifié de l'extérieur : `assetlinks.json` en `application/json` avec l'empreinte F7:36:…:B6,
  pages `/u/` et `/i/` avec leurs fichiers `/_next/`, logos en image, le site inchangé ; l'API
  de Google (`assetlinks:check`) répond `linked: true` pour `web.alanya.cloud`.
- Le code ne contient plus `alanyavox.com` en dur (serveur : liens de groupe et d'invitation,
  pages `/u/` `/i/` `/g/` et accueil, valeurs par défaut ; site : serveur par défaut ;
  mobile : hôte des liens `web.alanya.cloud`, l'ancien hôte reste ACCEPTÉ et déclaré dans le
  manifeste pour les liens déjà partagés).
- **DÉPLOYÉ le 23/12 vers 12 h 15** : serveur f80f81d (sauvegarde
  `alanya-20261223-121152.sql.gz` ; migration `2026-12_enseignes_validation.sql` appliquée,
  les 2 enseignes existantes actives et marquées annoncées), site 3d67e88 sur les DEUX copies,
  console dc2fbec (page Enseignes). Contrôlé : inscription avec la case « J'accepte » sur les
  deux copies, page `/u/` avec « Continuer sur le web » vers web.alanya.cloud et `intent://`
  sur web.alanya.cloud, `assetlinks.json` en JSON sur les trois domaines, API v1 sans clé →
  `API_KEY_MISSING`, `/gestion/login` 200, santé OK.
- ⚠️ Il reste le NOUVEL APK (le mobile fabrique encore des liens alanyavox.com jusqu'à sa
  mise à jour) : **ne pas couper alanyavox.com avant** que les téléphones l'aient. Les pages légales en
  base citent aussi `alanyavox.com/suppression-compte` : à recoller depuis la console.

## Le 23/12 au soir — appels et réunions

- **DÉPLOYÉ le 23/12 vers 14 h 40 (UTC)** : serveur `ae8e815` (sauvegarde
  `alanya-20261223-143924.sql.gz`, aucune migration) : réinvitation dans un appel
  (identifiant d'invitation), trois personnes au plus dans un appel ordinaire (`CALL_FULL`,
  `placesMax` dans `/api/calls` et `/accept`), réunions : quatre caméras au plus
  (`meeting_camera`, `meeting_cameras`, `meeting_camera_refusee`, tenu en mémoire par
  `ws-server.mjs`) et `meeting_mute_all` pour l'organisateur.
- Site `e062594` sur les DEUX copies (réunion repliée dans la fenêtre flottante pour
  naviguer, vignettes de tous les présents, commandes dans une carte, « Accéder » dans la
  liste des réunions). Contrôlé : santé OK, `assetlinks.json` en JSON, le nouveau code servi
  par web.alanya.cloud et alanyavox.com.
- Le journal d'erreurs de `alanya-ws` contenait des `P2023` (« Error creating UUID ») venant
  de `handleCallRejoin` : le site envoyait une reprise d'appel avec `meeting_<n>` à chaque
  reconnexion pendant une réunion. Corrigé côté site (`e062594`) ; l'erreur était attrapée et
  sans effet.

## Le 23/12, 16 h 10 (UTC) — réunions sur un réseau qui coupe

- **DÉPLOYÉ** : serveur `2e3a2e5` (sauvegarde `alanya-20261223-161050.sql.gz`, aucune
  migration), site `3f6c099` sur les DEUX copies. Mobile `c16d025`.
- La fermeture de n'importe quelle socket d'un compte le sortait de sa réunion (caméra et
  partage perdus) : seule la socket qui tient la place la libère désormais.
- `meeting_sync` / `meeting_etat` : présence, caméras et partages, tenus en mémoire par
  `ws-server.mjs`, se rétablissent en dix secondes après une coupure ou un redémarrage.
- Les refus de réception du relais se lisent dans le journal de l'API : `[SFU] réception
  refusée (piste) : code`. Le client redemande de lui-même.

## Le 23/12, 17 h 41 (UTC) — partage d'écran et nouveaux venus

- **DÉPLOYÉ** : serveur `494d998` (sauvegarde `alanya-20261223-174145.sql.gz`, aucune
  migration), site `42c33d3` sur les DEUX copies. Mobile `ebe903c` (APK n°825).
- Partager son écran coupe les caméras de tous et le partage d'un autre ; quatre places au
  plus, caméras et écran compris (`placesPrises`, `meeting_screen_stop`).
- Un nouveau venu ne voyait que les photos : une vidéo qui ne part plus est refusée par le
  relais à ceux qui entrent (`not_found_track_error`). L'application de celui qui diffuse s'en
  aperçoit, se répare, et la raison se lit dans le journal de `alanya-ws` :
  `[réunion] <n> image muette <compte> : camera ended…`.

## Le 24/12, 15 h (UTC) — les images ne disparaissent plus en réunion

- **DÉPLOYÉ** : serveur `b0810ef` (sauvegarde `alanya-20261224-145839.sql.gz`, aucune
  migration), site `c51efbb` sur les DEUX copies. Mobile `71d0b8e` (APK n°826).
- Une connexion qui tombe garde sa place, sa caméra et son partage 15 secondes
  (`SURSIS_REUNION_MS`) ; `meeting_join` avec `reprise: true` la retrouve sans annonce de
  départ. Une page rechargée repart de zéro. Un vrai départ sans prévenir se voit donc
  quinze secondes plus tard.
- Une vidéo n'est demandée au relais que si elle part vraiment (`pistesActives`). Une session
  à rouvrir répond 409 `SFU_SESSION_A_ROUVRIR` : l'application ouvre la nouvelle connexion
  avant de fermer l'ancienne.
- **Piège du déploiement** : par une commande SSH directe, `pm2` n'est pas dans le PATH.
  `deployer.sh` construit alors la nouvelle version puis s'arrête à l'étape 9 sans rien
  redémarrer. Charger nvm avant : `. ~/.nvm/nvm.sh && ./deployer.sh < /dev/null > journal`.
  Le 24/12, les étapes 9 et 10 ont été refaites à la main, mêmes commandes.

## Le 24/12, 16 h 47 (UTC) — cadre noir et photos à l'entrée, en réunion

- **DÉPLOYÉ** : site `4c1669c` sur les DEUX copies. Serveur inchangé (`b0810ef`). Mobile
  `8f666da` (APK n°827).
- Site : une seule ligne vidéo par personne. « Réessayer » la caméra après un partage en
  ouvrait une deuxième, et les autres finissaient sur la ligne vide (cadre noir).
- Mobile : `createOffer()` sans options demande aussi à recevoir ; le relais rangeait la voix
  et l'image des présents dans ces lignes (`mid` 2 et 3) sans que l'application le sache. À
  lire dans `adb logcat -s flutter` : `piste reçue sans auteur connu (mid=2)`.

## Le 27/12, 21 h 52 (UTC) — de vieux appels sonnaient sur un compte neuf

- **PUBLIÉ** : mobile `805939b` (APK n°828). Serveur et site inchangés.
- Un compte tout neuf voyait sonner des appels de septembre à novembre, passés à un autre
  compte. Aucun appel réel en base : le téléphone gardait une vieille liste d'appels, et une
  entrée sans heure (versions d'avant le 06/11) passait pour un appel en cours.
- À reconnaître dans le journal nginx : `POST /api/calls/<id>/reject` en 404, pour des
  appels anciens auxquels le compte n'a jamais participé.

## Le 28/12, 22 h 40 (UTC) — réunions : réactions, main levée en haut, partage d'écran du téléphone

- **DÉPLOYÉ** : serveur `f586792` (sauvegarde `alanya-20261228-224018.sql.gz`, aucune
  migration), site `cce7f6b` sur les DEUX copies. Mobile `8317d4d` (APK n°829).
- Réactions : `meeting_reaction`, relayé par `ws-server.mjs` sans rien garder ; huit émojis
  permis, dix au plus par cinq secondes et par connexion (`src/lib/reactions-reunion.mjs`).
- Le partage d'écran du téléphone (Android) emploie les messages déjà en place
  (`meeting_screen`, `meeting_sync`) : rien de nouveau côté serveur.
- Mobile : la capture lit des champs privés du module WebRTC (`PartageEcranBridge.kt`). À
  revérifier si la version de ce module change.

## Le 28/12, 23 h (UTC) — réunions : boutons du mobile réorganisés, réactions du site

- **DÉPLOYÉ** : site `3579f69` sur les DEUX copies. Mobile `2502f4e` (APK n°830). Serveur
  inchangé.
- Site : les réactions montent sur toute l'image, même quand les animations du système sont
  coupées sur l'ordinateur (avant, elles restaient posées en bas).
- Mobile : la barre de boutons se cache après 5 secondes (`CommandesMasquables.delai`) et
  revient quand on touche l'écran ; elle reste affichée en réunion audio et quand on est seul.

## Le 29/12 — réunions : le nombre de places suit la plateforme partenaires, sans maximum

- **DÉPLOYÉ** : serveur `4485cd3` (09 h 03 UTC), site `010859d` sur les DEUX copies.
- **DÉPLOYÉ ensuite** : serveur `7bd9073` (10 h 59 UTC, sauvegarde `alanya-20261229-105838.sql.gz`), site `2d60bf8` sur les DEUX copies (11 h 01 UTC) : gros fichiers chiffrés sur le web (`?adresse=1`, `?flux=1` sans plafond), empreinte en diagonale, noms dans les avis.
- **DÉPLOYÉ ensuite** : site `cbf4782` sur les DEUX copies : règle d'impression des PDF sensibles (mot de passe propriétaire, ou aucun téléchargement), diagonale sur les PDF et non sur les photos, « Partager » et « Transférer » absents. Serveur inchangé (`7bd9073` ; `43013b7` ne touche qu'un commentaire).
- **PUBLIÉ** : APK n°831 (mobile `4551cb2`, 12 h 43 UTC), 64 et 32 bits, sur la plateforme de téléchargement : mêmes règles que le site. Pas encore essayée sur un vrai téléphone.
- **DÉPLOYÉ ensuite** : site `c472800` sur les DEUX copies : la page « Mot de passe oublié » n'annonce plus un prototype (9 langues, onglet « Par e-mail » seulement). Serveur inchangé (`7bd9073`).
- Le nombre de personnes par réunion se règle sur partners.alanya.cloud, compte superroot :
  « Limites Globales », ou « Limites de Réunion » d'une entreprise, qui passe avant le global.
  Table `limite_reunion`. Un changement prend effet en une minute, sans redéploiement.
- Le serveur ne plafonne plus ce nombre (décision de Dominique). Avant, il s'arrêtait sans le
  dire à 20 en audio et 12 en vidéo. Plancher gardé : 2.
- La limite de 4 caméras allumées à la fois (`CAMERAS_MAX_REUNION`) est voulue : ne pas la
  retirer.
- La même règle est écrite deux fois : `src/lib/limites-reunion.ts` et `ws-server.mjs`. Les
  changer ensemble.

## Le 29/12, 19 h 35 (UTC) — réunion à plusieurs, réactions sur le site

- **DÉPLOYÉ** : serveur `99b83c4` (sauvegarde `alanya-20261229-193132.sql.gz`, aucune
  migration), site `7c6a75f` sur les DEUX copies. Mobile `1335502` (APK n°832).
- Réunion : la liste des présents envoyée à celui qui entre est figée AVANT son inscription.
  Relue après, elle faisait que deux personnes entrées au même instant s'attendaient l'une
  l'autre (cadre noir). Cela touchait surtout les réunions en connexion directe (`mesh`).
- Site : réactions aux messages (trame `reaction`, déjà diffusée par le serveur) ; plus de
  barre de rigueur du mot de passe, ni à l'inscription ni au changement.
