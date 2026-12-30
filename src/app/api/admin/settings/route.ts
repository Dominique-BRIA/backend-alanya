import { env } from "@/lib/env";
import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { ecrireReglage, lireReglage } from "@/lib/gestion/outils";
import { CLE_REGLAGES_PLATEFORME, oublierMaintenance } from "@/lib/maintenance";
import { EMPREINTE_APPLICATION_PAR_DEFAUT } from "@/lib/empreinte-application";
import { INSCRIPTION_LIBRE_PAR_DEFAUT, oublierInscriptionLibre } from "@/lib/inscription-libre";

/**
 * GET / PUT /api/admin/settings — `{ maintenance, appName, apiUrl }`, comme
 * chez Alanya2026 (`controllers/admin/settings.js`).
 *
 * 🔁 24/10/2026 : le mode maintenance est RÉEL (décision du user) — chez eux
 * l'interrupteur s'enregistrait sans que rien ne le lise. Voir
 * `src/lib/maintenance.ts` pour ce qu'il bloque, et ce qu'il laisse passer.
 *
 * ➕ 30/12/2026 : `inscriptionLibre`. À faux, créer un compte depuis
 * l'application est refusé — l'application ne sert plus que les comptes créés
 * par l'administration. Voir `src/lib/inscription-libre.ts` ; ce n'est PAS la
 * maintenance, qui refuse tout le monde.
 *
 * ➕ 30/12/2026 : `empreinteApplication`. À faux (par défaut), vérifier une
 * empreinte n'est possible qu'à la console. Voir `src/lib/empreinte-application.ts`.
 */
const defaut = () => ({
  maintenance: false,
  inscriptionLibre: INSCRIPTION_LIBRE_PAR_DEFAUT,
  empreinteApplication: EMPREINTE_APPLICATION_PAR_DEFAUT,
  appName: "Alanya Work",
  apiUrl: env.publicBaseUrl,
});

export const GET = routeAdmin("settings.read", async () => okAdmin((await lireReglage(CLE_REGLAGES_PLATEFORME, defaut())).valeur));

export const PUT = routeAdmin("settings.write", async (req, session) => {
  const corps = ((await req.json().catch(() => null)) ?? {}) as {
    maintenance?: unknown;
    inscriptionLibre?: unknown;
    empreinteApplication?: unknown;
    appName?: unknown;
    apiUrl?: unknown;
  };
  const actuel = (await lireReglage(CLE_REGLAGES_PLATEFORME, defaut())).valeur;
  const suivant = { ...actuel };
  if (typeof corps.maintenance === "boolean") suivant.maintenance = corps.maintenance;
  if (typeof corps.inscriptionLibre === "boolean") suivant.inscriptionLibre = corps.inscriptionLibre;
  if (typeof corps.empreinteApplication === "boolean") suivant.empreinteApplication = corps.empreinteApplication;
  if (typeof corps.appName === "string") {
    if (!corps.appName.trim()) throw new ErreurAdmin(400, "Le nom de l'application ne peut pas être vide", "FIELD_EMPTY");
    suivant.appName = corps.appName.trim().slice(0, 60);
  }
  if (typeof corps.apiUrl === "string") suivant.apiUrl = corps.apiUrl.trim().slice(0, 200);
  // Le journal doit dire LAQUELLE des bascules a eu lieu : « réglages modifiés »
  // ne permettrait pas de retrouver qui a fermé l'inscription, ni quand.
  const motifs = [
    typeof corps.maintenance === "boolean" ? `maintenance ${corps.maintenance ? "activée" : "levée"}` : null,
    typeof corps.inscriptionLibre === "boolean"
      ? `inscription libre ${corps.inscriptionLibre ? "rouverte" : "fermée"}`
      : null,
    typeof corps.empreinteApplication === "boolean"
      ? `vérification d'empreinte dans l'application ${corps.empreinteApplication ? "ouverte" : "fermée"}`
      : null,
  ].filter(Boolean);
  session.audit = { motif: motifs.length > 0 ? motifs.join(", ") : null };
  await ecrireReglage(CLE_REGLAGES_PLATEFORME, suivant, session);
  oublierMaintenance();
  oublierInscriptionLibre();
  return okAdmin(suivant);
});
