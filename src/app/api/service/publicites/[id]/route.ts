import { NextRequest } from "next/server";
import { fail, ok } from "@/lib/http";
import { cleServiceValide } from "@/lib/cle-service";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { modifierPublicite, supprimerPublicite } from "@/lib/gestion/publicites";

type Ctx = { params: Promise<{ id: string }> };

/** PUT / DELETE /api/service/publicites/:id (19/12/2026). Voir la route parente. */
export async function PUT(req: NextRequest, ctx: Ctx) {
  if (!cleServiceValide(req)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");
  const id = lireId((await ctx.params).id);
  if (id === null) return fail("Publicité inconnue", 404, "NOT_FOUND");
  try {
    return ok(await modifierPublicite(id, await req.json().catch(() => null)));
  } catch (e) {
    if (e instanceof ErreurAdmin) return fail(e.message, e.status, e.code);
    throw e;
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  if (!cleServiceValide(req)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");
  const id = lireId((await ctx.params).id);
  if (id === null) return fail("Publicité inconnue", 404, "NOT_FOUND");
  try {
    await supprimerPublicite(id);
    return ok({ ok: true });
  } catch (e) {
    if (e instanceof ErreurAdmin) return fail(e.message, e.status, e.code);
    throw e;
  }
}

/** Un identifiant, ou `null`. Jamais `BigInt()` sur une chaîne non vérifiée : il lève. */
function lireId(brut: string | undefined): bigint | null {
  return /^\d{1,18}$/.test(brut ?? "") ? BigInt(brut as string) : null;
}
