# API Alanya v1 — guide d'intégration serveur à serveur

Version du 19 décembre 2026. Elle remplace toutes les versions précédentes.

**Les noms et la forme sont ceux de l'API WhatsApp Cloud de Meta** : `to`, `type`, un sous-objet par type (`text.body`, `image.id`…), statuts `sent`, `delivered`, `read`, `failed`, horodatages en secondes Unix. Une équipe qui connaît WhatsApp s'y retrouve tout de suite.

**Pour qui :** l'équipe dont le serveur doit communiquer avec Alanya Work.
**Ce que l'API permet :** envoyer des messages et des fichiers aux utilisateurs
d'Alanya, et leur envoyer des codes de vérification.

Toutes les routes décrites ici ont été essayées le 19/12/2026, avec leurs cas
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

**Succès :** statut `200`, comme chez Meta. Chaque réponse porte
`"messaging_product": "alanya"`.

**Erreur :** toujours cette forme.

```json
{ "error": { "message": "Too many requests. Wait before retrying.", "code": "RATE_LIMITED" } }
```

`message` est écrit pour un humain et peut changer ; `code` est écrit pour votre
programme et ne change pas. **Testez toujours `code`, jamais `message`.**

| `code` | HTTP | Signification | Réessayer ? |
|---|---|---|---|
| `API_KEY_MISSING` | 401 | Aucune clé dans la requête | Non |
| `API_KEY_INVALID` | 401 | Clé inconnue ou révoquée | Non |
| `VALIDATION` | 422 | Corps illisible, champ absent ou hors limites (détail dans `error.details`) | Non |
| `INVALID_REQUEST` | 400 | Mauvais format (par exemple du JSON envoyé à `/media`) | Non |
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
{ "error": { "message": "Invalid request", "code": "VALIDATION",
             "details": { "fieldErrors": { "to": ["Required"] } } } }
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
messages ne bloque pas vos codes de vérification. Au-delà, la réponse est
`429 RATE_LIMITED` avec un en-tête **`Retry-After`** en secondes.

`POST /api/v1/verifications` est aussi limitée **par destinataire et par
heure**, pour protéger la personne qui reçoit les codes. Ces chiffres sont des
points de départ : donnez-nous vos volumes (§9).

## 5. Envoyer un message

`POST /api/v1/messages`

```bash
curl -X POST https://api.alanya.cloud/api/v1/messages \
  -H "X-Api-Key: $ALANYA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "messaging_product": "alanya",
    "recipient_type": "individual",
    "to": "12345678",
    "type": "text",
    "text": { "body": "Bonjour" }
  }'
```

Réponse :

```json
{
  "messaging_product": "alanya",
  "contacts": [{ "input": "12345678", "alanya_id": "12345678" }],
  "messages": [{ "id": "3f9a…", "message_status": "accepted" }]
}
```

`messages[0].id` est l'identifiant du message, le même que dans le webhook. Comme
chez Meta, la réponse dit que le message est accepté ; la suite arrive par le
webhook.

| Champ | Obligatoire | Description |
|---|---|---|
| `messaging_product` | non | Toujours `alanya` |
| `recipient_type` | non | Toujours `individual` |
| `to` | oui | Numéro Alanya (Alanya ID) ou numéro de mobile du destinataire |
| `type` | non | `text` (par défaut), `image`, `video`, `audio`, `document`, `contacts`, `location`, `interactive` |
| `text` | type `text` | `{ "body": "…" }`, 500 caractères au plus |
| `image`, `video` | selon le type | `{ "id": "…", "caption": "…" }` |
| `audio` | type `audio` | `{ "id": "…" }` |
| `document` | type `document` | `{ "id": "…", "caption": "…", "filename": "…" }` |
| `contacts` | type `contacts` | voir §5.3 |
| `location` | type `location` | `{ "latitude": 3.848, "longitude": 11.502, "name": "…", "address": "…" }` |
| `interactive` | type `interactive` | boutons de réponse rapide, voir §5.1 |

Le sous-objet qui porte le message doit être celui du `type`. Un fichier se
donne par son `id` (rendu par `POST /api/v1/media`) : **`link` n'est pas
accepté**. Un message porte un seul fichier. Le destinataire doit avoir un
compte Alanya (`404 RECIPIENT_NOT_FOUND` sinon).

### 5.1 Boutons de réponse rapide

```json
{
  "to": "12345678",
  "type": "interactive",
  "interactive": {
    "type": "button",
    "body": { "text": "Confirmez-vous le rendez-vous ?" },
    "action": {
      "buttons": [
        { "type": "reply", "reply": { "id": "oui", "title": "OUI" } },
        { "type": "reply", "reply": { "id": "non", "title": "NON" } }
      ]
    }
  }
}
```

L'utilisateur voit le message avec deux boutons. Toucher un bouton envoie son
`title` comme une réponse ordinaire (`"OUI"` ou `"NON"`). Comme chez Meta : **3
boutons au plus, 20 caractères par `title`**. Pas de crochets `[` `]` dans les
titres. L'`id` est accepté, mais n'est pas encore utilisé.

⚠️ **N'écrivez pas de crochets dans vos textes** : « Commande [12345] prête »
afficherait un bouton « 12345 » et retirerait le numéro de la phrase.

🔴 **La réponse de l'utilisateur ne vous est pas transmise** : elle arrive dans
la conversation Alanya, mais votre serveur n'en est pas averti (§8).

### 5.2 Un fichier

D'abord le fichier (§6), puis le message :

```json
{ "to": "12345678", "type": "document",
  "document": { "id": "b7d0…", "caption": "Votre facture", "filename": "facture-0042.pdf" } }
```

`filename` est le nom que verra le destinataire.

### 5.3 Un contact, une position

```json
{ "to": "12345678", "type": "contacts",
  "contacts": [{ "name": { "formatted_name": "Service client" },
                 "phones": [{ "phone": "+237691234567", "wa_id": "87654321" }] }] }
```

`wa_id` est l'Alanya ID du contact, s'il en a un.

```json
{ "to": "12345678", "type": "location",
  "location": { "latitude": 3.848, "longitude": 11.502, "name": "Agence", "address": "Yaoundé" } }
```

## 6. Téléverser un fichier

`POST /api/v1/media` — `multipart/form-data`, comme chez Meta :

```bash
curl -X POST https://api.alanya.cloud/api/v1/media \
  -H "X-Api-Key: $ALANYA_API_KEY" \
  -F "messaging_product=alanya" \
  -F "file=@facture.pdf"
```

Champ facultatif : `duration_ms`, pour un audio ou une vidéo. Réponse :

```json
{ "id": "b7d0…" }
```

Envoyer du JSON ici renvoie `400 INVALID_REQUEST`. Vous ne pouvez joindre que les
fichiers téléversés avec votre propre clé.

## 7. Codes de vérification

Meta n'a pas d'équivalent direct : ces deux routes suivent les mêmes règles de
nommage.

### Émettre un code

`POST /api/v1/verifications`

```json
{ "purpose": "auth_2fa", "to": "personne@exemple.com", "channel": "email", "language": "fr" }
```

| Champ | Valeurs |
|---|---|
| `purpose` | `auth_2fa` · `agent_creation` · `contact_validation` |
| `to` | adresse e-mail (canal `email`) ou numéro Alanya (canal `alanya`) |
| `channel` | `email` ou `alanya` (message dans l'application). Par défaut `email` pour `auth_2fa` |
| `language` | `fr` · `en` · `es` · `de` · `pt` · `ru` · `zh` · `sv` · `no`. Par défaut : français |

Réponse :

```json
{ "messaging_product": "alanya", "id": "…", "purpose": "auth_2fa", "channel": "email",
  "to": "personne@exemple.com", "expiration_timestamp": "1797682363", "delivery_status": "delivered" }
```

🔴 **La réponse ne contient jamais le code** : c'est nous qui le remettons.
`delivery_status: "delivered"` veut dire qu'il est réellement parti ; sinon vous
recevez `502 VERIFICATION_NOT_DELIVERED`. `expiration_timestamp` est en secondes
Unix. Demander un nouveau code annule le précédent (même enseigne, même `to`,
même `purpose`).

### Vérifier un code

`POST /api/v1/verifications/check`

```json
{ "purpose": "auth_2fa", "to": "personne@exemple.com", "code": "482913" }
```

```json
{ "messaging_product": "alanya", "verified": true }
```

```json
{ "messaging_product": "alanya", "verified": false, "attempts_remaining": 4 }
```

Un code ne sert **qu'une fois**. Un refus ne donne volontairement pas sa raison ;
affichez `attempts_remaining` à votre utilisateur.

## 8. Webhooks

Un webhook par enseigne, réglé dans la console. Nous appelons votre adresse en
`POST`, délai de 5 secondes, sans suivre de redirection. L'adresse doit être en
**`https://`** et **joignable depuis Internet**.

L'enveloppe est celle de Meta :

```json
{
  "object": "alanya_business_account",
  "entry": [{
    "id": "<identifiant de l'enseigne>",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "alanya",
        "metadata": { "display_phone_number": "20200001", "phone_number_id": "<identifiant du numéro>" },
        "statuses": [{ "id": "3f9a…", "status": "sent", "timestamp": "1797681763", "recipient_id": "12345678" }]
      }
    }]
  }]
}
```

Testez toujours `field` et `status` : d'autres valeurs viendront.

⚠️ **Aujourd'hui, seul `status: "sent"` est envoyé**, au moment de l'envoi. Les
statuts `delivered`, `read` et `failed`, et les messages que les utilisateurs
envoient à votre enseigne, ne sont pas encore transmis.

### Vérifier la signature

Chaque appel porte l'en-tête :

```
X-Alanya-Signature: sha256=<hex>
```

`<hex>` est le HMAC-SHA256 du **corps brut**, avec le secret `whsec_…` de la
console. En Node.js :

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
