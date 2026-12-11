import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { SEUIL, nomAffiche } from "@/lib/e2ee-contacts-recuperation";

/**
 * GET /api/e2ee/contacts-recuperation/a-traiter — ce que J'AI à faire en tant
 * que contact de récupération :
 *
 *  - les invitations auxquelles je n'ai pas répondu ;
 *  - les demandes d'aide OUVERTES où je suis sollicité, auxquelles je n'ai
 *    pas répondu, et qui n'ont pas encore leurs deux accords. Chacune porte ma
 *    part (scellée pour MA clé de compte) et la clé publique éphémère de
 *    l'appareil qui demande : je la lui rescelle si j'accepte.
 *
 * Une demande résolue, refusée ou annulée disparaît d'ici : c'est ce qui
 * « grise » la carte chez les autres contacts.
 */
export const GET = withAuth(async (_req: NextRequest, userId: string) => {
  const maintenant = new Date();
  const [invitations, miennes] = await Promise.all([
    prisma.e2eeContactRecuperation.findMany({
      where: { contactId: userId, etat: "invite" },
      select: { id: true, ownerId: true, owner: { select: { nom: true, pseudo: true, avatarUrl: true } } },
    }),
    prisma.e2eeContactRecuperation.findMany({
      where: { contactId: userId, etat: "accepte" },
      select: { ownerId: true, generation: true, indice: true, part: true, versionCompte: true },
    }),
  ]);
  const proprietaires = miennes.map((m) => m.ownerId);
  const demandes = proprietaires.length
    ? await prisma.e2eeDemandeContacts.findMany({
        where: {
          ownerId: { in: proprietaires },
          etat: "ouverte",
          expireLe: { gt: maintenant },
          sollicites: { has: userId },
        },
        select: {
          id: true,
          ownerId: true,
          clePublique: true,
          generation: true,
          creeLe: true,
          owner: { select: { nom: true, pseudo: true, avatarUrl: true } },
          reponses: { select: { contactId: true, accord: true } },
        },
      })
    : [];
  const parProprietaire = new Map(miennes.map((m) => [m.ownerId, m]));
  return ok({
    invitations: invitations.map((i) => ({
      id: i.id,
      ownerId: i.ownerId,
      nom: nomAffiche(i.owner),
      avatarUrl: i.owner.avatarUrl ?? null,
    })),
    demandes: demandes
      .filter((d) => !d.reponses.some((r) => r.contactId === userId))
      .filter((d) => d.reponses.filter((r) => r.accord).length < SEUIL)
      .filter((d) => parProprietaire.get(d.ownerId)?.generation === d.generation)
      .map((d) => {
        const m = parProprietaire.get(d.ownerId)!;
        return {
          id: d.id,
          ownerId: d.ownerId,
          nom: nomAffiche(d.owner),
          avatarUrl: d.owner.avatarUrl ?? null,
          clePublique: d.clePublique,
          generation: d.generation,
          indice: m.indice,
          part: m.part,
          versionCompte: m.versionCompte,
          creeLe: d.creeLe,
        };
      }),
  });
});
