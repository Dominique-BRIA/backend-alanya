import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { prevenir } from "@/lib/e2ee-contacts-recuperation";

/**
 * POST /api/e2ee/contacts-recuperation/invitations/:id — j'accepte (ou non)
 * d'être contact de récupération. Body `{ accepte: boolean }`.
 */
export const POST = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  let accepte: unknown;
  try {
    accepte = ((await req.json()) as { accepte?: unknown } | null)?.accepte;
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  if (typeof accepte !== "boolean") return fail("Réponse attendue", 400, "BAD_BODY");
  const ligne = await prisma.e2eeContactRecuperation.findFirst({
    where: { id, contactId: userId, etat: "invite" },
    select: { ownerId: true },
  });
  if (!ligne) return fail("Invitation introuvable ou déjà traitée", 409, "DEJA_TRAITEE");
  await prisma.e2eeContactRecuperation.update({
    where: { id },
    data: { etat: accepte ? "accepte" : "refuse", repondLe: new Date() },
  });
  // Le propriétaire voit l'état de ses contacts changer.
  await prevenir([ligne.ownerId], "invitation_repondue");
  return ok({ etat: accepte ? "accepte" : "refuse" });
});
