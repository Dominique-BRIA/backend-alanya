import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { verifyPassword } from "@/lib/password";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import {
  DEMANDES_PAR_JOUR,
  DUREE_DEMANDE_MS,
  accordAutomatique,
  clePubliqueValide,
} from "@/lib/e2ee-demandes-cle";

/**
 * POST /api/e2ee/demandes-cle — un appareil dont la sauvegarde reste fermée
 * demande la clé aux autres appareils du compte (27/11/2026, couche C).
 *
 * Body `{ appareil, libelle?, clePublique, motDePasse? }`. Le mot de passe,
 * s'il est fourni, est vérifié ici : c'est ce qui permet l'accord automatique
 * (voir `accordAutomatique`). Il n'est gardé nulle part.
 *
 * Une demande ouverte du même appareil est remplacée : il n'en attend qu'une.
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
  const libelle = typeof corps.libelle === "string" ? corps.libelle.trim().slice(0, 120) : "";

  const serrures = await prisma.e2eeSerrure.count({ where: { userId } });
  if (serrures === 0) return fail("Aucune sauvegarde sur ce compte", 409, "SANS_SAUVEGARDE");

  const depuis = new Date(Date.now() - 24 * 3600 * 1000);
  const recentes = await prisma.e2eeDemandeCle.count({ where: { userId, creeLe: { gte: depuis } } });
  if (recentes >= DEMANDES_PAR_JOUR) {
    return fail("Trop de demandes aujourd'hui, réessayez demain", 429, "RATE_LIMITED");
  }

  // Le mot de passe : mêmes limites que `verify-password`, dont c'est le jumeau.
  let motDePasseVerifie = false;
  if (typeof corps.motDePasse === "string" && corps.motDePasse.length > 0) {
    const parCompte = await rateLimit(`verify-password:u:${userId}`, 5, 60_000);
    const parIp = await rateLimit(`verify-password:ip:${clientIp(req)}`, 20, 60_000);
    if (parCompte.allowed && parIp.allowed) {
      const moi = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
      motDePasseVerifie = !!moi?.passwordHash && (await verifyPassword(corps.motDePasse, moi.passwordHash));
    }
  }

  const [, demande] = await prisma.$transaction([
    prisma.e2eeDemandeCle.updateMany({
      where: { userId, appareil, etat: "ouverte" },
      data: { etat: "remplacee" },
    }),
    prisma.e2eeDemandeCle.create({
      data: {
        userId,
        appareil,
        libelle,
        clePublique: corps.clePublique as string,
        motDePasseVerifie,
        expireLe: new Date(Date.now() + DUREE_DEMANDE_MS),
      },
      select: { id: true, expireLe: true },
    }),
  ]);
  return ok({ id: demande.id, expireLe: demande.expireLe }, 201);
});

/**
 * GET /api/e2ee/demandes-cle?appareil=… — les demandes OUVERTES du compte, sauf
 * celles de l'appareil qui interroge : c'est l'appareil qui a la clé qui les lit.
 * `auto` dit si la clé peut partir sans rien demander.
 */
export const GET = withAuth(async (req: NextRequest, userId: string) => {
  const moi = req.nextUrl.searchParams.get("appareil") ?? "";
  const maintenant = new Date();
  const [compte, demandes] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { motDePasseReinitialiseLe: true } }),
    prisma.e2eeDemandeCle.findMany({
      where: {
        userId,
        etat: "ouverte",
        expireLe: { gt: maintenant },
        ...(moi ? { appareil: { not: moi } } : {}),
      },
      select: { id: true, appareil: true, libelle: true, clePublique: true, motDePasseVerifie: true, creeLe: true },
      orderBy: { creeLe: "asc" },
      take: 5,
    }),
  ]);
  return ok({
    demandes: demandes.map((d) => ({
      id: d.id,
      appareil: d.appareil,
      libelle: d.libelle,
      clePublique: d.clePublique,
      creeLe: d.creeLe,
      auto: accordAutomatique(d.motDePasseVerifie, compte?.motDePasseReinitialiseLe ?? null, maintenant),
    })),
  });
});
