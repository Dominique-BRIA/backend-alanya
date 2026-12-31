# Réunion du 30/12/2026 — ce qu'il reste à faire, et par qui

> Ce fichier existe pour la même raison que `2026-10-16-remarques-prof.md` : le
> travail se fait depuis plusieurs comptes et la discussion se perd. **Toute
> session qui reprend ce chantier commence par le lire et le met à jour dans le
> même lot que le code.**

Deux groupes, décidés par le user : **Steve + Bria** d'abord, **Choufouane**
ensuite. Choufouane travaille sur alanyaCenter ; il est dans son propre groupe.

État : `à faire` · `en cours` · `fait` · `à décider`

---

## A. Steve + Bria — à traiter EN PREMIER

### A1. L'API « suivi de dossier » — `fait` (Bria), rien de déployé

**Livré le 30/12** : serveur `96de1fb` et `f0fa0f1`, console `61e01b1`, site
`e43b032`, mobile `690e5a1`. Banc `scripts/dossiers-banc.mjs` (42 contrôles).
`POST /api/v1/case-updates`, clé créée dans la console (« Suivi de dossier »).
⚠️ Une clé peut écrire au nom de **toutes** les organisations : elle va au
serveur de la plateforme, pas à une organisation.
**Reste** : que la plateforme des organisations appelle l'API (Choufouane).

Une **seule** API générale, créée **de notre côté** (partie administration),
utilisable par toute la plateforme. Le user a explicitement écarté l'idée d'une
API par organisation et celle d'une API attachée à chaque chat center : « ça va
ajouter des contradictions… on peut faire simple, ne pas complexifier ».

Motif de fond : les clients peuvent être des ministères, plusieurs à la fois. Il
faut que ça s'adapte à beaucoup de situations, donc rester simple.

**L'en-tête du message est obligatoire et porte trois niveaux :**

1. le nom de l'**organisation** ;
2. le nom de l'**unité** (voir A2 — c'est l'actuelle « agence ») ;
3. le nom du **service** (inchangé).

Celui qui traite le dossier détermine ces trois niveaux : de l'agent on remonte
au service, du service à l'unité, de l'unité à l'organisation. C'est cela qui
fait l'en-tête, puis le message part.

**Trois messages, dont deux automatiques :**

| Message | Déclencheur | Saisi à la main ? |
|---|---|---|
| « Votre dossier est pris en charge au service X » | changement d'état du dossier | non |
| « Votre dossier est transféré du service X au service Y » | transfert | non |
| « Il manque telle pièce à votre dossier » | bouton chez l'agent traitant | **oui** |

⚠️ **Jamais le nom de la personne qui traite** — on nomme le service, jamais
l'agent. Le modèle le permet déjà : un dossier est rattaché à un service.

⚠️ **Le canal est à SENS UNIQUE.** Le destinataire reçoit, il ne peut pas
répondre : « l'endroit pour écrire est bloqué parce qu'on reçoit seulement ».

### A2. Renommer « agence » en « unité » — `rien à faire chez nous`

🔴 **VÉRIFIÉ LE 30/12 : LE MOT N'EST PAS AFFICHÉ DANS NOS DÉPÔTS.** Décompte :

| Dépôt | « agence » comme libellé visible |
|---|---|
| STAGE-WEB | **0** dans `catalogue-web.ts` |
| alanya (mobile) | **0** dans les traductions |
| backend-alanya | **0** libellé (schéma et commentaires seulement) |
| **alanyaCenter** | **~150**, sur une douzaine d'écrans |

L'écran des collègues (web et mobile) affiche le **nom** de l'agence venu du
serveur, à côté d'une icône d'immeuble — **il n'écrit jamais le mot « Agence »**.
Chez nous, « agence » ne vit que dans des commentaires, un nom de champ d'API
(`c.agence`) et un nom de fonction (`IconeAgence`).

⚠️ **Ne pas renommer le champ d'API.** `agence` traverse backend → web → mobile ;
le renommer casse le contrat entre trois dépôts pour zéro gain visible.

⚠️ **ET LE RENOMMAGE NE TOUCHE PAS LEURS DONNÉES.** Les agences s'appellent
« Agence de Douala », « Agence de Yaoundé » — ce sont des noms saisis par les
entreprises elles-mêmes. Même après le renommage, l'utilisateur lira « Agence de
Douala » comme nom d'unité. Changer notre vocabulaire ne change pas le leur ; si
le user veut que ça disparaisse aussi, c'est une reprise de données à demander
aux organisations, pas une traduction.

**Donc A2 passe en entier chez Choufouane** (nouveau **C4**).

Partout, dans toute la plateforme : `agence` → **unité** (fr) / **unit** (en),
dans les neuf langues. Le mot `service` ne change pas.

Motif du user : « j'essaie de réfléchir à beaucoup de possibilités, je veux que
ça s'adapte à beaucoup de situations » — « agence » est un mot d'entreprise, une
armée ou un ministère n'a pas d'agences.

⚠️ Le renommage touche l'**affichage**, pas les colonnes : la table `agence` et
`Fonction.idAgence` peuvent garder leur nom. Changer les colonnes impose une
migration à Choufouane sans rien apporter.

### A3. L'API OTP — `fait en partie` (Bria)

**Livré le 30/12** (serveur `96de1fb`) : le code arrive comme un message du
compte officiel « Alanya Work », à sens unique, et ne s'affiche plus dans la
notification. **Reste** : la double authentification à l'entrée des **deux
consoles**, et l'effacement du message après cinq minutes, que le user n'a pas
encore tranché.

⚠️ **La double authentification EXISTE DÉJÀ depuis le 18/10/2026**
(`src/lib/deux-etapes.ts`) : mot de passe, puis code à six chiffres, cinq
minutes, cinq essais, empreinte SHA-256 jamais gardée en clair, comparaison à
temps constant. Facultative pour un particulier (`User.deuxEtapes`), **imposée**
à un agent d'entreprise (type 2).

**Ce qui manque par rapport à la demande :**

- le code part aujourd'hui en **notification + événement temps réel**, pas comme
  un **message dans la messagerie** signé « OTP » ;
- la double authentification doit s'appliquer **aux deux consoles
  d'administration** : la nôtre (`alanya-gestion`) et celle de Choufouane
  (alanyaCenter) ;
- comme le suivi de dossier : **réception seule**, rien à écrire. « La personne
  reçoit seulement le code, bam, c'est tout. »

⚠️ **Recul de sécurité à arbitrer** : un code dans un fil de messagerie reste
lisible par quiconque ouvre l'application plus tard, là où la fenêtre
disparaît. Compromis proposé au user : le code arrive dans les deux, et le
message s'efface tout seul à l'expiration du défi (cinq minutes).

### A4. Expéditeur : un général, un par organisation — `fait (décidé)`

Décision : **le code de sécurité part d'un expéditeur unique et constant**
(compte officiel de la plateforme — il n'y en a qu'un, retrouvé par son type) ;
**le suivi de dossier part sous l'identité de l'organisation**.

Motif : si chaque organisation pouvait envoyer des codes sous son nom, on
apprendrait à l'utilisateur que n'importe quel nom peut lui envoyer un code —
c'est le terrain de l'hameçonnage. La règle « un code ne vient que de celui-là »
n'a de valeur que sans exception.

**Une seule API, deux identités** : ce qui se dédouble est l'expéditeur, pas le
code. Deux API, ce serait deux chemins à tenir, et dans six mois l'un aura une
vérification que l'autre n'a pas.

### A5. Blocage de la création de comptes — `fait le 30/12`, rien de déployé

✅ L'interrupteur de la console est poussé par Bria (`b37b297`). Le passage en
rouge plus bas n'est plus d'actualité.

Réglage `inscriptionLibre` dans `plateforme.reglages`, à côté de la maintenance.
Réversible, réservé au super-admin, relu au plus toutes les 10 s.

| Dépôt | Commit | Poussé |
|---|---|---|
| backend-alanya | `1acbdf1` | ✅ `feature/vocal-attente-loop` |
| STAGE-WEB | `b6d47fa` | ✅ `main` |
| alanya (mobile) | `7f35d78` | ✅ `main` |
| alanya-gestion | `bda95e2` | ❌ **pas de droit d'écriture** |

⚠️ **DEUX PORTES GARDÉES, PAS UNE.** Le compte naît à `/api/auth/register` sans
adresse et à `/api/auth/verify` avec adresse. Garder `register` seul laisserait
aboutir un code délivré AVANT la fermeture.

**403 et non 503** : ce n'est pas une panne, réessayer plus tard n'y change rien.
Le client distingue les deux par le code `INSCRIPTION_FERMEE`.

Web et mobile montraient le message **français** du serveur ; ils rendent
maintenant leur propre phrase, traduite dans les neuf langues. Côté mobile la
traduction est posée dans `messageDErreur` : tout écran qui passe par là en
profite, et le prochain code n'aura qu'une ligne à ajouter.

🔴 **CE QUI RESTE, ET SEULEMENT ÇA : pousser `bda95e2`** (l'interrupteur dans la
console `alanya-gestion`). Le compte qui travaille ici n'a pas d'accès en
écriture à `Dominique-BRIA/alanya-gestion`. Soit Bria le pousse, soit l'accès est
ouvert. **L'interrupteur fonctionne déjà sans lui** par
`PUT /api/admin/settings {"inscriptionLibre": false}` — la console ne fait
qu'habiller ce réglage.

### A6. Diffusion ciblée par organisation et unité — `fait` (Bria), rien de déployé

Serveur `e7548df`, console `b37b297`. On vise des unités **ou** des services.

⚠️ **VÉRIFIÉ LE 30/12 : le ciblage par ORGANISATION existe déjà.** `idCompany`
est un champ de critère de `src/lib/gestion/diffusions.ts`, à côté de `idPays`,
`typeCompte`, `plateforme`, `lastSeen` et `createdAt`. **Ce qui manque est le
niveau UNITÉ** et l'écran dédié décrit ci-dessous.

Au ciblage existant (pays, etc.), ajouter une option **Organisation** qui ouvre
une page : on choisit une organisation, le champ voisin se remplit de ses
**unités** (choix multiple), on écrit le message — texte, vidéo, média — et on
envoie.

⚠️ La version standard actuelle **reste**. C'est un cas particulier qui
s'ajoute, pas un remplacement : « on aura les deux mondes ».

Objectif : qu'un message destiné à une unité ne parte pas à tout le monde.

### A7. Deux personnes pour envoyer une diffusion — `fait` (Bria), rien de déployé

Serveur `e7548df`, console `b37b297`. ⚠️ Dès la mise en service, **aucune
diffusion ne part** tant que le super-administrateur n'a pas donné la fonction
« Valider les diffusions » à un second compte.

Le super administrateur ne doit plus pouvoir diffuser seul. Deux rôles :

- l'un **écrit** (choisit la cible, rédige) et soumet ;
- l'autre **voit tout et valide** avant que ça parte.

Motif du user, textuel : avec 200 000 personnes sur la plateforme, quelqu'un qui
diffuse seul peut annoncer la mort d'un président. Discuté avec « les Christ ».

### A8. Déconnexion et blocage à distance — `fait` chez nous (Bria), à appeler ailleurs

**Livré le 30/12** (serveur `ecbbf61`, console `2c2150a`) : la coupure est
**immédiate**, le délai de quinze minutes décrit plus bas n'existe plus. La
plateforme des organisations peut appeler notre serveur avec
`CLE_SERVICE_COMPTES` (à poser ; sans elle, tout est refusé). Reste C2.

⚠️ **VÉRIFIÉ LE 30/12 : c'est DÉJÀ FAIT dans notre console.** `bannir()`
(`src/lib/gestion/comptes.ts`) pose `exclus: 1`, et **la connexion refuse déjà un
compte exclu** — le bon mot de passe ne suffit pas, exactement ce que le user
demande. Les jetons sont coupés dans la foulée. `rehabiliter()` est l'opération
inverse, elle existe aussi.

Une seule nuance à dire au user : une session **déjà ouverte** peut survivre
jusqu'à **15 minutes** (la durée du jeton d'accès). Si « urgence » veut dire
« à la seconde », il faut une coupure immédiate du temps réel en plus.

**Ce qui reste : l'exposer** à l'admin d'organisation et au chef d'unité — c'est
la moitié de Choufouane, voir **C2**.

### A9. Effacement à distance des données de l'appareil — `fait` (Bria), rien de déployé

Serveur `ecbbf61`, console `2c2150a`, site `8055eca`, mobile `26a24bb`. Banc
`scripts/blocage-banc.mjs` (27 contrôles). Limites : l'appareil doit avoir
l'application à jour, et ce que la personne a enregistré dans sa galerie ou ses
téléchargements ne s'efface pas.

Motif : même compte bloqué, quelqu'un équipé peut brancher le téléphone et lire
la base embarquée dans l'application.

- un bouton **ultime** qui efface toutes les données locales — l'équivalent d'un
  vidage du cache de l'application ;
- **la dissociation doit aussi effacer les données** (aujourd'hui, désinstaller
  l'application laisse le cache intact : on retrouve ses messages en
  réinstallant, il faut vider le cache à la main depuis les réglages du
  téléphone) ;
- disponible dans notre console **et** chez l'admin d'organisation.

⚠️ **PAS au chef de service / d'unité** — décision explicite du user : « celui-là
est très délicat ».

### A10. Vérification d'empreinte : le jumeau du backend — `fait` (Bria), rien de déployé

Serveur `0bafad7`, console `b37b297`, site `a071f04`, mobile `3f0a704`. Banc
`scripts/reunion-30-12-banc.mjs`.

🔴 **ÉCART AVEC CE QUI EST ÉCRIT PLUS BAS** : la vérification dans l'application
est **masquée**, alors que ce fichier dit qu'elle « reste telle quelle ». Elle
laissait une personne seule lire un nom, ce que la règle des deux personnes
interdit. Le réglage `empreinteApplication` la rouvre. Au user de trancher.

⚠️ **Le plus sensible de toute la liste.** Mot du user : « c'est les éléments qui
vont envoyer quelqu'un en prison, donc il ne faut pas qu'il y ait de
manipulation ».

La fonctionnalité du téléphone **reste telle quelle**. On construit son
**jumeau** côté backend, avec :

**Un compte d'accès distinct**, dédié uniquement à la vérification d'empreintes.

**La règle des deux personnes.** Personne ne peut accuser seul :

1. celui qui veut vérifier fait une **demande**, avec un **motif obligatoire** ;
2. un second compte **autorise** l'accès ;
3. le demandeur entre et vérifie ;
4. **celui qui a autorisé reçoit aussi le résultat.**

**Un journal d'accès complet**, consultable : qui s'est connecté, depuis quelle
machine, avec quelle adresse électronique, et **ce qu'il a consulté**.

**Deux niveaux de vérification :**

1. sur ce qui est **visible** — l'empreinte lue sur le document, saisie à la
   main ;
2. sur ce qui est **caché** — on **téléverse le fichier**, le système lit
   l'empreinte inscrite dans les métadonnées (photos, vidéos, PDF) et la compare
   à la première. Les deux sont censées coïncider.

**Un rapport**, produit sur un bouton, qui porte au minimum :

- la nature du fichier vérifié ;
- l'empreinte numérique **visible** ;
- l'empreinte numérique **cachée** ;
- si les deux coïncident ;
- les informations sur la personne ;
- l'adresse IP, le système d'exploitation, le navigateur, et tout ce qu'on peut
  savoir de la machine.

La seconde personne reçoit ce rapport.

⚠️ **Nuancer le verdict** : éviter l'absolu. Une vérification dit un degré de
correspondance, pas une vérité.

### A11. Géolocalisation en temps réel — `fait` (Bria), rien de déployé

Serveur `4524e70`, console `bf597f0`, mobile `89a8f4f`. Migration
`prisma/manual/2026-12_suivi_direct.sql`, banc `scripts/deplacements-banc.mjs`
(37 contrôles).

- Le « nouveau type de compte » est une **fonction** donnée compte par compte,
  avec « Accès limité » si le compte ne doit rien voir d'autre.
- Motif obligatoire, journal, et seulement les personnes rattachées à une
  organisation. L'accord est redemandé pour le direct.
- L'indicateur existe : un bandeau reste affiché sur le téléphone suivi.
- Application fermée, le direct peut mettre jusqu'à cinq minutes à démarrer.
- Le fond de carte est libre ; `NEXT_PUBLIC_CARTE_URL` branchera notre serveur.
- Règle tenue : un suivi est toujours visible par la personne suivie.

🔴 **VÉRIFIÉ LE 30/12 : LE GROS EST DÉJÀ CONSTRUIT**, en quatre lots en août
2026, par Bria. Ne pas le refaire :

- backend : table `Geo` (latitude, longitude, `collect_time`), route de relevé
  `/api/geo`, le serveur décide qui est suivi, une ligne par relevé, seuil de
  déplacement de 75 m et battement de cinq minutes ;
- **consentement** : table `GeoConsentement`, **une décision courante par
  compte**, avec sa route `/api/geo/consentement` ;
- mobile : divulgation, permissions, le relevé **survit à la fermeture de
  l'application**, rappel quand la localisation est coupée, rappel non
  balayable tant qu'elle l'est, et rallumer relance vraiment la collecte.

**Ce qui manque est la VUE** : la console de suivi, la carte, le plein écran, le
tracé imprimable.

- activer la géolocalisation et suivre le déplacement sur une carte ;
- un **nouveau type de compte** où l'on saisit un Alanya ID et où l'on suit la
  personne en direct ;
- **imprimer le trajet** sur une carte ;
- un onglet **plein écran**, pour projection dans une salle de commandement
  (« le commandement de l'armée… on projette sur un grand écran ») ;
- l'objet en déplacement en **vert** sur la carte ;
- carte **libre** (open source) ou notre propre serveur de cartes.

⚠️ **La réserve Google Play est plus légère que je ne l'avais écrite.** Le
consentement par compte et la divulgation existent **déjà** depuis août — c'est
exactement ce que la politique exige, et ça a été construit exprès. Il reste un
seul point à vérifier avant de livrer la carte : que la personne suivie voie un
**indicateur pendant le suivi**, pas seulement au moment où elle consent. Ce
n'est pas un obstacle, c'est une case à cocher.

❓ **À clarifier** : « soit on exploite la base de données des quiz » — ce que
désigne « les quiz » n'est pas identifiable dans les dépôts. Demander au user
avant de choisir la carte.

### A12. Schéma d'architecture — `fait` (Bria)

Une page, sans nom de technologie. Le PDF est chez Bria : ce dépôt est public.

Un schéma des composants et des technologies, à produire en parallèle.

⚠️ **On n'écrit jamais « WebRTC » : on écrit « Alanya Communication ».** Même
règle que partout ailleurs — aucune technologie ni aucun fournisseur nommé dans
un texte que le user montre.

### A13. Document de synthèse — `fait` (Bria), à relire avant l'envoi

Deux pages, chez Bria (dépôt public). À compléter avec la partie de Choufouane.

Quand les modifications sont faites, un résumé court à envoyer au user.

### A14. L'API avec un numéro existant — `fait` (Bria), **branche à part**

Demande du 28/12. Serveur `c2606c2` sur `feat/api-numero-existant`, console
`452e3e4`, site `fc94613`, mobile `d677214`. À fusionner avant la mise en
service ; marche à suivre dans `docs/2026-12-30-api-numero-existant.md` de cette
branche.

### Mise en service, dans l'ordre

1. Fusionner `feat/api-numero-existant`, passer les migrations
   `prisma/manual/2026-12_*.sql` du lot, poser `CLE_SERVICE_COMPTES` et
   `CLE_APPAREIL_SERVEUR` (API **et** temps réel).
2. Serveur, puis site et console, puis application mobile.
3. Donner les fonctions dans la console : deux comptes au moins.
4. Essais sur de vrais téléphones, aucun n'a encore été fait.

---

## B. Déjà fait — à ne pas refaire

- **Double authentification web** (18/10/2026) — voir A3 pour ce qui manque.
- **Changer l'unité et le service d'un agent** : déjà opérationnel dans
  alanyaCenter. Le serveur retrouve l'affectation existante et la **met à jour**
  (pas de doublon) ; changer l'unité seule, le service seul ou les deux
  fonctionne. La responsabilité de service ne suit pas l'agent déplacé.
  Deux limites connues : on ne peut pas **retirer** une affectation depuis
  l'écran (le formulaire exige les deux champs), et un agent qui aurait deux
  affectations verrait le serveur en choisir une sans critère d'ordre.
- **Bloquer un compte** : `bannir()` / `rehabiliter()` — la connexion refuse déjà
  un compte exclu (voir A8).
- **Le ciblage d'une diffusion par organisation** : `idCompany` est déjà un champ
  de critère (voir A6).
- **La collecte de géolocalisation et son consentement** : quatre lots d'août
  2026 (voir A11).
- **L'enseigne** (type de compte 6) : un nom et un numéro Alanya propres, ses
  clés, son journal. C'est déjà « l'expéditeur réservé à une organisation ».

---

## C. Choufouane seul — alanyaCenter, APRÈS le groupe A

### C1. Deuxième mode d'attribution des numéros — `à faire`

**Le défaut, localisé dans le code** : `getAvailableAlanyaPhoneSuffixes`
(`src/controllers/userController.js`) fabrique les numéros à partir d'un
**préfixe d'organisation** (`Company.prefixeAlanya`, sinon `1000 + idCompany`)
et d'un **compteur qui part de 1**. Un préfixe `1004` donne `10040001`,
`10040002`, `10040003`…

Trois conséquences :

1. un seul numéro connu donne le préfixe, et `maxAgents` essais (50 par défaut)
   donnent toute l'organisation ;
2. **le suffixe le plus élevé compte les effectifs** — pour une force de défense,
   l'effectif est en soi un renseignement ;
3. l'ordre d'arrivée des personnes se lit dans les numéros.

**Le second mode** : les numéros des agents sont tirés **au hasard** dans tout
l'espace, et rien dans le numéro ne trahit l'organisation — le rattachement vit
dans `idcompany`. Le mode est choisi par **l'admin de l'organisation**.

⚠️ **Le refus doit être côté serveur.** Aujourd'hui rien n'empêche un
administrateur de taper `10040007` à la main : une seule saisie ruine la
propriété, et personne ne s'en aperçoit.

⚠️ **Ne concerne QUE les numéros d'agents.** Un numéro de chat center est public
par construction — un client doit pouvoir le composer, d'où sa forme courte
(2020). Le mode discret ne s'y applique pas.

Deux défauts relevés au même endroit : alanyaCenter a **son propre générateur**
de numéro (`Math.random()`), distinct du nôtre (`crypto.randomInt`) — deux
générateurs pour un seul espace ; et la fonction **charge tous les numéros de la
base entière** à chaque appel.

### C2. Déconnexion d'un employé — `à faire` (avec Steve)

Deux rôles peuvent le faire, délibérément :

- l'**admin d'organisation**, sur n'importe quel compte de son organisation ;
- le **chef d'unité** (l'actuel chef de service), sur les siens, directement.

Motif du user : « si on attend que quelqu'un soit disponible alors qu'il y a une
urgence à déconnecter quelqu'un ». Les deux, donc, pas l'un ou l'autre.

L'effacement des données (A9) **n'est pas** donné au chef d'unité.

### C4. Renommer « agence » en « unité » — `à faire` (venu de A2)

~150 occurrences visibles sur une douzaine d'écrans : `AgenciesManagement` (51),
`EmployeesManagement` (28), `CompanyStats` (26), `ColleaguesPage` (14),
`EmployeeWizardModal` (9), `TicketDetailView` (9), `AdminDashboard` (6),
`AgentTicketsPage` (6), `EmployeeDetailModal` (5), `UnassignedCompanyAdminNotice`.

**unité** en français, **unit** en anglais. Les libellés et les traductions
seulement — pas les colonnes, pas les champs d'API. Voir A2 pour la réserve sur
les noms d'agences déjà saisis par les entreprises.

### C3. Qui crée les chat centers — `à décider`

**Aujourd'hui** : le super admin, et lui seul (portail SuperAdmin,
`type_compte: 3`). L'écran de l'entreprise ne sait qu'**activer ou désactiver**
un centre existant.

**Proposition faite au user, en attente** : un **quota** accordé par le super
admin (`maxChatCenters`, sur le modèle de `maxAgents` qui existe déjà) ;
l'entreprise crée ses centres elle-même à l'intérieur du quota, sans attendre
personne, mais **le numéro vient du super admin** — un numéro court comme 2020
est rare et a de la valeur.

⚠️ Si des clés d'API sont un jour attachées à un chat center : elles ne doivent
être **ni créables ni affichables depuis la session du centre**. Un compte de
chat center est **partagé** par plusieurs employés ; une clé qui passe dans dix
mains n'est plus une clé. Le bouton appartient à l'écran de l'admin
d'organisation. Et un message envoyé par l'API doit être **indiscernable pour le
client** mais **distingué dans le journal** — sinon, le jour d'une réclamation,
personne ne pourra dire si c'est un agent ou un automate qui a répondu.

---

## D. Hors chantier, noté pour mémoire

- Mise à jour à livrer **avant** la publication sur le Play Store ; les tests des
  étudiants commencent « à partir du 2 ».
- Listes d'étudiants envoyées dans le groupe.
- **Réunions** : séance du 30/12 sans aucun défaut ni instabilité. Un point resté
  en l'air pendant la séance — quelqu'un affiché comme non connecté alors qu'il
  est dans la réunion — à confirmer avant d'ouvrir un défaut.
- Perspectives évoquées, pas du chantier : IA hébergée par nous (à partir de
  mars), système embarqué sur drone, applications indépendantes pour la voix.
