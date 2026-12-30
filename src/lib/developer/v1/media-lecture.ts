import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fail } from "@/lib/http";
import type { CleAuthentifiee } from "@/lib/developer/authentifier";
import { CODE } from "@/lib/developer/api-contract";
import {
  adressePublique,
  getSignedDownloadUrl,
  readStored,
  useCloudStorage as stockageNuage,
} from "@/modules/media/storage";
import { ouvrirFichier } from "@/lib/numero-lie/fichiers";

export const CHEMIN_LECTURE = "/api/v1/media/{id}";
export const PLAFOND_LECTURE_PAR_MINUTE = 120;

/**
 * GET /api/v1/media/{id} — télécharge un fichier REÇU par l'enseigne
 * (19/12/2026).
 *
 * Le webhook annonce une photo, un vocal ou un document par son seul
 * identifiant, comme Meta. L'enseigne le télécharge ici avec sa clé. Elle n'a
 * accès qu'à ses propres fichiers et à ceux des conversations de son compte :
 * même règle que `/api/media/:id` pour un utilisateur.
 *
 * Refusés : un fichier chiffré de bout en bout (illisible par le serveur) et
 * un message « à vue unique » (il ne doit pas sortir d'Alanya).
 */
export async function telecharger(id: string, cle: CleAuthentifiee): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Unknown media.", 404, CODE.MEDIA_INTROUVABLE);

  const media = await prisma.mediaFile.findUnique({
    where: { id },
    select: {
      id: true,
      ownerId: true,
      url: true,
      espace: true,
      filename: true,
      mimeType: true,
      sizeBytes: true,
      chiffre: true,
      message: { select: { vueUnique: true, conv: { select: { participants: { select: { userId: true } } } } } },
    },
  });
  const permis =
    media &&
    (media.ownerId === cle.userId || (media.message?.conv.participants.some((p) => p.userId === cle.userId) ?? false));
  // Même réponse pour « n'existe pas » et « pas à vous » : l'identifiant d'un
  // autre ne doit rien révéler.
  if (!media || !permis) return fail("Unknown media.", 404, CODE.MEDIA_INTROUVABLE);
  if (media.chiffre && cle.lie && !media.message?.vueUnique) {
    // Un numéro lié : la clé de ce fichier est arrivée avec son message.
    const f = await ouvrirFichier(cle.userId, id).catch((e) => {
      console.error("[v1 media] fichier chiffré illisible", id, e);
      return null;
    });
    if (!f) return fail("The file is no longer available.", 410, CODE.MEDIA_INTROUVABLE);
    return new Response(new Uint8Array(f.octets), {
      status: 200,
      headers: {
        "Content-Type": f.mime || "application/octet-stream",
        "Content-Length": String(f.octets.length),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.nom || `file-${id}`)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (media.chiffre) return fail("This media is end-to-end encrypted and cannot be downloaded.", 403, CODE.MEDIA_INTERDIT);
  if (media.message?.vueUnique) return fail("View-once media cannot be downloaded.", 403, CODE.MEDIA_INTERDIT);

  const nom = encodeURIComponent(media.filename || `file-${media.id}`);

  if (/^https?:\/\//i.test(media.url)) return NextResponse.redirect(media.url, 302);
  const ouverte = adressePublique(media.url, media.espace);
  if (ouverte) return NextResponse.redirect(ouverte, 302);
  if (stockageNuage()) {
    const signee = await getSignedDownloadUrl(media.url, {
      responseContentDisposition: `attachment; filename*=UTF-8''${nom}`,
    });
    if (!signee) return fail("The file is temporarily unavailable.", 502, CODE.ERREUR_INTERNE);
    return NextResponse.redirect(signee, 302);
  }

  try {
    const octets = await readStored(media.url, media.espace);
    return new Response(new Uint8Array(octets), {
      status: 200,
      headers: {
        "Content-Type": media.mimeType || "application/octet-stream",
        "Content-Length": String(media.sizeBytes),
        "Content-Disposition": `attachment; filename*=UTF-8''${nom}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail("The file is no longer available.", 410, CODE.MEDIA_INTROUVABLE);
  }
}
