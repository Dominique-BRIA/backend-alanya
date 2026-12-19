import { type NextRequest } from "next/server";
import { routeV1 } from "@/lib/developer/authentifier";
import { CHEMIN, PLAFOND_PAR_MINUTE, verifier } from "@/lib/developer/v1/verification-check";

/** Le traitement vit dans `src/lib/developer/v1/verification-check.ts` : la console l'essaie aussi. */
export async function POST(req: NextRequest) {
  return routeV1(req, { chemin: CHEMIN, plafondParMinute: PLAFOND_PAR_MINUTE }, (cle) => verifier(req, cle));
}
