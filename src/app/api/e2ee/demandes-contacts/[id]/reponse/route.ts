import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { SEUIL, emballageValide, prevenir } from "@/lib/e2ee-contacts-recuperation";

/**
 * POST /api/e2ee/demandes-contacts/:id/reponse — un contact répond.
 * Body `{ accord: true, enveloppe }` (sa part, rescellée pour la clé éphémère
 * de l'appareil qui demande) ou `{ accord: false }`.
 *
 * 🔴 UN REFUS FERME LA DEMANDE : si un contact dit « Je refuse », on s'arrête.
 * Il compte dans la limite des refus du propriétaire, qui pourra redemander
 * plus tard — jamais de blocage définitif.
 */
export const POST = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  let corps: Record<string, unknown>;
  try {
    corps = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  const accord = corps.accord === true;
  if (accord && !emballageValide(corps.enveloppe)) return fail("Enveloppe mal formée", 400, "BAD_BODY");

  const d = await prisma.e2eeDemandeContacts.findFirst({
    where: { id, etat: "ouverte", expireLe: { gt: new Date() }, sollicites: { has: userId } },
    select: { ownerId: true, generation: true, sollicites: true, reponses: { select: { accord: true } } },
  });
  if (!d) return fail("Demande close ou introuvable", 409, "DEJA_TRAITEE");
  const ligne = await prisma.e2eeContactRecuperation.findFirst({
    where: { ownerId: d.ownerId, contactId: userId, etat: "accepte", generation: d.generation },
    select: { indice: true },
  });
  if (!ligne) return fail("Vous n'êtes plus contact de récupération", 409, "PLUS_CONTACT");
  if (d.reponses.filter((r) => r.accord).length >= SEUIL) {
    return fail("La demande a déjà ses accords", 409, "DEJA_TRAITEE");
  }

  try {
    await prisma.e2eeReponseContact.create({
      data: {
        demandeId: id,
        contactId: userId,
        accord,
        indice: ligne.indice,
        enveloppe: accord ? (corps.enveloppe as string) : null,
      },
    });
  } catch {
    return fail("Vous avez déjà répondu", 409, "DEJA_REPONDU");
  }

  if (!accord) {
    await prisma.e2eeDemandeContacts.updateMany({ where: { id, etat: "ouverte" }, data: { etat: "refusee" } });
    await prevenir([d.ownerId], "demande_contacts_traitee");
    await prevenir(d.sollicites.filter((s) => s !== userId), "demande_close");
    return ok({ etat: "refusee" });
  }
  const accords = d.reponses.filter((r) => r.accord).length + 1;
  await prevenir([d.ownerId], "demande_contacts_traitee");
  if (accords >= SEUIL) await prevenir(d.sollicites.filter((s) => s !== userId), "demande_close");
  return ok({ etat: "ouverte", accords });
});
