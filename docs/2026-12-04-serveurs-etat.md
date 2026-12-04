# État des trois serveurs — 04/12/2026, minuit

> **À lire avant de toucher à un serveur.** Ce fichier existe pour la même raison que
> `2026-10-16-remarques-prof.md` : le travail se fait depuis plusieurs machines et plusieurs
> comptes Claude, la discussion se perd, le fichier reste. **Celui qui avance met cette page à
> jour dans le même lot que son travail.**

## Les trois machines

| Rôle | Accès | Ce qui y vit |
|---|---|---|
| **Backend** | `ssh ubuntu@54.38.47.211` — `NodeJsServer` | API (6 instances), temps réel, console, nginx, SearXNG |
| **Base** | `ssh ubuntu@10.88.0.1` **par le tunnel, depuis le backend** — `ServerDB` | PostgreSQL 18, PgBouncer, Redis |
| **Ancien VPS** | `ssh ubuntu@141.95.170.46` | Ne sert plus que de **relais** + sert les fichiers de l'application web |

Le backend est du matériel physique (`systemd-detect-virt` → `none`) : Xeon E-2236, 6 cœurs /
12 fils, 31 Gio, 2 × 3,6 To en RAID 1 sain.

---

## 🔴 À FAIRE EN PREMIER — la clé de déploiement

**`./deployer.sh` s'arrête sur `Permission denied (publickey)` pour tout le monde**, parce que
la clé du serveur n'est déclarée nulle part sur GitHub. Le 04/12 au soir il a fallu passer par
une clé personnelle prêtée (`ssh -A` + `GIT_SSH_COMMAND=ssh`), ce qui ne marche que pour la
personne connectée.

**Dominique** (seul administrateur du dépôt — la page des réglages renvoie un 404 à Steve) :

> `https://github.com/Dominique-BRIA/backend-alanya/settings/keys`
> → **Add deploy key** · Titre `NodeJsServer` · **sans** cocher « Allow write access »

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMMLoCtBaNO9DXed/VCBXh61DVi5QGfhPKQ+k/5ZdjLR alanya-backend-NodeJsServer
```

Empreinte, pour vérifier que GitHub a bien enregistré celle-là :
`SHA256:gqjfNQ6cBJcXSChyjIO+ctERqQEr2ag7IUvi8FpagSI`

Contrôle une fois posée, depuis le backend :

```sh
git -C /home/ubuntu/backend-alanya ls-remote --heads origin >/dev/null 2>&1 && echo "acces OK" || echo "REFUSE"
```

`alanya-gestion` et `STAGE-WEB` ont déjà la leur (une clé par dépôt : GitHub refuse la même
ailleurs). Chaque dépôt sait laquelle employer par sa configuration Git locale
(`core.sshCommand`), donc **aucun script ne contient d'alias SSH** et `deployer.sh` est
inchangé de ce côté.

---

## Fait le 04/12 au soir

- **Migration et bascule, par Dominique** (18 h 58 – 19 h 11) : tunnel privé, PgBouncer,
  base copiée et vérifiée table par table, certificats repris, ancien serveur en relais.
  Scripts dans `~/serveurs-alanya` sur le backend. ⚠️ **Ces scripts ne sont dans aucun dépôt.**
- **Mot de passe Redis changé** sur les deux machines (voir le piège n° 1).
- **Six instances de l'API** derrière nginx (`25b2353`, `3bd35eb`) : ports 3010–3015,
  `deploiement/ecosystem-api.config.cjs`, bloc `upstream alanya_api` dans
  `/etc/nginx/conf.d/alanya-upstream.conf`, `pm2 save` posé. Le port 3000 n'écoute plus.
- **Tâches de fond cantonnées à `alanya-api-1`** (`TACHES_DE_FOND=0` sur les autres).

## Reste à faire

1. La clé de déploiement ci-dessus.
2. **L'application web à la racine** : `alanyavox.com/webapp/` → `alanyavox.com/`, avec
   redirection depuis `/webapp/` **en conservant la fin du chemin**. Le backend **ne bouge
   pas** : `/api/`, `/ws`, `/gestion` restent où ils sont (les APK déjà installés appellent
   `/api/`). Voir le piège n° 5 — c'est le vrai danger de ce chantier.
3. **Le DNS** vers `54.38.47.211`, puis `certbot renew --dry-run`. Aucune reconstruction du web
   n'est nécessaire : il appelle le nom de domaine, pas une adresse IP.
4. Ménage : le Node 22 d'apt fait doublon avec celui de nvm (c'est nvm qui sert) ; le cron de
   3 h 30 cite `/home/ubuntu/.nvm/versions/node/v24.23.0/bin/node` **en dur** ;
   `maxmemory` de Redis est à 16 Go sur le serveur de base, à descendre à 2 Go.
5. La partition EFI de `sdb` n'est pas synchronisée : si `sda` meurt, les données sont saines
   mais la machine peut ne pas redémarrer. `MAILADDR root` dans `mdadm.conf` : les alertes de
   disque partent dans une boîte locale que personne ne lit.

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
5. 🔴 **Le repli de l'application web, quand elle passera à la racine.** Aujourd'hui il ne
   couvre que `/webapp/`. À la racine, il couvrirait **tout** : chaque chemin du backend oublié
   dans la configuration nginx renverrait la page de l'application avec un **statut 200** au
   lieu de la réponse attendue. Aucune erreur, aucun 404 — juste une fonctionnalité morte.
   C'est déjà arrivé sur les aperçus de documents ; l'en-tête de
   `src/services/pdf-worker.ts` (dépôt web) le raconte : *« un repli SPA qui renvoie autre
   chose fait tout échouer même avec un statut 200 »*. **Le contrôle doit porter sur le TYPE de
   la réponse, pas sur son code.** Chemins à énumérer : `/api/`, `/ws`, `/gestion`, `/_next/`,
   `/g/`, `/i/`, `/u/`, les pages légales, `/apple-icon.png`.
6. **Le sous-domaine `api.alanyavox.com` est une fausse bonne idée.** Il changerait l'origine,
   donc la politique de contenu (fabriquée à la construction par `greffonCsp` depuis
   `VITE_API_BASE_URL`) et le CORS. C'est le chemin qui casse les aperçus. Le déménagement à la
   racine, lui, garde la même origine : rien à refaire de ce côté.

## Le contrôle qui dit tout

```sh
curl -s http://127.0.0.1:3010/api/health
```

Base, cache (`"cache":{"actif":true,"etat":"ready"}`) et les trois seaux de stockage.
