import { prisma } from "@/lib/prisma";
import { codeRecuperationCorrect } from "@/lib/id-recuperation";

/**
 * Le compte que désignent ENSEMBLE ce code de récupération et cet Alanya ID —
 * ou `null` (28/11/2026). On cherche par l'Alanya ID, puis on compare le code
 * à l'empreinte : le code ne se cherche plus en clair dans la base.
 */
export async function trouverParCode(code: string, publicNumber: string): Promise<{ id: string } | null> {
  const compte = await prisma.user.findUnique({
    where: { publicNumber },
    select: { id: true, idRecuperation: true, idRecuperationEmpreinte: true },
  });
  if (!compte) return null;
  return (await codeRecuperationCorrect(code, compte)) ? { id: compte.id } : null;
}
