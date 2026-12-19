import { createHmac } from "node:crypto";
import { verifierUrlWebhook } from "./url-webhook.mjs";
import { litContacts, litPosition } from "../message-payload.mjs";
import { nomAffichage } from "../display-name.mjs";

/**
 * LES RÉPONSES REÇUES PAR UNE ENSEIGNE, ENVOYÉES À SON WEBHOOK (19/12/2026).
 *
 * Quand quelqu'un écrit au compte d'une enseigne (depuis le téléphone, le web
 * ou un transfert), le serveur de l'enseigne reçoit le message sur son
 * webhook, au format de Meta : `entry[].changes[].value.messages[]`, avec
 * `contacts[]` (le nom et le numéro de l'auteur).
 *
 * En JavaScript et non en TypeScript : le serveur temps réel (`ws-server.mjs`),
 * par où passent la plupart des messages, ne charge que du `.mjs`. L'API
 * (`creerMessage`, le transfert) l'appelle aussi : une seule traduction.
 *
 * Types rendus :
 *   text          le texte ;
 *   interactive   un clic sur un bouton (`button_reply`) : le client renvoie
 *                 le LIBELLÉ du bouton comme texte, l'identifiant rendu est
 *                 donc ce libellé ;
 *   image, video, audio, document   l'identifiant du fichier, à télécharger
 *                 par `GET /api/v1/media/{id}` avec la clé de l'enseigne ;
 *   contacts, location  la fiche ou la position, au format de l'envoi ;
 *   unsupported   un message chiffré de bout en bout, un sticker, un fichier
 *                 chiffré : le serveur ne peut pas (ou ne doit pas) le lire.
 *
 * Ne lève jamais, et ne retarde pas l'envoi : l'appelant l'invoque avec `void`.
 */

const DELAI_ENVOI_MS = 5_000;
const ENTETE_SIGNATURE = "X-Alanya-Signature";
const PRODUIT = "alanya";

/*
 * Les comptes d'enseigne, en mémoire, rafraîchis toutes les 60 secondes.
 * Chaque message envoyé sur Alanya passe ici : la question « le destinataire
 * est-il une enseigne ? » ne doit pas coûter une requête à chaque fois. Une
 * enseigne toute neuve reçoit ses réponses au plus une minute après sa création.
 */
const DUREE_CACHE_MS = 60_000;
/** @type {{ lu: number, parCompte: Map<string, string> } | null} */
let cache = null;
/** @type {Promise<Map<string, string>> | null} */
let enCours = null;

/** @returns {Promise<Map<string, string>>} userId du compte → developerId */
async function enseignesParCompte(prisma) {
  if (cache && Date.now() - cache.lu < DUREE_CACHE_MS) return cache.parCompte;
  if (!enCours) {
    enCours = prisma.developerAccount
      .findMany({ select: { id: true, userId: true } })
      .then((lignes) => {
        const parCompte = new Map(lignes.map((l) => [l.userId, l.id]));
        cache = { lu: Date.now(), parCompte };
        return parCompte;
      })
      .finally(() => {
        enCours = null;
      });
  }
  return enCours;
}

const unixTexte = (d) => String(Math.floor(new Date(d).getTime() / 1000));
const BOUTON = /\[([^\]]+)\]/g;

function nonLu(titre, details) {
  return {
    type: "unsupported",
    errors: [{ code: "UNSUPPORTED_MESSAGE", title: titre, error_data: { details } }],
  };
}

/** Le corps propre au type, au format de Meta. */
async function corpsDuMessage(prisma, m, conv, numeroEnseigne, enseigneUserId) {
  if (conv.e2eeActif) {
    return nonLu("Encrypted message", "This message is end-to-end encrypted and cannot be read by the server.");
  }
  switch (m.type) {
    case "TEXT": {
      if (!m.content) {
        return nonLu("Encrypted message", "This message is end-to-end encrypted and cannot be read by the server.");
      }
      /*
       * Un clic sur un bouton : le client envoie le libellé tel quel. On le
       * reconnaît en le comparant aux boutons du DERNIER message de l'enseigne
       * dans la conversation, comme Meta rattache la réponse à son message.
       */
      const dernier = await prisma.message.findFirst({
        where: { convId: m.convId, senderId: enseigneUserId, createdAt: { lte: m.createdAt }, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, content: true },
      });
      const texte = m.content.trim();
      const titres = dernier?.content ? [...dernier.content.matchAll(BOUTON)].map((x) => x[1]) : [];
      if (titres.includes(texte)) {
        return {
          type: "interactive",
          context: { from: numeroEnseigne, id: dernier.id },
          interactive: { type: "button_reply", button_reply: { id: texte, title: texte } },
        };
      }
      return { type: "text", text: { body: m.content } };
    }
    case "IMAGE":
    case "VIDEO":
    case "AUDIO":
    case "FILE": {
      const f = m.media[0];
      if (!f) return null;
      if (f.chiffre) {
        return nonLu("Encrypted media", "This file is end-to-end encrypted and cannot be read by the server.");
      }
      const legende = m.content ? { caption: m.content } : {};
      if (m.type === "IMAGE") return { type: "image", image: { id: f.id, mime_type: f.mimeType, ...legende } };
      if (m.type === "VIDEO") return { type: "video", video: { id: f.id, mime_type: f.mimeType, ...legende } };
      if (m.type === "AUDIO") return { type: "audio", audio: { id: f.id, mime_type: f.mimeType, voice: true } };
      return { type: "document", document: { id: f.id, mime_type: f.mimeType, filename: f.filename, ...legende } };
    }
    case "CONTACT": {
      const contacts = litContacts(m.content);
      if (!contacts) return null;
      return {
        type: "contacts",
        contacts: contacts.map((c) => ({
          name: { formatted_name: c.name ?? c.phones[0] ?? "" },
          phones: c.phones.map((p, i) => ({ phone: p, ...(i === 0 && c.alanyaId ? { wa_id: c.alanyaId } : {}) })),
        })),
      };
    }
    case "LOCATION": {
      const p = litPosition(m.content);
      if (!p) return null;
      return { type: "location", location: { latitude: p.lat, longitude: p.lng, ...(p.label ? { name: p.label } : {}) } };
    }
    case "STICKER":
      return nonLu("Sticker", "Stickers are not available through the API.");
    default:
      return null; // SYSTEM et le reste : rien à transmettre
  }
}

function signer(corps, secret) {
  return `sha256=${createHmac("sha256", secret).update(corps, "utf8").digest("hex")}`;
}

/**
 * Transmet au webhook de l'enseigne destinataire un message qui vient d'être
 * créé. Sans effet si le destinataire n'est pas une enseigne, s'il s'agit d'un
 * groupe, ou si l'enseigne n'a pas de webhook actif.
 *
 * @param {import("@prisma/client").PrismaClient} prisma
 * @param {string} messageId
 */
export async function notifierMessageEntrant(prisma, messageId) {
  try {
    const enseignes = await enseignesParCompte(prisma);
    if (enseignes.size === 0) return;

    const m = await prisma.message.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        convId: true,
        senderId: true,
        type: true,
        content: true,
        createdAt: true,
        replyTo: { select: { id: true, sender: { select: { publicNumber: true } } } },
        media: { select: { id: true, mimeType: true, filename: true, chiffre: true }, orderBy: { createdAt: "asc" } },
        sender: { select: { nom: true, pseudo: true, publicNumber: true } },
        conv: { select: { isGroup: true, e2eeActif: true, participants: { select: { userId: true } } } },
      },
    });
    if (!m || m.conv.isGroup) return;

    // L'enseigne destinataire : un participant de la conversation directe qui
    // n'est pas l'auteur. Une enseigne qui s'écrit à elle-même ne se notifie pas.
    const compteEnseigne = m.conv.participants.map((p) => p.userId).find((u) => u !== m.senderId && enseignes.has(u));
    if (!compteEnseigne) return;
    const developerId = enseignes.get(compteEnseigne);

    const webhook = await prisma.developerWebhook.findFirst({ where: { developerId, isActive: true } });
    if (!webhook?.url) return;

    const enseigne = await prisma.user.findUnique({ where: { id: compteEnseigne }, select: { publicNumber: true } });
    const numeroEnseigne = enseigne?.publicNumber ?? null;

    const corpsType = await corpsDuMessage(prisma, m, m.conv, numeroEnseigne, compteEnseigne);
    if (!corpsType) return;

    const auteur = m.sender.publicNumber;
    const message = {
      from: auteur,
      id: m.id,
      timestamp: unixTexte(m.createdAt),
      ...(m.replyTo && !corpsType.context ? { context: { from: m.replyTo.sender.publicNumber, id: m.replyTo.id } } : {}),
      ...corpsType,
    };

    const charge = {
      object: "alanya_business_account",
      entry: [
        {
          id: developerId,
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: PRODUIT,
                metadata: { display_phone_number: numeroEnseigne, phone_number_id: compteEnseigne },
                contacts: [{ profile: { name: nomAffichage(m.sender) ?? auteur }, alanya_id: auteur }],
                messages: [message],
              },
            },
          ],
        },
      ],
    };

    // Même règle que les statuts (`webhook.ts`) : sérialisé UNE fois, signé,
    // adresse contrôlée à chaque envoi, pas de redirection, délai maximal.
    const corps = JSON.stringify(charge);
    const entetes = { "Content-Type": "application/json" };
    if (webhook.secretKey) entetes[ENTETE_SIGNATURE] = signer(corps, webhook.secretKey);

    const verdict = await verifierUrlWebhook(webhook.url);
    if (!verdict.ok) return;

    await fetch(verdict.url, {
      method: "POST",
      headers: entetes,
      body: corps,
      redirect: "manual",
      signal: AbortSignal.timeout(DELAI_ENVOI_MS),
    }).catch(() => {});
  } catch (err) {
    console.error("[webhook entrant]", messageId, err);
  }
}

/** Pour les essais : oublie le cache des enseignes. */
export function oublierCacheEnseignes() {
  cache = null;
}
