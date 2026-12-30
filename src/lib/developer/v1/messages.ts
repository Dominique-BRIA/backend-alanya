import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ok, fail, handleError } from '@/lib/http';
import type { CleAuthentifiee } from '@/lib/developer/authentifier';
import { CODE, PRODUIT, erreurValidation, statutPublic } from '@/lib/developer/api-contract';
import { notifierStatutMessage } from '@/lib/developer/webhook';
import { refusEnvoiEnseigne } from '@/lib/developer/etat-enseigne';
import { findOrCreateDirectConversation } from '@/modules/messaging/access';
import { creerMessage, type TypeMessage } from '@/modules/messaging/envoi';
import { envoyerDepuisNumeroLie } from '@/lib/numero-lie/envoi';
import { chargeValide, LONGUEUR_MAX_CONTENU } from '@/lib/message-payload.mjs';

export const CHEMIN = '/api/v1/messages';

/**
 * POST /api/v1/messages — envoie un message à un utilisateur Alanya.
 *
 * 🔴 CETTE ROUTE REMPLACE `POST /api/v1/messages/send`, SUPPRIMÉE. Personne
 * n'avait encore intégré l'API : c'était la dernière occasion de la corriger
 * sans coûter une reprise à qui que ce soit.
 *
 * ⚠️ FORME DE L'API WHATSAPP CLOUD DE META depuis le 19/12/2026 (décision du
 * user) : `to`, `type` et un sous-objet par type (`text.body`, `image.id`…),
 * réponse `messages[].id`. Le 21/08 on l'avait quittée pour des noms
 * français ; personne ne s'en servait encore, le retour ne casse personne.
 *
 * Ce qui reste de la refonte d'août :
 * - **Un nom par champ**, et tout ce qui n'existe pas chez nous est refusé.
 * - **L'identifiant est l'identifiant**, sans préfixe.
 * - **Zod**, avec un 422 en anglais (`erreurValidation`).
 * - **La séquence d'envoi est partagée** avec la route de conversation
 *   (`creerMessage`) : blocage, messages éphémères, `lastMessageType`.
 */

/*
 * 🔴 LA FORME DE L'API WHATSAPP CLOUD DE META (19/12/2026, décision du user,
 * qui revient sur celle du 21/08) : mêmes noms, mêmes sous-objets, mêmes
 * valeurs, pour qu'une équipe qui connaît WhatsApp s'y retrouve. Ce qui
 * n'existe pas chez nous est refusé, jamais ignoré en silence :
 *  - un fichier se donne par son `id` (rendu par POST /api/v1/media) ; un
 *    `link` n'est pas accepté ;
 *  - `recipient_type` ne vaut que « individual ».
 *
 * `to` est le numéro Alanya ou le mobile de la personne.
 */
const produit = z.literal(PRODUIT).optional();
const fichier = (avecLegende: boolean) =>
  z.object({
    id: z.string().uuid(),
    ...(avecLegende ? { caption: z.string().trim().min(1).max(LONGUEUR_MAX_CONTENU).optional() } : {}),
  });

const interactifSchema = z
  .object({
    type: z.literal('button'),
    body: z.object({ text: z.string().trim().min(1).max(LONGUEUR_MAX_CONTENU) }),
    action: z.object({
      buttons: z
        .array(
          z.object({
            type: z.literal('reply'),
            reply: z.object({
              id: z.string().max(256).optional(),
              title: z
                .string()
                .trim()
                .min(1)
                .max(20)
                .refine((o) => !o.includes('[') && !o.includes(']'), {
                  message: 'A button title cannot contain square brackets',
                }),
            }),
          }),
        )
        .min(1)
        .max(3),
    }),
  });

const envoiV1Schema = z
  .object({
    messaging_product: produit,
    recipient_type: z.literal('individual').optional(),
    to: z.string().trim().min(3).max(30),
    type: z
      .enum(['text', 'image', 'video', 'audio', 'document', 'contacts', 'location', 'interactive'])
      .default('text'),
    text: z.object({ body: z.string().trim().min(1).max(LONGUEUR_MAX_CONTENU) }).optional(),
    image: fichier(true).optional(),
    video: fichier(true).optional(),
    audio: fichier(false).optional(),
    document: fichier(true)
      .extend({ filename: z.string().trim().min(1).max(200).optional() })
      .optional(),
    contacts: z
      .array(
        z.object({
          name: z.object({ formatted_name: z.string().trim().min(1).max(100) }),
          phones: z
            .array(
              z.object({
                phone: z.string().trim().min(3).max(30).optional(),
                wa_id: z.string().trim().min(3).max(30).optional(),
              }),
            )
            .max(5)
            .optional(),
        }),
      )
      .min(1)
      .max(5)
      .optional(),
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        name: z.string().trim().max(100).optional(),
        address: z.string().trim().max(200).optional(),
      })
      .optional(),
    /*
     * Boutons de réponse rapide, comme chez Meta : 1 à 3 boutons, 20 caractères
     * par libellé. Chez nous, toucher un bouton renvoie son `title` comme une
     * réponse ordinaire ; l'`id` est accepté pour la compatibilité, sans usage.
     *
     * ⚠️ UN LIBELLÉ NE PEUT PAS CONTENIR DE CROCHET : les deux clients
     * reconnaissent un bouton par `\[([^\]]+)\]`.
     */
    interactive: interactifSchema.optional(),
  })
  // Le sous-objet qui porte le message doit être celui du `type`.
  .refine((d) => d[d.type] !== undefined, (d) => ({
    message: `A message of type "${d.type}" needs a "${d.type}" object`,
    path: [d.type],
  }))
  .refine(
    (d) => d.type !== 'interactive' || composerInteractif(d).length <= LONGUEUR_MAX_CONTENU,
    { message: `Body text and buttons exceed ${LONGUEUR_MAX_CONTENU} characters`, path: ['interactive'] },
  );

type Envoi = z.infer<typeof envoiV1Schema>;

/** Le type interne d'un message. */
const TYPE_INTERNE: Record<Envoi['type'], TypeMessage> = {
  text: 'TEXT',
  image: 'IMAGE',
  video: 'VIDEO',
  audio: 'AUDIO',
  document: 'FILE',
  contacts: 'CONTACT',
  location: 'LOCATION',
  interactive: 'TEXT',
};

/**
 * Encode les boutons dans le texte, au format que les DEUX clients lisent déjà.
 *
 * 🔴 LE FORMAT EST UNE CONVENTION D'AFFICHAGE, PAS UN CHAMP. Web
 * (`chat.tsx`) et mobile (`chat_screen.dart`) cherchent tous deux
 * `\[([^\]]+)\]` dans `content`, affichent chaque occurrence en pastille
 * cliquable et la retirent du texte rendu. Un clic renvoie le libellé comme
 * message texte ordinaire.
 *
 * L'appelant n'a pas à connaître cette convention : il envoie
 * `options: ["OUI", "NON"]` et c'est nous qui composons. C'est tout l'intérêt
 * de le faire ici — le jour où les clients gagnent un vrai type de message
 * pour les boutons, l'API ne bouge pas.
 *
 * ⚠️ CONSÉQUENCE À CONNAÎTRE, indépendante de cette fonction : **tout crochet
 * dans un texte devient un bouton chez les trois clients.** « Votre commande
 * [12345] est prête » affiche un bouton « 12345 » et perd le numéro dans la
 * phrase. C'est un défaut des clients, pas de l'API — mais il vaut mieux le
 * savoir avant d'envoyer une campagne.
 */
function composerTexteAvecOptions(texte: string, options: string[]): string {
  return `${texte}\n${options.map((o) => `[${o}]`).join(' ')}`;
}

function composerInteractif(d: { interactive?: z.infer<typeof interactifSchema> }): string {
  const i = d.interactive;
  if (!i) return '';
  return composerTexteAvecOptions(i.body.text, i.action.buttons.map((b) => b.reply.title));
}

/** Le contenu stocké (texte, légende ou charge JSON) et les fichiers joints. */
function versInterne(d: Envoi): { contenu?: string; mediaIds?: string[]; nomFichier?: string } {
  switch (d.type) {
    case 'text':
      return { contenu: d.text!.body };
    case 'interactive':
      return { contenu: composerInteractif(d) };
    case 'image':
      return { contenu: d.image!.caption as string | undefined, mediaIds: [d.image!.id] };
    case 'video':
      return { contenu: d.video!.caption as string | undefined, mediaIds: [d.video!.id] };
    case 'audio':
      return { mediaIds: [d.audio!.id] };
    case 'document':
      return { contenu: d.document!.caption as string | undefined, mediaIds: [d.document!.id], nomFichier: d.document!.filename };
    case 'contacts':
      return {
        contenu: JSON.stringify({
          v: 1,
          contacts: d.contacts!.map((x) => {
            const tels = (x.phones ?? []).map((p) => p.phone).filter((p): p is string => Boolean(p));
            const alanyaId = (x.phones ?? []).find((p) => p.wa_id)?.wa_id;
            return { name: x.name.formatted_name, phones: tels, ...(alanyaId ? { alanyaId } : {}) };
          }),
        }),
      };
    case 'location': {
      const l = d.location!;
      const label = [l.name, l.address].filter(Boolean).join(', ');
      return {
        contenu: JSON.stringify({
          v: 1,
          location: { lat: l.latitude, lng: l.longitude, ...(label ? { label } : {}) },
        }),
      };
    }
  }
  return {};
}


export const PLAFOND_PAR_MINUTE = 60;

/** Le traitement de la route, partagé avec le testeur de la console (`/api/developer/essai`). */
export async function envoyer(req: NextRequest, cle: CleAuthentifiee): Promise<Response> {
  let corps: Envoi;
  try {
    corps = envoiV1Schema.parse(await req.json().catch(() => ({})));
  } catch (erreur) {
    return erreurValidation(erreur) ?? handleError(erreur);
  }
  const interne = versInterne(corps);
  const type = TYPE_INTERNE[corps.type];
  if (!chargeValide(type, interne.contenu ?? null)) {
    return fail('Invalid contacts or location object.', 422, CODE.REQUETE_INVALIDE);
  }

  const destinataire = await prisma.user.findFirst({
    where: { OR: [{ publicNumber: corps.to }, { mobile: corps.to }] },
    select: { id: true, publicNumber: true },
  });

  if (!destinataire) {
    return fail(
      `No Alanya account for number ${corps.to}.`,
      404,
      CODE.DESTINATAIRE_INTROUVABLE,
    );
  }

  // Le numéro de l'enseigne elle-même : le message atterrirait dans sa
  // conversation « Moi », que personne ne lit.
  if (destinataire.id === cle.userId) {
    return fail(
      "The recipient is the sender's own number.",
      422,
      CODE.REQUETE_INVALIDE,
    );
  }

  // L'état de l'enseigne (19/12/2026) : en attente, elle n'écrit qu'à son
  // propriétaire ; refusée ou suspendue, à personne.
  const refusEtat = await refusEnvoiEnseigne(cle.developerId, { userId: destinataire.id });
  if (refusEtat) return refusEtat;

  /*
   * ⚠️ `findOrCreateDirectConversation` et non un filtre réécrit ici.
   *
   * L'ancienne route cherchait la conversation avec
   * `participants: { every: { userId: { in: [...] } } }`. `every` est vrai pour
   * tout SOUS-ENSEMBLE : la conversation « Moi » de l'expéditeur, qui ne porte
   * qu'un participant, le satisfaisait — les envois API pouvaient donc atterrir
   * chez l'expéditeur lui-même, sans la moindre erreur.
   */
  const conversation = await findOrCreateDirectConversation(cle.userId, destinataire.id);

  // `document.filename` : le nom que verra le destinataire. Seulement sur un
  // fichier de cette enseigne (le contrôle de possession suit, dans creerMessage).
  if (!cle.lie && interne.nomFichier && interne.mediaIds?.[0]) {
    await prisma.mediaFile.updateMany({
      where: { id: interne.mediaIds[0], ownerId: cle.userId },
      data: { filename: interne.nomFichier },
    });
  }

  // Un numéro EXISTANT : le serveur écrit comme un appareil de plus du compte,
  // et chiffre quand la discussion l'est (30/12/2026).
  const envoi = cle.lie
    ? await envoyerDepuisNumeroLie({
        userId: cle.userId,
        destinataireId: destinataire.id,
        convId: conversation.id,
        type,
        contenu: interne.contenu,
        mediaId: interne.mediaIds?.[0],
        nomFichier: interne.nomFichier,
      })
    : await creerMessage({
        convId: conversation.id,
        expediteurId: cle.userId,
        type,
        content: interne.contenu,
        mediaIds: interne.mediaIds,
      });

  if (!envoi.ok) {
    if (envoi.motif === 'SANS_APPAREIL') {
      return fail('The recipient has no up-to-date device to receive this message.', 409, CODE.DESTINATAIRE_SANS_APPAREIL);
    }
    if (envoi.motif === 'FICHIER_INCONNU') {
      return fail('Unknown media, expired media, or media not uploaded with this API key.', 403, CODE.MEDIA_INTERDIT);
    }
    if (envoi.motif === 'MEDIA_ETRANGER') {
      return fail(
        'Unknown media, or media not uploaded with this API key.',
        403,
        CODE.MEDIA_INTERDIT,
      );
    }
    /*
     * Charge CONTACT / LOCATION au-delà de 500 caractères. Le texte ordinaire,
     * lui, est COUPÉ sans erreur : seule une charge JSON est refusée, parce que
     * la couper la rendrait illisible pour toujours (voir `tronqueContenu`).
     *
     * L'appelant doit pouvoir corriger — envoyer moins de contacts d'un coup —
     * donc le motif est explicite plutôt que confondu avec un blocage.
     */
    if (envoi.motif === 'CONTENU_TROP_LONG') {
      return fail(
        'Contacts or location object too long (500 characters at most).',
        422,
        CODE.REQUETE_INVALIDE,
      );
    }
    /*
     * 🔴 CONTRÔLE QUE L'API N'AVAIT PAS. Le client le fait, le WebSocket le
     * fait, la route HTTP de conversation le fait — l'API était la seule porte
     * par laquelle on pouvait écrire à quelqu'un qui vous a bloqué.
     */
    if (envoi.motif === 'BLOQUE') {
      return fail('Recipient unreachable.', 403, CODE.DESTINATAIRE_BLOQUE);
    }
    /*
     * Les autres refus (compte officiel, etc.) étaient tous rendus comme un
     * blocage, ce qui envoyait l'appelant sur une fausse piste. Le motif est
     * désormais dit tel quel.
     */
    return fail(`Message refused (${envoi.motif}).`, 409, CODE.ENVOI_REFUSE);
  }

  const message = envoi.message;

  // Notification poussée — propre à l'API : contrairement au client, personne
  // n'est à l'écran pour la déclencher. Un numéro lié s'en est déjà chargé.
  if (!cle.lie) try {
    const { sendPushToUser } = await import('@/../push.mjs');
    await sendPushToUser(prisma, destinataire.id, {
      title: 'Nouveau message Alanya',
      body: corps.type === 'text' || corps.type === 'interactive' ? (interne.contenu ?? '') : '',
      data: { convId: conversation.id, messageId: message.id, type: 'chat_message' },
    });
  } catch {
    // Ignorer si Push n'est pas configuré.
  }

  /*
   * ⚠️ Le statut est LU sur la ligne créée, pas écrit en dur.
   *
   * Les deux valeurs partaient en littéral `'ENVOYE'` — la réponse et le
   * webhook auraient continué d'annoncer « envoyé » le jour où `creerMessage`
   * poserait autre chose. `statutPublic` traduit `Message.status`, qui reste en
   * anglais en base, et la traduction n'a lieu qu'ici, à la frontière.
   */
  const statut = statutPublic(message.status);

  void notifierStatutMessage(cle.developerId, message.id, statut, destinataire.publicNumber);

  /*
   * La réponse de Meta : le contact tel que demandé et son identifiant, puis le
   * message. Comme chez Meta, elle dit que le message est accepté ; la suite
   * arrive par le webhook.
   */
  return ok(
    {
      messaging_product: PRODUIT,
      contacts: [{ input: corps.to, alanya_id: destinataire.publicNumber }],
      messages: [{ id: message.id, message_status: statut === 'sent' ? 'accepted' : statut }],
    },
    200,
  );
}
