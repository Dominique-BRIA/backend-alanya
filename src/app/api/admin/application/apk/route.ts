import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { deposerApk } from "@/lib/gestion/application";

/**
 * POST /api/admin/application/apk (09/12/2026) — dépose l'APK que sert la page
 * de téléchargement. Multipart : `fichier`, `build` (sinon tiré du nom donné
 * par la CI, `alanya-245.apk`), `version` facultative. Remplace le précédent.
 */
export const POST = routeAdmin("settings.write", async (req, session) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw new ErreurAdmin(400, "Envoi multipart attendu", "VALIDATION");
  return okAdmin(await deposerApk(form, session), 201);
});
