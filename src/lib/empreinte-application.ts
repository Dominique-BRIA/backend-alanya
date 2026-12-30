import { prisma } from "@/lib/prisma";
import { CLE_REGLAGES_PLATEFORME } from "@/lib/maintenance";

/**
 * LA VÉRIFICATION D'EMPREINTE DANS L'APPLICATION (30/12/2026).
 *
 * Depuis le 24/10, tout compte connecté pouvait saisir une empreinte et lire le
 * nom de la personne. La réunion du 30/12 l'a jugé dangereux : la vérification
 * passe à la console, à deux (`src/lib/gestion/empreintes.ts`).
 *
 * FERMÉE PAR DÉFAUT, et réversible depuis les Paramètres de la console : une
 * décision qui reviendrait n'imposerait pas de nouvelle version. La fermeture
 * est ici, côté serveur : les applications déjà installées la subissent aussi.
 */
export const EMPREINTE_APPLICATION_PAR_DEFAUT = false;

export async function empreinteDansApplication(): Promise<boolean> {
  try {
    const r = await prisma.gestionReglage.findUnique({ where: { cle: CLE_REGLAGES_PLATEFORME } });
    return (r?.valeur as { empreinteApplication?: unknown } | null)?.empreinteApplication === true;
  } catch {
    return EMPREINTE_APPLICATION_PAR_DEFAUT;
  }
}
