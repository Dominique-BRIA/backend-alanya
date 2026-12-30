import { type NextRequest } from "next/server";
import { envoyerAvis } from "@/lib/dossiers/avis";
import { routePlateforme } from "@/lib/dossiers/cles";

/** POST /api/v1/case-updates — informe une personne de l'avancement de son dossier. */
export async function POST(req: NextRequest) {
  return routePlateforme(req, (cle) => envoyerAvis(req, cle));
}
