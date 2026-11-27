import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";

/**
 * PUT /api/e2ee/controle — pose le bloc de contrôle de la sauvegarde
 * (27/11/2026). Body `{ controle }` : un texte connu, chiffré par la clé
 * maîtresse, en base64.
 *
 * 🔴 POSÉ UNE SEULE FOIS. Le premier appareil qui a prouvé sa clé le dépose ;
 * les suivants s'y mesurent. Le laisser réécrire permettrait à un appareil
 * resté sur une ANCIENNE clé de se déclarer bon — exactement ce que le bloc
 * doit empêcher. Il disparaît avec la sauvegarde (`DELETE /api/e2ee/archive`).
 */
export const PUT = withAuth(async (req: NextRequest, userId: string) => {
  let corps: unknown;
  try {
    corps = await req.json();
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  const controle = (corps as { controle?: unknown } | null)?.controle;
  if (typeof controle !== "string" || controle.length < 20 || controle.length > 128) {
    return fail("Bloc de contrôle mal formé", 400, "BAD_BODY");
  }
  const serrures = await prisma.e2eeSerrure.count({ where: { userId } });
  if (serrures === 0) return fail("Aucune sauvegarde sur ce compte", 409, "SANS_SAUVEGARDE");

  const { count } = await prisma.user.updateMany({
    where: { id: userId, e2eeControleArchive: null },
    data: { e2eeControleArchive: controle },
  });
  return ok({ pose: count > 0 });
});
