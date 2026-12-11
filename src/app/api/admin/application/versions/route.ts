import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { comptesSurVersion, PLATEFORMES, type Plateforme } from "@/lib/gestion/versions";

/**
 * GET /api/admin/application/versions?plateforme=android&build=809&page=1
 * (11/12/2026) — les comptes dont un appareil est sur cette version, 50 par page.
 */
export const GET = routeAdmin("settings.read", async (req) => {
  const q = req.nextUrl.searchParams;
  const plateforme = q.get("plateforme") ?? "";
  const build = Number(q.get("build"));
  if (!(PLATEFORMES as string[]).includes(plateforme) || !Number.isSafeInteger(build)) {
    throw new ErreurAdmin(400, "Plateforme ou version invalide", "VALIDATION");
  }
  return okAdmin(await comptesSurVersion(plateforme as Plateforme, build, Number(q.get("page")) || 1));
});
