import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { MEMBRE_ACTIF } from "@/lib/appartenance.mjs";
import { ok } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { motifRefus } from "@/lib/e2ee-perimetre";

/**
 * LES GROUPES À CHIFFRER AU DÉMARRAGE (décision du user, 10/12/2026).
 *
 * `GET /api/e2ee/groupes-a-chiffrer` → `{ groupes: string[] }` : les groupes
 * dont je suis membre, encore en clair, et que l'on peut chiffrer TOUT DE
 * SUITE. L'application les chiffre en arrière-plan juste après l'ouverture de
 * ses clés, quelques-uns par démarrage, sans attendre qu'on ouvre le groupe.
 *
 * Mêmes conditions que `POST /api/conversations/:id/e2ee` (qui les revérifie) :
 *   · mon compte n'a pas coupé le chiffrement ;
 *   · aucun membre hors périmètre (compte officiel, enseigne, administrateur) ;
 *   · chaque membre a publié des clés.
 *
 * Le cas qu'il règle : le dernier membre sans clés ouvre enfin Alanya. Ses
 * clés se créent, puis c'est SON application qui chiffre le groupe — sans
 * que personne ait à l'ouvrir. Les plus récents d'abord, 20 au plus.
 */
export const GET = withAuth(async (_req: NextRequest, userId: string) => {
  const moi = await prisma.user.findUnique({ where: { id: userId }, select: { chiffrementActif: true } });
  if (moi && !moi.chiffrementActif) return ok({ groupes: [] });

  const lignes = await prisma.participant.findMany({
    where: { userId, ...MEMBRE_ACTIF, conv: { isGroup: true, e2eeActif: false } },
    select: {
      conv: {
        select: {
          id: true,
          isGroup: true,
          createdAt: true,
          participants: {
            where: MEMBRE_ACTIF,
            select: { userId: true, user: { select: { typeCompte: true } } },
          },
        },
      },
    },
  });
  const convs = lignes.map((l) => l.conv).filter((c) => motifRefus(c) === null);
  const membres = [...new Set(convs.flatMap((c) => c.participants.map((p) => p.userId)))];
  const avecCles = new Set(
    (
      await prisma.e2eeIdentite.findMany({
        where: { userId: { in: membres } },
        select: { userId: true },
        distinct: ["userId"],
      })
    ).map((i) => i.userId),
  );
  const groupes = convs
    .filter((c) => c.participants.every((p) => avecCles.has(p.userId)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 20)
    .map((c) => c.id);
  return ok({ groupes });
});
