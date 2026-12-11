import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { estMembreActif } from "@/lib/appartenance.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/media/:id/reprise — TRANSFERT D'UN MÉDIA CHIFFRÉ PAR RÉFÉRENCE
 * (décision du user, 11/12/2026).
 *
 * Avant, transférer une vidéo chiffrée de 100 Mo à trois discussions la
 * renvoyait trois fois en entier (déchiffrer, rechiffrer, téléverser). Ici,
 * aucun octet ne voyage : une NOUVELLE ligne, au nom de celui qui transfère,
 * désigne LE MÊME fichier chiffré déjà stocké. La clé, elle, part dans le
 * message chiffré, comme pour tout média — le serveur ne la voit jamais.
 *
 * Ce qu'on cède, et c'est assumé (choix du user, 21/11/2026) : le serveur voit
 * que le même fichier chiffré circule dans deux discussions. Il ne peut
 * toujours pas l'ouvrir.
 *
 * Refusé : média en clair (le transfert en clair a son propre chemin), vue
 * unique, message supprimé, et quiconque ne peut pas déjà lire l'original
 * (ni son propriétaire, ni membre actif de sa discussion). Le fichier n'est
 * effacé qu'avec la dernière ligne qui le désigne (`DELETE /api/media/:id`).
 */
export const POST = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return fail("Média introuvable", 404, "NOT_FOUND");
  const media = await prisma.mediaFile.findUnique({
    where: { id },
    include: { message: { select: { convId: true, vueUnique: true, deletedAt: true } } },
  });
  if (!media) return fail("Média introuvable", 404, "NOT_FOUND");
  if (!media.chiffre) return fail("Ce média n'est pas chiffré", 409, "PAS_CHIFFRE");
  if (media.message?.vueUnique) return fail("Message à vue unique : il ne se transfère pas", 403, "VUE_UNIQUE");
  if (media.message?.deletedAt) return fail("Ce message a été supprimé", 410, "SUPPRIME");
  const autorise =
    media.ownerId === userId ||
    (media.message ? await estMembreActif(prisma, media.message.convId, userId) : false);
  if (!autorise) return fail("Accès refusé", 403, "FORBIDDEN");

  const copie = await prisma.mediaFile.create({
    data: {
      ownerId: userId,
      filename: media.filename,
      mimeType: media.mimeType,
      sizeBytes: media.sizeBytes,
      url: media.url,
      thumbnailUrl: media.thumbnailUrl,
      durationMs: media.durationMs,
      espace: media.espace,
      chiffre: true,
    },
    select: { id: true },
  });
  return ok({ id: copie.id }, 201);
});
