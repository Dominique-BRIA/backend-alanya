# Valider les enseignes depuis la plateforme partenaires

Version du 19 décembre 2026.

**Pour qui :** l'équipe de la plateforme partenaires (partners.alanya.cloud).
Ce guide explique comment son **superroot** valide, refuse, suspend ou réactive
une enseigne de l'API développeur. Il dit aussi comment la plateforme envoie des
messages et reçoit les réponses.

---

## 1. Le principe

Une entreprise, ou n'importe quel compte Alanya, crée une **enseigne** dans
l'espace développeur (web.alanya.cloud/developer). L'enseigne a son propre
numéro Alanya : c'est l'expéditeur de ses messages.

Une enseigne nouvelle est **en attente**. Elle ne peut écrire qu'au numéro de
son propriétaire (pour ses essais). Deux endroits peuvent la valider :

- la **console Alanya** (page « Enseignes ») ;
- le **superroot de la plateforme partenaires**, en écrivant dans la base
  commune, comme décrit ici.

Dans les deux cas, **c'est notre serveur qui prévient le propriétaire** : le
compte officiel Alanya lui écrit, avec le motif en cas de refus ou de
suspension. La plateforme partenaires n'a **aucun message à envoyer** elle-même.

## 2. La table

Table `developer_accounts`, dans la base commune (`alanya`). Ne pas utiliser
l'ancienne copie de cette table qui existe côté plateforme partenaires : seule
la table de la base commune compte.

| Colonne | Type | Rôle |
|---|---|---|
| `developer_id` | uuid | Identifiant de l'enseigne |
| `user_id` | uuid | Le compte Alanya de l'enseigne (son numéro) |
| `proprietaire_id` | uuid | Le compte qui l'a créée |
| `company_name` | varchar(100) | Le nom de l'enseigne |
| `statut` | varchar(12) | `en_attente`, `active`, `refusee` ou `suspendue` |
| `motif` | varchar(500) | Le motif d'un refus ou d'une suspension, **montré au propriétaire** |
| `decide_le` | timestamptz | Quand la dernière décision a été prise |
| `decide_par` | varchar(120) | Le **nom lisible** de la personne qui a décidé (pas un identifiant) |
| `decide_depuis` | varchar(12) | `console` ou `partenaires` |
| `notifie_le` | timestamptz | Quand le propriétaire a été prévenu. **À remettre à NULL à chaque décision** |
| `created_at` | timestamptz | Date de la demande |

L'entreprise du propriétaire se lit par `users.idcompany` (table `users`, clé
`alanyaID` = `proprietaire_id`). Un propriétaire sans entreprise est un compte
personnel.

La base refuse toute autre valeur de `statut` ou de `decide_depuis`.

## 3. Les décisions permises

| Décision | De l'état | Vers l'état | Motif |
|---|---|---|---|
| Valider | `en_attente` ou `refusee` | `active` | non |
| Refuser | `en_attente` | `refusee` | **obligatoire** |
| Suspendre | `active` | `suspendue` | **obligatoire** |
| Réactiver | `suspendue` | `active` | non |

Le propriétaire peut lui-même faire repasser une enseigne `refusee` en
`en_attente` (« Redemander la validation » dans l'espace développeur).

## 4. Comment écrire une décision

Trois règles :

1. **Mettre la condition sur l'état dans la mise à jour** (`AND statut IN …`).
   La console peut décider en même temps : sans cette condition, une décision
   en écraserait une autre. Si la requête modifie **0 ligne**, la décision n'est
   plus possible : relire l'état et l'afficher.
2. **Remettre `notifie_le` à NULL.** C'est ce qui déclenche le message au
   propriétaire. Notre serveur le fait partir en moins de 30 secondes.
3. **Remplir `decide_par`** avec le nom affiché de la personne, et
   `decide_depuis = 'partenaires'`.

### Valider

```sql
UPDATE developer_accounts
SET statut = 'active', motif = NULL,
    decide_le = now(), decide_par = $1, decide_depuis = 'partenaires',
    notifie_le = NULL
WHERE developer_id = $2 AND statut IN ('en_attente', 'refusee');
```

### Refuser

```sql
UPDATE developer_accounts
SET statut = 'refusee', motif = $3,
    decide_le = now(), decide_par = $1, decide_depuis = 'partenaires',
    notifie_le = NULL
WHERE developer_id = $2 AND statut = 'en_attente';
```

### Suspendre

```sql
UPDATE developer_accounts
SET statut = 'suspendue', motif = $3,
    decide_le = now(), decide_par = $1, decide_depuis = 'partenaires',
    notifie_le = NULL
WHERE developer_id = $2 AND statut = 'active';
```

### Réactiver

```sql
UPDATE developer_accounts
SET statut = 'active', motif = NULL,
    decide_le = now(), decide_par = $1, decide_depuis = 'partenaires',
    notifie_le = NULL
WHERE developer_id = $2 AND statut = 'suspendue';
```

`$1` = nom de la personne, `$2` = identifiant de l'enseigne, `$3` = motif
(500 caractères au plus, écrit pour le propriétaire).

### La liste des demandes

```sql
SELECT d.developer_id, d.company_name, d.statut, d.motif, d.created_at,
       d.decide_le, d.decide_par, d.decide_depuis,
       e."alanyaPhone"  AS numero_enseigne,
       p."alanyaPhone"  AS numero_proprietaire,
       p.email           AS email_proprietaire,
       p.idcompany       AS entreprise
FROM developer_accounts d
JOIN users e ON e."alanyaID" = d.user_id
JOIN users p ON p."alanyaID" = d.proprietaire_id
WHERE d.statut = 'en_attente'
ORDER BY d.created_at;
```

Dans `users`, le numéro Alanya est la colonne `alanyaPhone` et l'entreprise
la colonne `idcompany` (vide pour un compte personnel).

## 5. Envoyer des messages et recevoir les réponses

La plateforme partenaires utilise **l'API publique**, comme tout intégrateur :
voir le guide `2026-08-21-api-v1-integration.md` (PDF :
`Alanya-API-v1-guide-integration.pdf`).

En bref :

1. L'entreprise crée son enseigne et une **clé d'API** dans l'espace
   développeur, puis la donne à la plateforme partenaires, qui la garde **sur
   son serveur** (jamais dans le navigateur).
2. **Envoyer** : `POST https://api.alanya.cloud/api/v1/messages` avec l'en-tête
   `X-Api-Key`. Format de Meta (`to`, `type`, `text.body`…).
3. **Recevoir les réponses** : régler l'adresse du **webhook** de l'enseigne.
   Les messages que les utilisateurs envoient à l'enseigne y arrivent au format
   de Meta (`entry[].changes[].value.messages[]`). Chaque appel est signé
   (`X-Alanya-Signature`, HMAC-SHA256 du corps brut avec le secret du webhook) :
   vérifier la signature avant de lire le corps.
4. **Les fichiers reçus** se téléchargent par
   `GET https://api.alanya.cloud/api/v1/media/{id}` avec la même clé.
5. **Tester** : l'onglet « Tester l'API » de l'espace développeur envoie de
   vraies requêtes sans clé, avec la connexion de l'utilisateur.

Tant que l'enseigne est en attente, les envois vers d'autres numéros que celui
du propriétaire répondent `403 BUSINESS_PENDING_APPROVAL`.

## 6. Ce que la plateforme partenaires ne doit pas faire

- Écrire `statut` sans condition sur l'état actuel (règle 1).
- Envoyer elle-même un message au propriétaire : notre serveur s'en charge.
- Supprimer une ligne de `developer_accounts` : cela supprime l'enseigne, ses
  clés et son journal. Pour arrêter une enseigne, la **suspendre**.
- Modifier `user_id`, `proprietaire_id` ou les clés (`api_keys`).
