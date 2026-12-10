import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { deposerLogo, listerLogos } from "@/lib/gestion/logos";

/**
 * GET / POST /api/admin/logos (10/12/2026) — les logos de fête du site.
 * POST multipart : `fichier` (WebP réduit par la console), `nom`.
 */
export const GET = routeAdmin("settings.read", async () => okAdmin(await listerLogos()));

export const POST = routeAdmin("settings.write", async (req, session) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw new ErreurAdmin(400, "Envoi multipart attendu", "VALIDATION");
  return okAdmin(await deposerLogo(form, session), 201);
});
