import { prisma } from "@/lib/prisma";
import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/admin/entreprises/:id/unites — les unités et les services d'une
 * organisation, avec le nombre de comptes affectés. En LECTURE : leur gestion
 * reste à alanyaCenter. « Unité » à l'écran, table `agence` en base.
 */
export const GET = routeAdmin("broadcasts.read", async (_req, _session, ctx: Ctx) => {
  const { id } = await ctx.params;
  if (!/^\d{1,9}$/.test(id)) throw new ErreurAdmin(404, "Organisation introuvable", "NOT_FOUND");
  const idCompany = Number(id);
  // Un agent peut avoir deux fonctions dans la même unité : on compte les comptes.
  const compter = (l: { alanyaID: string | null }[]) => new Set(l.map((f) => f.alanyaID).filter(Boolean)).size;
  const [unites, services] = await Promise.all([
    prisma.agence.findMany({
      where: { idCompany, isDelete: false },
      orderBy: { libelle: "asc" },
      select: { idAgence: true, libelle: true, Fonctions: { select: { alanyaID: true } } },
    }),
    prisma.service.findMany({
      where: { idCompany, isDelete: false },
      orderBy: { libelle: "asc" },
      select: { idService: true, libelle: true, Fonctions: { select: { alanyaID: true } } },
    }),
  ]);
  return okAdmin({
    unites: unites.map((u) => ({ id: u.idAgence, libelle: u.libelle, comptes: compter(u.Fonctions) })),
    services: services.map((u) => ({ id: u.idService, libelle: u.libelle, comptes: compter(u.Fonctions) })),
  });
});
