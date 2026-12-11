import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { SEUIL } from "@/lib/e2ee-contacts-recuperation";

/**
 * GET /api/e2ee/demandes-contacts/:id — l'appareil qui demande relit SA
 * demande. Dès qu'il y a deux accords, les parts rescellées pour sa clé
 * éphémère sont rendues ; il les assemble, puis appelle `…/fin`.
 */
export const GET = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  const d = await prisma.e2eeDemandeContacts.findFirst({
    where: { id, ownerId: userId },
    select: {
      etat: true,
      expireLe: true,
      sollicites: true,
      reponses: { select: { accord: true, indice: true, enveloppe: true } },
    },
  });
  if (!d) return fail("Demande introuvable", 404, "NOT_FOUND");
  if (d.etat === "ouverte" && d.expireLe.getTime() <= Date.now()) {
    await prisma.e2eeDemandeContacts.updateMany({ where: { id, etat: "ouverte" }, data: { etat: "expiree" } });
    return ok({ etat: "expiree", accords: 0, sollicites: d.sollicites.length });
  }
  const accords = d.reponses.filter((r) => r.accord && r.enveloppe);
  return ok({
    etat: d.etat,
    accords: accords.length,
    sollicites: d.sollicites.length,
    ...(d.etat === "ouverte" && accords.length >= SEUIL
      ? { parts: accords.map((r) => ({ indice: r.indice, enveloppe: r.enveloppe })) }
      : {}),
  });
});
