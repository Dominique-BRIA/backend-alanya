import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import {
  NOMBRE_CONTACTS,
  SEUIL,
  emballageValide,
  nomAffiche,
  prevenir,
} from "@/lib/e2ee-contacts-recuperation";

/**
 * GET /api/e2ee/contacts-recuperation — MES contacts de récupération, leur
 * réponse, et si la récupération par contacts est active (deux accords).
 */
export const GET = withAuth(async (_req: NextRequest, userId: string) => {
  const lignes = await prisma.e2eeContactRecuperation.findMany({
    where: { ownerId: userId },
    select: {
      contactId: true,
      indice: true,
      etat: true,
      generation: true,
      contact: { select: { nom: true, pseudo: true, avatarUrl: true } },
    },
    orderBy: { indice: "asc" },
  });
  const acceptes = lignes.filter((l) => l.etat === "accepte").length;
  return ok({
    generation: lignes[0]?.generation ?? 0,
    actif: acceptes >= SEUIL,
    contacts: lignes.map((l) => ({
      contactId: l.contactId,
      indice: l.indice,
      etat: l.etat,
      nom: nomAffiche(l.contact),
      avatarUrl: l.contact.avatarUrl ?? null,
    })),
  });
});

/**
 * PUT /api/e2ee/contacts-recuperation — confie (ou reconfie) les trois parts.
 * Body `{ generation, parts: [{ contactId, indice, part, versionCompte }] }`.
 *
 * 🔴 LA SERRURE « CONTACTS » EST POSÉE AVANT, par le client, avec le même
 * secret : sans elle, ces parts ne rouvriraient rien. On la vérifie ici.
 *
 * ⚠️ UN NOUVEAU PARTAGE REMPLACE L'ANCIEN EN ENTIER, et la serrure a été
 * remplacée avec lui : les parts d'avant n'ouvrent plus rien. Un contact qui
 * avait déjà accepté le reste (sa nouvelle part arrive en silence) ; un nouveau
 * est invité. Une demande en cours est annulée — deux générations ne se
 * mélangent jamais.
 */
export const PUT = withAuth(async (req: NextRequest, userId: string) => {
  let corps: Record<string, unknown>;
  try {
    corps = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  const generation = Number(corps.generation);
  const parts = Array.isArray(corps.parts) ? (corps.parts as Record<string, unknown>[]) : [];
  if (!Number.isInteger(generation) || generation < 1) return fail("Génération invalide", 400, "BAD_BODY");
  if (parts.length !== NOMBRE_CONTACTS) return fail("Il faut exactement trois contacts", 400, "BAD_BODY");

  const ids = parts.map((p) => String(p.contactId ?? ""));
  const indices = parts.map((p) => Number(p.indice));
  if (new Set(ids).size !== NOMBRE_CONTACTS || ids.includes(userId)) {
    return fail("Trois contacts différents, et pas soi-même", 400, "BAD_BODY");
  }
  if ([...indices].sort().join() !== "1,2,3") return fail("Indices invalides", 400, "BAD_BODY");
  if (!parts.every((p) => emballageValide(p.part))) return fail("Part mal formée", 400, "BAD_BODY");

  const [serrure, cles, avant, moi] = await Promise.all([
    prisma.e2eeSerrure.count({ where: { userId, type: "contacts" } }),
    prisma.e2eeCleCompte.findMany({ where: { userId: { in: ids } }, select: { userId: true, version: true } }),
    prisma.e2eeContactRecuperation.findMany({
      where: { ownerId: userId },
      select: { contactId: true, etat: true, generation: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { nom: true, pseudo: true } }),
  ]);
  if (serrure === 0) return fail("La serrure « contacts » manque", 409, "SANS_SERRURE");
  const versions = new Map(cles.map((c) => [c.userId, c.version]));
  for (const p of parts) {
    if (versions.get(String(p.contactId)) !== Number(p.versionCompte)) {
      return fail("Ce contact n'a pas (ou plus) cette clé de compte", 409, "CLE_COMPTE");
    }
  }
  const generationAvant = avant[0]?.generation ?? 0;
  if (generation <= generationAvant) return fail("Génération périmée", 409, "GENERATION");

  const dejaAcceptes = new Set(avant.filter((a) => a.etat === "accepte").map((a) => a.contactId));
  const ouvertes = await prisma.e2eeDemandeContacts.findMany({
    where: { ownerId: userId, etat: "ouverte" },
    select: { sollicites: true },
  });
  await prisma.$transaction([
    prisma.e2eeContactRecuperation.deleteMany({ where: { ownerId: userId } }),
    prisma.e2eeContactRecuperation.createMany({
      data: parts.map((p) => ({
        ownerId: userId,
        contactId: String(p.contactId),
        generation,
        indice: Number(p.indice),
        part: String(p.part),
        versionCompte: Number(p.versionCompte),
        etat: dejaAcceptes.has(String(p.contactId)) ? "accepte" : "invite",
      })),
    }),
    prisma.e2eeDemandeContacts.updateMany({
      where: { ownerId: userId, etat: "ouverte" },
      data: { etat: "annulee" },
    }),
  ]);

  const invites = ids.filter((id) => !dejaAcceptes.has(id));
  await prevenir(invites, "invitation", { quoi: "invitation", nom: nomAffiche(moi) });
  // Les contacts d'une demande annulée : leur carte se referme.
  await prevenir([...new Set(ouvertes.flatMap((o) => o.sollicites))], "demande_close");
  return ok({ generation, invites: invites.length });
});

/**
 * DELETE /api/e2ee/contacts-recuperation — plus de contacts de récupération :
 * les parts et la serrure « contacts » disparaissent ensemble.
 */
export const DELETE = withAuth(async (_req: NextRequest, userId: string) => {
  const ouvertes = await prisma.e2eeDemandeContacts.findMany({
    where: { ownerId: userId, etat: "ouverte" },
    select: { sollicites: true },
  });
  await prisma.$transaction([
    prisma.e2eeContactRecuperation.deleteMany({ where: { ownerId: userId } }),
    prisma.e2eeSerrure.deleteMany({ where: { userId, type: "contacts" } }),
    prisma.e2eeDemandeContacts.updateMany({
      where: { ownerId: userId, etat: "ouverte" },
      data: { etat: "annulee" },
    }),
  ]);
  await prevenir([...new Set(ouvertes.flatMap((o) => o.sollicites))], "demande_close");
  return ok({ retire: true });
});
