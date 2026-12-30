import { randomUUID } from "node:crypto";
import {
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
} from "@privacyresearch/libsignal-protocol-typescript";
import { type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { TYPES_AUTORISES } from "@/lib/e2ee-perimetre";
import { annoncerMessageChiffre } from "@/lib/e2ee-annonce";
import { livrerMessagesDuLogiciel } from "@/lib/salle-temps-reel";
import { deposerEnveloppes, type EnveloppeLue } from "@/modules/e2ee/enveloppes";
import { creerMessage, type ResultatEnvoi, type TypeMessage } from "@/modules/messaging/envoi";
import { saveBuffer } from "@/modules/media/storage";
import { accorderAppareil } from "./appareil";
import { avertirCorrespondant } from "./avis";
import { ecrireCharge, type Genre } from "./charge";
import { avecAppareil, deB64, type CoffreServeur } from "./coffre";
import { ouvrirFichier, rangerChiffre, type Descripteur } from "./fichiers";

/** Au-delà de ce silence, un appareil n'est plus servi — la règle de `/api/e2ee/cles`. */
const SILENCE_MAX_MS = 30 * 86_400_000;
const APPAREILS_MAX = 20;

const vivantes = (userId: string) => ({
  userId,
  OR: [{ derniereReleve: null }, { derniereReleve: { gt: new Date(Date.now() - SILENCE_MAX_MS) } }],
});

/** Ouvre ce qui manque de sessions vers les appareils d'un compte, et rend leurs numéros. */
async function ouvrirSessions(
  coffre: CoffreServeur,
  tx: Prisma.TransactionClient,
  userId: string,
  sauf?: number,
): Promise<number[]> {
  const appareils = await tx.e2eeIdentite.findMany({
    where: { ...vivantes(userId), ...(sauf ? { deviceId: { not: sauf } } : {}) },
    take: APPAREILS_MAX,
    select: {
      id: true,
      deviceId: true,
      registrationId: true,
      cleIdentite: true,
      prekeysSignees: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const prets: number[] = [];
  for (const a of appareils) {
    const adresse = new SignalProtocolAddress(userId, a.deviceId);
    const ouverte = await new SessionCipher(coffre, adresse).hasOpenSession();
    if (!ouverte || (await coffre.cleConnue(adresse.toString())) !== a.cleIdentite) {
      const signee = a.prekeysSignees[0];
      if (!signee) continue;
      // Une pré-clé à usage unique, prise d'un seul geste : jamais servie deux fois.
      const [unique] = await tx.$queryRaw<{ keyId: number; cle: string }[]>`
        UPDATE "e2ee_prekeys_uniques" SET "consomme_le" = now()
         WHERE "id" = (SELECT "id" FROM "e2ee_prekeys_uniques"
                        WHERE "identite_id" = ${a.id}::uuid AND "consomme_le" IS NULL
                        ORDER BY "create_at" ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING "prekey_id" AS "keyId", "cle_publique" AS "cle"`;
      try {
        // La signature est vérifiée ici : une clé fabriquée lève.
        await new SessionBuilder(coffre, adresse).processPreKey({
          identityKey: deB64(a.cleIdentite),
          registrationId: a.registrationId,
          signedPreKey: {
            keyId: signee.prekeyId,
            publicKey: deB64(signee.clePublique),
            signature: deB64(signee.signature),
          },
          preKey: unique ? { keyId: unique.keyId, publicKey: deB64(unique.cle) } : undefined,
        });
      } catch (e) {
        // Un appareil aux clés abîmées ne prive pas les autres du message.
        console.error("[numéro lié] session impossible", userId, a.deviceId, e);
        continue;
      }
    }
    prets.push(a.deviceId);
  }
  return prets;
}

/** Chiffre pour le correspondant et pour les autres appareils du compte. */
async function chiffrer(moi: string, lui: string, charge: string) {
  return avecAppareil(moi, async (coffre, tx, deviceId) => {
    const octets = new TextEncoder().encode(charge);
    const enveloppes: EnveloppeLue[] = [];
    let chezLui = 0;
    for (const [userId, sauf] of [
      [lui, undefined],
      [moi, deviceId],
    ] as const) {
      for (const d of await ouvrirSessions(coffre, tx, userId, sauf)) {
        const m = await new SessionCipher(coffre, new SignalProtocolAddress(userId, d)).encrypt(
          octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer,
        );
        enveloppes.push({
          destinataireId: userId,
          destinataireDevice: d,
          type: m.type,
          corps: Buffer.from(m.body ?? "", "binary").toString("base64"),
        });
        if (userId === lui) chezLui++;
      }
    }
    return { deviceId, enveloppes, chezLui };
  });
}

/**
 * Le fil doit-il partir chiffré ? S'il ne l'est pas encore et que les deux
 * comptes le peuvent, il le devient — ce que fait déjà l'application quand on
 * ouvre la discussion.
 */
async function filChiffre(convId: string, moi: string, lui: string): Promise<boolean> {
  const conv = await prisma.conversation.findUnique({ where: { id: convId }, select: { e2eeActif: true } });
  if (conv?.e2eeActif) return true;
  const [comptes, appareil] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [moi, lui] } }, select: { typeCompte: true, chiffrementActif: true } }),
    prisma.e2eeIdentite.findFirst({ where: vivantes(lui), select: { id: true } }),
  ]);
  const possible =
    !!appareil && comptes.length === 2 && comptes.every((c) => TYPES_AUTORISES.includes(c.typeCompte) && c.chiffrementActif);
  if (possible) await prisma.conversation.update({ where: { id: convId }, data: { e2eeActif: true } });
  return possible;
}

export type ResultatNumeroLie = ResultatEnvoi | { ok: false; motif: "SANS_APPAREIL" | "FICHIER_INCONNU" };

/**
 * Envoie un message AU NOM D'UN NUMÉRO EXISTANT.
 *
 * Dans un fil chiffré, le serveur chiffre lui-même : le texte n'est jamais
 * écrit en base. Les autres appareils du compte en reçoivent une copie, comme
 * pour un message écrit sur un second téléphone.
 */
export async function envoyerDepuisNumeroLie(o: {
  userId: string;
  destinataireId: string;
  convId: string;
  type: TypeMessage;
  contenu?: string;
  mediaId?: string;
  nomFichier?: string;
}): Promise<ResultatNumeroLie> {
  const { userId, destinataireId, convId, type } = o;
  if (!(await accorderAppareil(userId))) return { ok: false, motif: "SANS_APPAREIL" };

  const source = o.mediaId ? await ouvrirFichier(userId, o.mediaId) : null;
  if (o.mediaId && !source?.televerse) return { ok: false, motif: "FICHIER_INCONNU" };
  const nom = o.nomFichier ?? source?.nom ?? "fichier";

  if (!(await filChiffre(convId, userId, destinataireId))) {
    // Un correspondant qui ne chiffre pas (compte sans application à jour).
    let mediaIds: string[] | undefined;
    if (source) {
      const { relativeUrl } = await saveBuffer(source.octets, nom, source.mime);
      const m = await prisma.mediaFile.create({
        data: {
          ownerId: userId,
          filename: nom,
          mimeType: source.mime,
          sizeBytes: source.octets.length,
          url: relativeUrl,
          durationMs: source.dureeMs ?? null,
        },
        select: { id: true },
      });
      mediaIds = [m.id];
    }
    const r = await creerMessage({ convId, expediteurId: userId, type, content: o.contenu, mediaIds });
    if (!r.ok) return r;
    await avertirCorrespondant(convId, userId);
    await livrerMessagesDuLogiciel([r.message.id]);
    return r;
  }

  // Un fichier par message, avec sa clé : effacer l'un ne prive pas l'autre.
  const media: Descripteur | undefined = source
    ? await rangerChiffre(userId, source.octets, { nom, mime: source.mime, dureeMs: source.dureeMs })
    : undefined;
  const id = randomUUID();
  const genre: Genre | undefined = type === "CONTACT" || type === "LOCATION" ? type : undefined;
  const c = await chiffrer(userId, destinataireId, ecrireCharge(id, o.contenu ?? "", media, genre));
  if (!c || c.chezLui === 0) return { ok: false, motif: "SANS_APPAREIL" };

  const r = await creerMessage({
    convId,
    expediteurId: userId,
    type,
    chiffre: true,
    id,
    ...(media ? { mediaIds: [media.id] } : {}),
  });
  if (!r.ok) return r;
  await deposerEnveloppes({
    convId,
    expediteurId: userId,
    expediteurDevice: c.deviceId,
    messageId: id,
    lues: c.enveloppes,
  });
  await avertirCorrespondant(convId, userId);
  await annoncerMessageChiffre({
    convId,
    expediteurId: userId,
    messageId: id,
    personnes: c.enveloppes.map((e) => e.destinataireId),
  });
  return r;
}
