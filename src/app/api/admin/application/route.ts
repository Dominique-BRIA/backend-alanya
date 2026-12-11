import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { etatApplication, modifierReglagesApplication } from "@/lib/gestion/application";

/**
 * GET / PUT /api/admin/application (09/12/2026) — la page « Application » de
 * la console : versions en service, réglages de mise à jour, APK déposé.
 * PUT : `{ buildMinAndroid, buildMinIos, buildMinWeb, refuserSansVersion,
 * lienPlayStore, messageMiseAJour }`, chacun facultatif.
 */
export const GET = routeAdmin("settings.read", async () => okAdmin(await etatApplication()));

export const PUT = routeAdmin("settings.write", async (req, session) =>
  okAdmin(await modifierReglagesApplication(await req.json().catch(() => null), session)),
);
