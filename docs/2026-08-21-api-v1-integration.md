# API Alanya v1 — guide d'intégration serveur à serveur

Version du 14 décembre 2026. Elle remplace toutes les versions précédentes.

**Pour qui :** l'équipe dont le serveur doit communiquer avec Alanya Work.
**Ce que l'API permet :** envoyer des messages et des fichiers aux utilisateurs
d'Alanya, et leur envoyer des codes de vérification.

Toutes les routes décrites ici ont été essayées le 14/12/2026, avec leurs cas
d'erreur.

---

## 1. Démarrer en quatre étapes

1. Ouvrir **https://web.alanya.cloud/developer**, puis **« Continuer avec Alanya
   Work »** et se connecter avec un compte Alanya. Un code peut être demandé
   dans l'application, pour confirmer que c'est bien vous.
2. **Créer une enseigne** : un nom (par exemple le nom de votre plateforme).
   Elle reçoit son propre numéro Alanya. **C'est de ce numéro que partiront vos
   messages**, jamais du vôtre.
3. **Créer une clé** dans cette enseigne. Elle commence par `ak_live_` et
   **n'est montrée qu'une fois** : copiez-la tout de suite dans la configuration
   de votre serveur (par exemple une variable `ALANYA_API_KEY`). Nous n'en
   gardons que l'empreinte : une clé perdue se remplace, elle ne se relit pas.
4. Appeler l'API depuis **votre serveur**.

🔴 **Jamais de clé dans une page web ou une application mobile.** Une clé
visible dans un navigateur est une clé publiée : n'importe qui pourrait écrire
à vos utilisateurs en votre nom.

Il n'y a pas de bac à sable : toute clé produit des effets réels. Tout est
gratuit, sans quota de volume ; seules des limites de cadence s'appliquent (§4).

## 2. Adresse et authentification

**Adresse de base : `https://api.alanya.cloud`**

| Route | Ce qu'elle fait |
|---|---|
| `POST /api/v1/messages` | Envoie un message à un utilisateur Alanya |
| `POST /api/v1/media` | Téléverse un fichier et rend son identifiant |
| `POST /api/v1/verifications` | Émet un code de vérification et le livre |
| `POST /api/v1/verifications/check` | Vérifie un code présenté |

La clé se passe dans l'un ou l'autre de ces en-têtes :

```
X-Api-Key: ak_live_…
Authorization: Bearer ak_live_…
```

## 3. Forme des réponses

**Succès :** la donnée directement, sans enveloppe. `201` quand la requête crée
quelque chose (un message, un fichier), `200` sinon.

**Erreur :** toujours cette forme.

```json
{ "error": { "message": "Trop de requêtes. Attendez avant de réessayer.", "code": "RATE_LIMITED" } }
```

`message` est écrit pour un humain et peut changer ; `code` est écrit pour votre
programme et ne change pas. **Testez toujours `code`, jamais `message`.**

| `code` | HTTP | Signification | Réessayer ? |
|---|---|---|---|
| `API_KEY_MISSING` | 401 | Aucune clé dans la requête | Non |
| `API_KEY_INVALID` | 401 | Clé inconnue ou révoquée | Non |
| `VALIDATION` | 422 | Champ absent, vide ou hors limites, ou corps qui n'est pas du JSON | Non |
| `INVALID_REQUEST` | 400 | Mauvais format de requête (par exemple du JSON envoyé à `/media`) | Non |
| `RECIPIENT_NOT_FOUND` | 404 | Aucun compte Alanya ne porte ce numéro | Non |
| `RECIPIENT_BLOCKED` | 403 | L'enseigne et le destinataire sont bloqués entre eux | Non |
| `MESSAGE_REFUSED` | 409 | Message refusé pour une autre raison, donnée dans `message` | Non |
| `MEDIA_FORBIDDEN` | 403 | Fichier inconnu, ou téléversé par une autre clé | Non |
| `MEDIA_TYPE_REJECTED` | 415 | Type de fichier non accepté | Non |
| `MEDIA_TOO_LARGE` | 413 | Fichier trop gros | Non |
| `RATE_LIMITED` | **429** | Trop de requêtes | **Oui, après `Retry-After` secondes** |
| `VERIFICATION_NOT_DELIVERED` | 502 | Le code n'a pas pu être remis | Plus tard |
| `STORAGE_UNAVAILABLE` | 502 | Le stockage des fichiers n'a pas répondu | Plus tard |
| `INTERNAL_ERROR` | 500 | Panne de notre côté | Plus tard |

Un `422 VALIDATION` détaille le champ en cause :

```json
{ "error": { "message": "Données invalides", "code": "VALIDATION",
             "details": { "fieldErrors": { "texte": ["String must contain at most 500 character(s)"] } } } }
```

## 4. Limites de cadence

| Route | Par clé et par minute |
|---|---|
| `messages` | 60 |
| `verifications/check` | 30 |
| `media` | 30 |
| `verifications` | 20 |

En plus : **120 requêtes par minute et par adresse IP**, toutes routes
confondues. Les limites sont comptées **par clé et par route** : une rafale de
messages ne bloque pas vos codes de vérification.

Au-delà, la réponse est `429 RATE_LIMITED` avec un en-tête **`Retry-After`** en
secondes. Attendez cette durée, puis réessayez.

`POST /api/v1/verifications` est aussi limitée **par destinataire et par
heure**, pour protéger la personne qui reçoit les codes.

Ces chiffres sont des points de départ : donnez-nous vos volumes (§9) et nous
les ajusterons.

## 5. Envoyer un message

`POST /api/v1/messages`

```bash
curl -X POST https://api.alanya.cloud/api/v1/messages \
  -H "X-Api-Key: $ALANYA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "destinataire": "12345678", "type": "TEXT", "texte": "Bonjour" }'
```

| Champ | Obligatoire | Description |
|---|---|---|
| `destinataire` | oui | Numéro Alanya (Alanya ID) ou numéro de mobile du destinataire |
| `type` | non | `TEXT` (par défaut), `IMAGE`, `VIDEO`, `AUDIO`, `FILE`, `CONTACT`, `LOCATION` |
| `texte` | selon le cas | Le message, ou la légende d'un fichier. **500 caractères au plus**, refusé au-delà |
| `mediaIds` | selon le cas | Jusqu'à 10 identifiants rendus par `POST /api/v1/media` |
| `options` | non | Boutons de réponse rapide (§5.1) |

Il faut au moins un `texte` ou un `mediaIds`.

Réponse `201` :

```json
{
  "id": "3f9a…",
  "statut": "ENVOYE",
  "destinataire": "12345678",
  "conversationId": "8c21…",
  "type": "TEXT",
  "medias": [],
  "envoyeA": "2026-12-14T10:02:11.482Z"
}
```

`id` est l'identifiant du message, le même que dans les webhooks (§8).

Le destinataire doit avoir un compte Alanya : on ne peut pas écrire à un numéro
qui n'est pas sur la plateforme (`404 RECIPIENT_NOT_FOUND`).

### 5.1 Boutons de réponse rapide

```json
{ "destinataire": "12345678", "texte": "Confirmez-vous le rendez-vous ?", "options": ["OUI", "NON"] }
```

L'utilisateur voit le message avec deux boutons. Toucher un bouton envoie son
libellé comme une réponse ordinaire (`"OUI"` ou `"NON"`).

| Contrainte | Valeur |
|---|---|
| Nombre de boutons | 1 à 10 (2 ou 3 se lisent le mieux) |
| Longueur d'un libellé | 24 caractères |
| Caractères interdits | `[` et `]` |
| Types | tous sauf `CONTACT` et `LOCATION` |

⚠️ **N'écrivez pas de crochets dans vos textes**, même sans `options` :
« Commande [12345] prête » afficherait un bouton « 12345 » et retirerait le
numéro de la phrase.

🔴 **La réponse de l'utilisateur ne vous est pas transmise.** Elle arrive dans la
conversation Alanya, mais votre serveur n'en est pas averti (§8).

## 6. Envoyer un fichier

D'abord le fichier, en `multipart/form-data`, champ `file` :

```bash
curl -X POST https://api.alanya.cloud/api/v1/media \
  -H "X-Api-Key: $ALANYA_API_KEY" \
  -F "file=@facture.pdf"
```

Champ facultatif : `durationMs`, pour un audio ou une vidéo.

```json
{ "id": "b7d0…", "url": "/api/media/b7d0…", "nomFichier": "facture.pdf",
  "typeMime": "application/pdf", "octets": 48213, "dureeMs": null }
```

Puis le message, avec cet identifiant :

```json
{ "destinataire": "12345678", "type": "FILE", "texte": "Votre facture", "mediaIds": ["b7d0…"] }
```

Envoyer du JSON à `/media` au lieu d'un fichier renvoie `400 INVALID_REQUEST`.
Vous ne pouvez joindre que les fichiers téléversés avec votre propre clé.

## 7. Codes de vérification

### Émettre un code

`POST /api/v1/verifications`

```json
{ "finalite": "AUTH_2FA", "destination": "personne@exemple.com", "canal": "EMAIL", "langue": "fr" }
```

| Champ | Valeurs |
|---|---|
| `finalite` | `AUTH_2FA` · `CREATION_AGENT` · `VALIDATION_CONTACT` |
| `destination` | adresse e-mail (canal `EMAIL`) ou numéro Alanya (canal `ALANYA`) |
| `canal` | `EMAIL` ou `ALANYA` (message dans l'application). Par défaut `EMAIL` pour `AUTH_2FA` |
| `langue` | `fr` · `en` · `es` · `de` · `pt` · `ru` · `zh` · `sv` · `no`. Par défaut : français |

Réponse :

```json
{ "id": "…", "finalite": "AUTH_2FA", "canal": "EMAIL", "destination": "…",
  "expireA": "2026-12-14T10:12:11Z", "livraison": "REMIS" }
```

🔴 **La réponse ne contient jamais le code.** C'est nous qui le remettons à la
personne. `livraison: "REMIS"` veut dire qu'il est réellement parti ; si ce n'est
pas le cas, vous recevez `502 VERIFICATION_NOT_DELIVERED`, jamais un faux succès.

Un seul code est valable à la fois pour une même enseigne, une même destination
et une même finalité : en demander un nouveau annule le précédent.

### Vérifier un code

`POST /api/v1/verifications/check`

```json
{ "finalite": "AUTH_2FA", "destination": "personne@exemple.com", "code": "482913" }
```

```json
{ "verifie": true }
```

```json
{ "verifie": false, "essaisRestants": 4 }
```

Un code ne sert **qu'une fois**. Un refus ne donne volontairement pas sa raison
(faux, expiré, déjà utilisé) ; affichez en revanche `essaisRestants` à votre
utilisateur.

## 8. Webhooks

Un webhook par enseigne, réglé dans la console. Nous appelons votre adresse en
`POST`, avec un délai de 5 secondes, sans suivre de redirection.

L'adresse doit être en **`https://`** et **joignable depuis Internet** : une
adresse locale ou de réseau privé est refusée.

```json
{
  "evenement": "message.statut",
  "emisA": "2026-12-14T10:02:11.482Z",
  "donnees": { "messageId": "3f9a…", "statut": "ENVOYE", "destinataire": "12345678" }
}
```

Testez toujours `evenement` : d'autres valeurs viendront.

⚠️ **Aujourd'hui, un seul appel part : au moment de l'envoi (`ENVOYE`).** Les
statuts « remis » et « lu », et les messages que les utilisateurs envoient à
votre enseigne, ne sont pas encore transmis.

### Vérifier la signature

Chaque appel porte l'en-tête :

```
X-Alanya-Signature: sha256=<hex>
```

`<hex>` est le HMAC-SHA256 du **corps brut** de la requête, avec le secret
`whsec_…` affiché dans la console. Exemple en Node.js :

```js
const crypto = require("crypto");

function signatureValide(corpsBrut, entete, secret) {
  const attendu = "sha256=" + crypto.createHmac("sha256", secret).update(corpsBrut).digest("hex");
  const a = Buffer.from(attendu), b = Buffer.from(entete || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

1. Calculez sur les octets reçus, **avant** tout `JSON.parse`.
2. Comparez avec `timingSafeEqual`, jamais avec `===`.
3. **Rejetez toute requête sans signature valide.**

Le secret se réaffiche dans la console à tout moment ; « Changer le secret » en
tire un nouveau et l'ancien cesse aussitôt de valoir.

## 9. Ce que l'API ne fait pas, et ce qu'il nous faut de vous

**L'API ne fait pas :**

- **lire des données** : liste des utilisateurs, des entreprises, des agents,
  des appels ou des positions. Elle sert à **envoyer**, pas à consulter ;
- **vous transmettre les messages reçus** par votre enseigne, ni les réponses
  aux boutons ;
- **passer des appels.**

Si votre plateforme a besoin de l'une de ces fonctions, **dites-le-nous** : nous
ajouterons des routes à cette API, avec la même clé et les mêmes règles.

**Ce qu'il nous faut de vous :**

1. **Vos volumes** : messages et codes de vérification par jour, et les pointes.
2. **Les adresses IP sortantes** de votre serveur.
3. **Votre adresse de webhook**, si vous en voulez un, et la confirmation que
   vous vérifiez la signature (§8).

Le journal de tous vos appels (route, statut, durée, taux de réussite) est
visible dans la console, section **Journal des appels**.
