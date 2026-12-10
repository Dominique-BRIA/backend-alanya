/**
 * LA RÈGLE PURE « QUEL LOGO MAINTENANT ? » (10/12/2026) : sans base, pour
 * être vérifiée seule (`scripts/logos-site-banc.ts`). Utilisée par
 * `logos-site.ts`.
 */

export type LogoChoisi = { fichier: string; nom: string } | null;

type LigneLogo = { fichier: string; nom: string; actif: boolean; debut: Date | null; fin: Date | null; majLe: Date };

/**
 * LE LOGO EN VIGUEUR, et la date du prochain changement prévu (règle pure).
 *
 * Un logo `actif` passe avant tout (le plus récemment modifié s'il y en a
 * plusieurs). Sinon, parmi ceux dont la période couvre `maintenant`, celui qui
 * a commencé le plus tard. Aucun : le logo habituel (`null`).
 */
export function logoEnVigueur(lignes: LigneLogo[], maintenant: Date): { logo: LogoChoisi; prochainChangement: Date | null } {
  const t = maintenant.getTime();
  const actifs = lignes.filter((l) => l.actif).sort((a, b) => b.majLe.getTime() - a.majLe.getTime());
  const enCours = lignes
    .filter((l) => !l.actif && l.debut && l.debut.getTime() <= t && (!l.fin || l.fin.getTime() > t))
    .sort((a, b) => b.debut!.getTime() - a.debut!.getTime());
  const choisi = actifs[0] ?? enCours[0] ?? null;

  // Le prochain moment où la réponse peut changer : une fin, ou un début à venir.
  const instants: number[] = [];
  if (!actifs[0]) {
    for (const l of lignes) {
      if (l.actif) continue;
      if (l.debut && l.debut.getTime() > t) instants.push(l.debut.getTime());
      if (l.fin && l.fin.getTime() > t && l.debut && l.debut.getTime() <= t) instants.push(l.fin.getTime());
    }
  }
  const prochain = instants.length ? new Date(Math.min(...instants)) : null;
  return { logo: choisi ? { fichier: choisi.fichier, nom: choisi.nom } : null, prochainChangement: prochain };
}
