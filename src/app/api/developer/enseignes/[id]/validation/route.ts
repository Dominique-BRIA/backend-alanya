import { type NextRequest } from "next/server";
import { ok, handleError } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { presenterEnseigne, redemanderValidation } from "@/lib/developer/enseignes";

/**
 * POST /api/developer/enseignes/:id/validation — redemander la validation
 * d'une enseigne refusée (19/12/2026). Elle repasse en attente ; la console et
 * le superroot de la plateforme partenaires la revoient.
 */
export const POST = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  try {
    const { id } = await ctx.params;
    const enseigne = await redemanderValidation(userId, id);
    return ok({ enseigne: presenterEnseigne(enseigne) });
  } catch (err) {
    return handleError(err);
  }
});
