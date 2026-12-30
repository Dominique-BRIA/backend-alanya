import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { nomAffichage } from "@/lib/display-name.mjs";
import { estStatutEnseigne, STATUTS_ENSEIGNE, type Decision } from "@/lib/developer/etat-enseigne";
import { annoncerDecisionsEnseignes, deciderEnseigne } from "@/lib/developer/decision-enseigne";
import { ErreurAdmin } from "./reponses";
import { type SessionAdmin } from "./session";

/**
 * LES ENSEIGNES DANS LA CONSOLE (19/12/2026) : la file des demandes et les
 * décisions. Les règles (qui passe d'où à où, motif requis) sont dans
 * `lib/developer/etat-enseigne.ts`, communes avec la plateforme partenaires.
 */

const PAR_PAGE = 50;

export async function listerEnseignes(statutBrut: string | null, rechercheBrute: string | null, page = 1) {
  const statut = estStatutEnseigne(statutBrut) ? statutBrut : null;
  const q = rechercheBrute?.trim().slice(0, 80) || null;
  const where: Prisma.DeveloperAccountWhereInput = {
    ...(statut ? { statut } : {}),
    ...(q
      ? {
          OR: [
            { nom: { contains: q, mode: "insensitive" } },
            { user: { publicNumber: { contains: q } } },
            { proprietaire: { publicNumber: { contains: q } } },
            { proprietaire: { nom: { contains: q, mode: "insensitive" } } },
            { proprietaire: { email: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [lignes, total, parStatut] = await Promise.all([
    prisma.developerAccount.findMany({
      where,
      // Les demandes en attente d'abord, les plus anciennes en tête : c'est la file.
      orderBy: [{ createdAt: statut === "en_attente" ? "asc" : "desc" }],
      skip: (Math.max(1, page) - 1) * PAR_PAGE,
      take: PAR_PAGE,
      select: {
        id: true,
        userId: true,
        proprietaireId: true,
        nom: true,
        statut: true,
        motif: true,
        createdAt: true,
        decideLe: true,
        decidePar: true,
        decideDepuis: true,
        user: { select: { publicNumber: true } },
        webhooks: { select: { isActive: true } },
        _count: { select: { apiKeys: { where: { isActive: true } } } },
        proprietaire: {
          select: {
            id: true,
            nom: true,
            pseudo: true,
            publicNumber: true,
            email: true,
            company: { select: { idCompany: true, libelle: true } },
          },
        },
      },
    }),
    prisma.developerAccount.count({ where }),
    prisma.developerAccount.groupBy({ by: ["statut"], _count: { _all: true } }),
  ]);

  const depuis = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const appels = lignes.length
    ? await prisma.developerApiLog.groupBy({
        by: ["developerId"],
        where: { developerId: { in: lignes.map((l) => l.id) }, createdAt: { gte: depuis }, NOT: { keyPrefix: "console" } },
        _count: { _all: true },
      })
    : [];
  const appelsPar = new Map(appels.map((a) => [a.developerId, a._count._all]));

  const compte = Object.fromEntries(STATUTS_ENSEIGNE.map((s) => [s, 0])) as Record<string, number>;
  for (const p of parStatut) compte[p.statut] = p._count._all;

  return {
    enseignes: lignes.map((l) => ({
      id: l.id,
      nom: l.nom ?? "",
      numero: l.user.publicNumber,
      /** L'API écrit avec le numéro de la personne, et lit ses discussions à deux. */
      numeroExistant: l.userId === l.proprietaireId,
      statut: l.statut,
      motif: l.motif,
      creeLe: l.createdAt.toISOString(),
      decideLe: l.decideLe?.toISOString() ?? null,
      decidePar: l.decidePar,
      decideDepuis: l.decideDepuis,
      clesActives: l._count.apiKeys,
      webhook: l.webhooks?.isActive === true,
      appels30j: appelsPar.get(l.id) ?? 0,
      proprietaire: {
        id: l.proprietaire.id,
        nom: nomAffichage(l.proprietaire),
        numero: l.proprietaire.publicNumber,
        email: l.proprietaire.email,
        entreprise: l.proprietaire.company
          ? { id: l.proprietaire.company.idCompany, nom: l.proprietaire.company.libelle }
          : null,
      },
    })),
    total,
    page: Math.max(1, page),
    parPage: PAR_PAGE,
    parStatut: compte,
  };
}

/** Une décision de la console. L'annonce part juste après (et la boucle de fond en est le filet). */
export async function deciderDepuisLaConsole(id: string, decision: Decision, motif: unknown, session: SessionAdmin) {
  session.audit = {
    cibleType: "enseignes",
    cibleId: id,
    motif: typeof motif === "string" && motif.trim() ? motif.trim().slice(0, 500) : null,
  };
  try {
    const r = await deciderEnseigne(id, decision, motif, { par: session.nom, depuis: "console" });
    void annoncerDecisionsEnseignes().catch((e) => console.error("[enseignes] annonce :", e));
    return r;
  } catch (err) {
    if (err instanceof HttpError) throw new ErreurAdmin(err.status, err.message, err.code ?? "ERREUR");
    throw err;
  }
}
