import { type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { fail, handleError, ok } from "@/lib/http";
import { auteurDistant, cleServiceValide } from "@/lib/cle-service";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { bloquerPourOrganisation, membreRequis, reactiverPourOrganisation } from "@/lib/gestion/comptes";
import { idUuid } from "@/lib/gestion/outils";
import { suiviEffacement } from "@/lib/effacement";

type Ctx = { params: Promise<{ id: string }> };

/**
 * BLOQUER UN COMPTE DEPUIS LA PLATEFORME DES ORGANISATIONS (30/12/2026).
 *
 *   POST   `{ organisation, motif?, effacer? }`  bloque, et efface les appareils
 *   DELETE `{ organisation }`                    réactive
 *   GET    `?organisation=`                      suit les effacements
 *
 * 🔴 SA PROPRE CLÉ, `CLE_SERVICE_COMPTES`, et non celle des publicités : une
 * clé confiée pour gérer des encarts ne doit pas pouvoir bloquer quelqu'un.
 * Absente, tout est refusé.
 *
 * 🔴 LE COMPTE DOIT APPARTENIR À L'ORGANISATION ANNONCÉE, relu en base.
 *
 * ⚠️ « L'administrateur de l'organisation, PAS le chef d'unité » (décision du
 * 30/12) : ce contrôle appartient à l'appelant, seul à connaître ses rôles.
 */
async function traiter(req: NextRequest, ctx: Ctx, organisation: unknown, agir: (id: string, org: number) => Promise<unknown>) {
  if (!cleServiceValide(req, env.cleServiceComptes)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");
  try {
    const org = Number(organisation);
    if (!Number.isInteger(org) || org <= 0) return fail("Organisation requise", 400, "ORGANISATION_REQUISE");
    const id = idUuid((await ctx.params).id, "USER_NOT_FOUND");
    await agir(id, org);
    return ok({ appareils: await suiviEffacement(id) });
  } catch (e) {
    if (e instanceof ErreurAdmin) return fail(e.message, e.status, e.code);
    return handleError(e);
  }
}

type Corps = { organisation?: unknown; motif?: unknown; effacer?: unknown };
const lire = async (req: NextRequest) => ((await req.json().catch(() => null)) ?? {}) as Corps;

export async function POST(req: NextRequest, ctx: Ctx) {
  const c = await lire(req);
  return traiter(req, ctx, c.organisation, (id, org) =>
    bloquerPourOrganisation(id, org, {
      motif: typeof c.motif === "string" && c.motif.trim() ? c.motif.trim() : null,
      effacer: c.effacer === true,
      par: auteurDistant(req),
    }),
  );
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const c = await lire(req);
  return traiter(req, ctx, c.organisation, (id, org) => reactiverPourOrganisation(id, org, auteurDistant(req)));
}

export async function GET(req: NextRequest, ctx: Ctx) {
  return traiter(req, ctx, req.nextUrl.searchParams.get("organisation"), membreRequis);
}
