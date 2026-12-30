import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { desceller, sceller } from "@/lib/developer/scelle.mjs";
import { effacerDefinitivement, readStored, saveBuffer } from "@/modules/media/storage";

/**
 * LES FICHIERS D'UN NUMÉRO LIÉ (30/12/2026).
 *
 * Même format que les applications (web `e2ee-media.ts`, mobile
 * `e2ee_media.dart`) : blocs de 64 Kio en AES-256-GCM, le nonce porte l'indice
 * du bloc et le drapeau « dernier ». La clé du fichier voyage dans le message
 * chiffré ; ici, elle est scellée dans `media_serveur`, le temps que le
 * logiciel télécharge ou envoie le fichier.
 */
export interface Descripteur {
  id: string;
  cle: string;
  empreinte: string;
  taille: number;
  mime: string;
  nom?: string;
  dureeMs?: number;
}

const BLOC = 64 * 1024;
const TAG = 16;
const MIME_CHIFFRE = "application/octet-stream";
/** Combien de temps un fichier reste utilisable par le logiciel, comme chez Meta. */
const JOURS_FICHIER = 30;

function nonce(i: number, dernier: boolean): Buffer {
  const n = Buffer.alloc(12);
  n.writeUInt32BE(i, 7);
  n[11] = dernier ? 1 : 0;
  return n;
}

export function chiffrerOctets(clair: Buffer): { chiffre: Buffer; cle: string; empreinte: string } {
  const cle = randomBytes(32);
  const nb = Math.max(1, Math.ceil(clair.length / BLOC));
  const morceaux: Buffer[] = [];
  for (let i = 0; i < nb; i++) {
    const c = createCipheriv("aes-256-gcm", cle, nonce(i, i === nb - 1));
    morceaux.push(c.update(clair.subarray(i * BLOC, (i + 1) * BLOC)), c.final(), c.getAuthTag());
  }
  const chiffre = Buffer.concat(morceaux);
  return { chiffre, cle: cle.toString("base64"), empreinte: createHash("sha256").update(chiffre).digest("base64") };
}

export function dechiffrerOctets(chiffre: Buffer, d: Pick<Descripteur, "cle" | "empreinte" | "taille">): Buffer {
  if (createHash("sha256").update(chiffre).digest("base64") !== d.empreinte) {
    throw new Error("fichier remplacé ou abîmé");
  }
  const cle = Buffer.from(d.cle, "base64");
  const pas = BLOC + TAG;
  const nb = Math.ceil(chiffre.length / pas);
  const morceaux: Buffer[] = [];
  for (let i = 0; i < nb; i++) {
    const bloc = chiffre.subarray(i * pas, (i + 1) * pas);
    const dc = createDecipheriv("aes-256-gcm", cle, nonce(i, i === nb - 1));
    dc.setAuthTag(bloc.subarray(bloc.length - TAG));
    morceaux.push(dc.update(bloc.subarray(0, bloc.length - TAG)), dc.final());
  }
  const clair = Buffer.concat(morceaux);
  if (clair.length !== d.taille) throw new Error("taille différente de celle annoncée");
  return clair;
}

const contexte = (userId: string, mediaId: string) => `media:${userId}:${mediaId}`;
export const expirationFichier = () => new Date(Date.now() + JOURS_FICHIER * 86_400_000);

/** Ce qu'il faut écrire dans `media_serveur` pour ce fichier. */
export function ligneMediaServeur(userId: string, d: Descripteur, televerse: boolean) {
  return {
    mediaId: d.id,
    userId,
    televerse,
    expireLe: expirationFichier(),
    scelle: new Uint8Array(sceller(JSON.stringify(d), contexte(userId, d.id))),
  };
}

export async function descripteurDe(userId: string, mediaId: string): Promise<(Descripteur & { televerse: boolean }) | null> {
  const l = await prisma.mediaServeur.findUnique({
    where: { mediaId_userId: { mediaId, userId } },
    select: { scelle: true, expireLe: true, televerse: true },
  });
  if (!l || l.expireLe.getTime() <= Date.now()) return null;
  return { ...(JSON.parse(desceller(l.scelle, contexte(userId, mediaId))) as Descripteur), televerse: l.televerse };
}

/** Chiffre et range un fichier ; rend de quoi le relire. */
export async function rangerChiffre(
  userId: string,
  clair: Buffer,
  o: { nom: string; mime: string; dureeMs?: number | null },
): Promise<Descripteur> {
  const f = chiffrerOctets(clair);
  const { relativeUrl } = await saveBuffer(f.chiffre, "chiffre.bin", MIME_CHIFFRE);
  const media = await prisma.mediaFile.create({
    data: {
      ownerId: userId,
      filename: "chiffre.bin",
      mimeType: MIME_CHIFFRE,
      sizeBytes: f.chiffre.length,
      url: relativeUrl,
      chiffre: true,
    },
    select: { id: true },
  });
  return {
    id: media.id,
    cle: f.cle,
    empreinte: f.empreinte,
    taille: clair.length,
    mime: o.mime,
    nom: o.nom,
    ...(o.dureeMs ? { dureeMs: o.dureeMs } : {}),
  };
}

/** Le contenu en clair d'un fichier que ce compte peut lire. `null` : inconnu ou expiré. */
export async function ouvrirFichier(userId: string, mediaId: string) {
  const d = await descripteurDe(userId, mediaId);
  if (!d) return null;
  const media = await prisma.mediaFile.findUnique({ where: { id: mediaId }, select: { url: true, espace: true } });
  if (!media) return null;
  return { ...d, octets: dechiffrerOctets(await readStored(media.url, media.espace), d) };
}

/** Efface les fichiers téléversés par un logiciel et les clés arrivées à terme. */
export async function purgerFichiers(): Promise<void> {
  const expires = await prisma.mediaServeur.findMany({
    where: { expireLe: { lte: new Date() } },
    take: 200,
    select: { mediaId: true, userId: true, televerse: true, media: { select: { url: true, espace: true } } },
  });
  for (const l of expires) {
    if (l.televerse) {
      await effacerDefinitivement(l.media.url, l.media.espace);
      await prisma.mediaFile.deleteMany({ where: { id: l.mediaId } });
    } else {
      await prisma.mediaServeur.deleteMany({ where: { mediaId: l.mediaId, userId: l.userId } });
    }
  }
}
