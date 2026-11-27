import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { clePubliqueValide } from "@/lib/e2ee-demandes-cle";
import {
  SEUIL,
  lireReglagesContacts,
  motifRefusDemande,
  nomAffiche,
  prevenir,
} from "@/lib/e2ee-contacts-recuperation";

/**
 * POST /api/e2ee/demandes-contacts — depuis un appareil où la sauvegarde reste
 * fermée, demander l'aide de ses contacts de récupération (27/11/2026).
 * Body `{ appareil, clePublique }`.
 *
 * Limites (console, `sauvegarde.contacts`) : une demande ouverte à la fois, un
 * nombre de demandes et de refus par période, un nombre de sollicitations par
 * contact. Jamais de blocage définitif : la réponse dit jusqu'à quand attendre.
 */
export const POST = withAuth(async (req: NextRequest, userId: string) => {
  let corps: Record<string, unknown>;
  try {
    corps = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  const appareil = typeof corps.appareil === "string" ? corps.appareil.trim() : "";
  if (!appareil || appareil.length > 64) return fail("Appareil requis", 400, "BAD_BODY");
  if (!clePubliqueValide(corps.clePublique)) return fail("Clé publique invalide", 400, "BAD_BODY");

  const reglages = await lireReglagesContacts();
  const maintenant = new Date();
  const debut = new Date(maintenant.getTime() - reglages.periodeJours * 24 * 3600 * 1000);

  // Les demandes expirées se ferment au passage.
  await prisma.e2eeDemandeContacts.updateMany({
    where: { ownerId: userId, etat: "ouverte", expireLe: { lte: maintenant } },
    data: { etat: "expiree" },
  });

  const [contacts, ouvertes, recentes, moi] = await Promise.all([
    prisma.e2eeContactRecuperation.findMany({
      where: { ownerId: userId, etat: "accepte" },
      select: { contactId: true, generation: true },
    }),
    prisma.e2eeDemandeContacts.count({ where: { ownerId: userId, etat: "ouverte" } }),
    prisma.e2eeDemandeContacts.findMany({
      where: { ownerId: userId, creeLe: { gte: debut } },
      select: { creeLe: true, etat: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { nom: true, pseudo: true } }),
  ]);
  if (contacts.length < SEUIL) return fail("Pas assez de contacts de récupération", 409, "INACTIF");

  const motif = motifRefusDemande({
    reglages,
    ouvertes,
    demandesDansLaPeriode: recentes.map((r) => r.creeLe),
    refusDansLaPeriode: recentes.filter((r) => r.etat === "refusee").map((r) => r.creeLe),
    maintenant,
  });
  if (motif) {
    // La date d'après laquelle redemander : le client la montre.
    return NextResponse.json(
      {
        error: {
          message:
            motif.code === "DEJA_OUVERTE" ? "Une demande est déjà en cours" : "Trop de demandes, réessayez plus tard",
          code: motif.code,
          jusquA: motif.jusquA?.toISOString() ?? null,
        },
      },
      { status: 429 },
    );
  }

  // Les contacts qu'on peut encore solliciter cette période.
  const eligibles: string[] = [];
  for (const c of contacts) {
    const n = await prisma.e2eeDemandeContacts.count({
      where: { creeLe: { gte: debut }, sollicites: { has: c.contactId } },
    });
    if (n < reglages.sollicitationsParContact) eligibles.push(c.contactId);
  }
  if (eligibles.length < SEUIL) {
    return fail("Vos contacts ont déjà été sollicités, réessayez plus tard", 429, "CONTACTS_SOLLICITES");
  }

  const demande = await prisma.e2eeDemandeContacts.create({
    data: {
      ownerId: userId,
      appareil,
      clePublique: corps.clePublique as string,
      generation: contacts[0]!.generation,
      sollicites: eligibles,
      expireLe: new Date(maintenant.getTime() + reglages.dureeDemandeHeures * 3600 * 1000),
    },
    select: { id: true, expireLe: true },
  });
  await prevenir(eligibles, "demande", { quoi: "demande", nom: nomAffiche(moi) });
  return ok({ id: demande.id, expireLe: demande.expireLe, sollicites: eligibles.length }, 201);
});
