import { type NextRequest } from "next/server";
import { routeV1 } from "@/lib/developer/authentifier";
import { CHEMIN_LECTURE, PLAFOND_LECTURE_PAR_MINUTE, telecharger } from "@/lib/developer/v1/media-lecture";

/** GET /api/v1/media/{id} — un fichier reçu par l'enseigne (19/12/2026). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return routeV1(req, { chemin: CHEMIN_LECTURE, plafondParMinute: PLAFOND_LECTURE_PAR_MINUTE }, (cle) =>
    telecharger(id, cle),
  );
}
