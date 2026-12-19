import { NextRequest } from "next/server";
import { fail, ok } from "@/lib/http";
import { auteurDistant, cleServiceValide } from "@/lib/cle-service";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { creerPublicite, listerPublicites } from "@/lib/gestion/publicites";

/**
 * GET / POST /api/service/publicites (19/12/2026) — la MÊME gestion que
 * `/api/admin/publicites`, pour une console qui a sa propre authentification.
 *
 * 🔴 POURQUOI CETTE PORTE PLUTÔT QU'UN SECOND CRUD CHEZ L'AUTRE CONSOLE.
 * `alanyaCenter` a son écran, sa session et ses rôles, mais il écrit dans NOTRE
 * table. S'il refaisait la validation de son côté, deux codes décideraient ce
 * qu'est une publicité valide — et le jour où l'un apprend une règle que
 * l'autre ignore, la base reçoit les deux. Surtout : la convention du seau
 * ouvert ne vit qu'ici, et un chemin mal formé ne se voit pas, il donne un
 * cadre vide.
 *
 * ⚠️ LA CLÉ AUTORISE, L'EN-TÊTE D'AUTEUR N'AUTORISE RIEN. L'appelant dit qui a
 * cliqué chez lui ; c'est noté dans `cree_par` pour qu'on retrouve un geste,
 * jamais pour accorder un droit. Le contrôle des rôles reste chez lui — c'est
 * lui qui sait ce qu'est un super-admin de sa console.
 */
export async function GET(req: NextRequest) {
  if (!cleServiceValide(req)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");
  return ok({ publicites: await listerPublicites() });
}

export async function POST(req: NextRequest) {
  if (!cleServiceValide(req)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");
  try {
    const corps = await req.json().catch(() => null);
    return ok(await creerPublicite(corps, auteurDistant(req)), 201);
  } catch (e) {
    if (e instanceof ErreurAdmin) return fail(e.message, e.status, e.code);
    throw e;
  }
}
