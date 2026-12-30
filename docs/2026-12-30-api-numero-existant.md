# L'API avec un numéro existant

Branche `feat/api-numero-existant`. **Rien n'est déployé.**

## Ce que ça fait

Une personne relie l'API au numéro Alanya qu'elle a déjà, et seulement au sien.
Son logiciel écrit avec ce numéro et reçoit les réponses. Elle continue
d'utiliser Alanya comme avant : tout reste dans les discussions habituelles.

1. Elle demande, dans l'espace développeur (« Mon numéro actuel »).
2. L'équipe valide, dans « Enseignes » ou sur la plateforme partenaires.
3. Le serveur devient **un appareil de plus** du compte. Les applications
   chiffrent déjà pour chaque appareil : elles n'ont pas eu à changer.
4. Retirer l'API supprime cet appareil. Le compte et les discussions restent.

## Ce que cela change pour la confidentialité

Avant ce lot, le serveur ne pouvait lire aucune discussion chiffrée. Pour un
numéro relié, il lit celles à deux, le temps de les remettre au logiciel. D'où :

- chaque correspondant voit un avis, une fois par discussion. Il n'est pas
  facultatif ;
- jamais transmis : les messages du compte « Alanya Work » (dont les **codes de
  sécurité**) et les suivis de dossier, les groupes, les vues uniques, les documents protégés, les
  messages que la personne écrit elle-même ;
- le texte n'est jamais écrit en clair en base. En attente d'envoi, il est
  scellé, puis effacé dès que le logiciel l'a reçu ;
- la liste des appareils du compte change : une vérification de sécurité faite
  auparavant est à refaire.

Qui possède à la fois la base **et** `CLE_APPAREIL_SERVEUR` peut lire ces
discussions. La clé ne doit donc être ni dans la base, ni dans ses sauvegardes,
ni dans le dépôt.

## Les webhooks, pour toutes les enseignes

Un envoi sans réponse 2xx est réessayé après 10 s, 1 min, 5 min, 30 min, 2 h,
puis toutes les 6 h, avec le même `X-Alanya-Delivery`. Il est gardé 7 jours
(réglable de 1 à 30). `GET /api/v1/messages/undelivered` rend ce qui n'a pas été
reçu, `POST` le confirme. Le propriétaire est prévenu après une heure de panne,
puis la veille de la première perte.

## Pour déployer

1. Appliquer `prisma/manual/2026-12_numero_existant.sql` (rejouable).
2. Ajouter à l'API **et** au serveur temps réel :
   `CLE_APPAREIL_SERVEUR=` suivi de 64 caractères hexadécimaux
   (`openssl rand -hex 32`). La même des deux côtés.
   - Sans elle, « numéro existant » n'est pas proposé, le reste marche.
   - **La perdre** oblige chaque numéro relié à être retiré puis relié.
3. Installer les dépendances (une nouvelle), générer Prisma, construire.
4. Livrer le serveur avant le site. Un ancien site ne propose que le numéro neuf.

## Essais

`scripts/numero-existant-banc.mjs` : un vrai correspondant chiffré, le téléphone
du propriétaire et un faux logiciel. `scripts/numero-existant-recepteur.mjs` ne
sert qu'à lui et ne doit jamais être chargé en service.
