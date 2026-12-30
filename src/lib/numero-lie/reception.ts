import { SessionCipher, SignalProtocolAddress } from "@privacyresearch/libsignal-protocol-typescript";
import { type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { estSensUnique } from "@/lib/compte-officiel.mjs";
import { nomAffichage } from "@/lib/display-name.mjs";
import { litContacts, litPosition } from "@/lib/message-payload.mjs";
import { deposerLivraison, tenterLivraison } from "@/lib/developer/livraisons.mjs";
import { chargeMessageMeta, contactsMeta, nonLu, positionMeta } from "@/lib/developer/webhook-entrant.mjs";
import { avertirCorrespondant } from "./avis";
import { lireCharge, type Charge } from "./charge";
import { avecAppareil, type CoffreServeur } from "./coffre";
import { ligneMediaServeur } from "./fichiers";

/**
 * CE QUE L'APPAREIL SERVEUR REÇOIT (30/12/2026).
 *
 * Il lit les messages à deux adressés au numéro lié, les remet au logiciel par
 * la file du webhook, et SUPPRIME l'enveloppe.
 *
 * 🔴 SUPPRIMÉE, ET NON MARQUÉE « REMISE » : un message que seul le serveur a lu
 * n'est pas « distribué ». Le marquer afficherait deux coches à l'expéditeur,
 * et priverait un téléphone réinstallé du renvoi qu'il peut demander
 * (`/api/e2ee/renvois` cherche une remise à N'IMPORTE quel appareil du compte).
 *
 * 🔴 JAMAIS OUVERTS : les clés de groupe (enveloppes sans message) et les
 * copies des messages que la personne écrit elle-même.
 */
const PAR_LOT = 50;

type Enveloppe = {
  id: string;
  convId: string;
  messageId: string | null;
  expediteurId: string;
  expediteurDevice: number;
  type: number;
  corps: string;
};

async function ouvrir(coffre: CoffreServeur, e: Enveloppe & { messageId: string }): Promise<Charge | null> {
  try {
    const s = new SessionCipher(coffre, new SignalProtocolAddress(e.expediteurId, e.expediteurDevice));
    const brut = Buffer.from(e.corps, "base64").toString("binary");
    const clair =
      e.type === 3 ? await s.decryptPreKeyWhisperMessage(brut, "binary") : await s.decryptWhisperMessage(brut, "binary");
    return lireCharge(new TextDecoder().decode(new Uint8Array(clair)), e.messageId);
  } catch (err) {
    console.error("[numéro lié] message illisible", e.messageId, (err as Error)?.message ?? err);
    return null;
  }
}

/** Le message au format de l'API. `null` : rien à transmettre. */
function corpsApi(m: { type: string; vueUnique: boolean }, c: Charge | null): Record<string, unknown> | null {
  if (!c) return nonLu("Unreadable message", "This message could not be read. The owner can still see it in Alanya.");
  if (c.modifie) return null;
  if (m.vueUnique) return nonLu("View-once message", "View-once messages never leave Alanya.");
  if (c.genre === "STICKER") return nonLu("Sticker", "Stickers are not available through the API.");
  if (c.genre === "CONTACT") {
    const contacts = litContacts(c.texte);
    return contacts ? contactsMeta(contacts) : null;
  }
  if (c.genre === "LOCATION") {
    const p = litPosition(c.texte);
    return p ? positionMeta(p) : null;
  }
  if (c.media) {
    if (c.media.sensible) return nonLu("Protected document", "Protected documents can only be opened in Alanya.");
    const f = { id: c.media.id, mime_type: c.media.mime };
    const legende = c.texte ? { caption: c.texte } : {};
    if (m.type === "IMAGE") return { type: "image", image: { ...f, ...legende } };
    if (m.type === "VIDEO") return { type: "video", video: { ...f, ...legende } };
    if (m.type === "AUDIO") return { type: "audio", audio: { ...f, voice: true } };
    return { type: "document", document: { ...f, filename: c.media.nom ?? "file", ...legende } };
  }
  return c.texte ? { type: "text", text: { body: c.texte } } : null;
}

async function traiter(
  coffre: CoffreServeur,
  tx: Prisma.TransactionClient,
  enseigne: { id: string; userId: string; numero: string },
  e: Enveloppe & { messageId: string },
): Promise<string | null> {
  const m = await tx.message.findUnique({
    where: { id: e.messageId },
    select: {
      type: true,
      vueUnique: true,
      deletedAt: true,
      createdAt: true,
      expiresAt: true,
      conv: { select: { isGroup: true } },
      sender: { select: { nom: true, pseudo: true, publicNumber: true, typeCompte: true } },
    },
  });
  // Les comptes à sens unique envoient les codes de sécurité : jamais transmis.
  if (!m || m.deletedAt || m.conv.isGroup || estSensUnique(m.sender.typeCompte)) return null;
  const charge = await ouvrir(coffre, e);
  const corps = corpsApi(m, charge);
  if (!corps) return null;

  if (charge?.media && corps.type !== "unsupported") {
    const connu = await tx.mediaFile.findFirst({
      where: { id: charge.media.id, ownerId: e.expediteurId, chiffre: true },
      select: { id: true },
    });
    if (connu) {
      const ligne = ligneMediaServeur(enseigne.userId, charge.media, false);
      await tx.mediaServeur.upsert({
        where: { mediaId_userId: { mediaId: ligne.mediaId, userId: ligne.userId } },
        create: ligne,
        update: { scelle: ligne.scelle, expireLe: ligne.expireLe },
      });
    }
  }

  let contexte: { from: string; id: string } | null = null;
  if (charge?.reponseA) {
    const cite = await tx.message.findFirst({
      where: { id: charge.reponseA, convId: e.convId },
      select: { id: true, sender: { select: { publicNumber: true } } },
    });
    if (cite) contexte = { from: cite.sender.publicNumber, id: cite.id };
  }
  return deposerLivraison(tx, {
    developerId: enseigne.id,
    messageId: e.messageId,
    expireLe: m.expiresAt,
    corps: JSON.stringify(
      chargeMessageMeta({
        developerId: enseigne.id,
        compteEnseigne: enseigne.userId,
        numeroEnseigne: enseigne.numero,
        auteur: m.sender.publicNumber,
        nom: nomAffichage(m.sender) ?? m.sender.publicNumber,
        messageId: e.messageId,
        creeLe: m.createdAt,
        contexte,
        corps,
      }),
    ),
  });
}

/** Relève et transmet tout ce qui attend l'appareil serveur de ce compte. */
export async function relever(userId: string): Promise<number> {
  const d = await prisma.developerAccount.findFirst({
    where: { userId, proprietaireId: userId, statut: "active" },
    select: {
      id: true,
      user: { select: { publicNumber: true } },
      webhooks: { select: { isActive: true } },
    },
  });
  if (!d) return 0;
  const enseigne = { id: d.id, userId, numero: d.user.publicNumber };
  // Sans webhook, le logiciel n'a rien demandé à recevoir : rien n'est ouvert.
  const transmettre = d.webhooks?.isActive === true;

  let total = 0;
  for (;;) {
    const lot = await avecAppareil(userId, async (coffre, tx, deviceId) => {
      const enveloppes = await tx.e2eeEnveloppe.findMany({
        where: { destinataireId: userId, destinataireDevice: deviceId },
        orderBy: { createdAt: "asc" },
        take: PAR_LOT,
        select: {
          id: true, convId: true, messageId: true, expediteurId: true, expediteurDevice: true, type: true, corps: true,
        },
      });
      const livraisons: string[] = [];
      const fils = new Set<string>();
      for (const e of enveloppes) {
        if (!transmettre || !e.messageId || e.expediteurId === userId) continue;
        const l = await traiter(coffre, tx, enseigne, { ...e, messageId: e.messageId });
        if (l) {
          livraisons.push(l);
          fils.add(e.convId);
        }
      }
      await tx.e2eeEnveloppe.deleteMany({ where: { id: { in: enveloppes.map((e) => e.id) } } });
      return { lues: enveloppes.length, livraisons, fils };
    });
    if (!lot) break;
    for (const f of lot.fils) await avertirCorrespondant(f, userId);
    await Promise.allSettled(lot.livraisons.map((l) => tenterLivraison(prisma, l)));
    total += lot.livraisons.length;
    if (lot.lues < PAR_LOT) break;
  }
  return total;
}

/**
 * Des enveloppes viennent d'être déposées : s'il y en a pour un appareil
 * serveur, il les relève. N'attend pas, ne lève pas : l'envoi de la personne ne
 * dépend jamais du logiciel d'en face.
 */
export async function releverSiConcerne(destinataires: { userId: string; deviceId: number }[]): Promise<void> {
  try {
    if (destinataires.length === 0) return;
    const appareils = await prisma.appareilServeur.findMany({
      where: { userId: { in: [...new Set(destinataires.map((d) => d.userId))] } },
      select: { userId: true, deviceId: true },
    });
    for (const a of appareils) {
      if (destinataires.some((d) => d.userId === a.userId && d.deviceId === a.deviceId)) await relever(a.userId);
    }
  } catch (e) {
    console.error("[numéro lié] relève", e);
  }
}

/** Le filet du tour de fond : ce qu'un redémarrage a laissé en attente. */
export async function releverEnAttente(): Promise<void> {
  const comptes = await prisma.$queryRaw<{ id: string }[]>`
    SELECT a."user_id"::text AS id FROM "appareil_serveur" a
     WHERE EXISTS (SELECT 1 FROM "e2ee_enveloppes" e
                    WHERE e."destinataire_id" = a."user_id" AND e."destinataire_device" = a."device_id")`;
  for (const { id } of comptes) await relever(id).catch((e) => console.error("[numéro lié] relève", id, e));
}
