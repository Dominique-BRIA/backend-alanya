import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * LA CLÉ QUI LAISSE UNE AUTRE CONSOLE PARLER À CETTE API (19/12/2026).
 *
 * `alanyaCenter` gère les publicités depuis son propre écran, mais il ne
 * REFAIT pas les règles : il relaie vers nos routes `/api/service/*` avec
 * cette clé. Une seule validation existe, un seul code connaît la convention
 * du seau ouvert — et le jour où une règle change, elle change une fois.
 *
 * 🔴 ABSENTE = TOUT EST REFUSÉ, jamais « pas de contrôle ». Un secret non posé
 * est le cas le plus banal d'un déploiement neuf ; s'il ouvrait la porte, la
 * porte serait ouverte précisément le jour où personne ne regarde.
 *
 * 🔴 COMPARAISON À TEMPS CONSTANT. `a === b` sur une chaîne s'arrête au premier
 * caractère qui diffère : le temps de réponse révèle combien de caractères sont
 * justes, et la clé se devine lettre par lettre. Des milliers de requêtes
 * suffisent sur un réseau stable.
 */
export function cleServiceValide(req: Request): boolean {
  const attendue = env.cleServicePublicites;
  // Une clé trop courte ne protège rien : autant dire que ce n'est pas posé.
  if (attendue.length < 24) return false;

  const donnee = req.headers.get("x-cle-service") ?? "";
  if (donnee.length === 0) return false;

  /*
   * ⚠️ ON COMPARE DES EMPREINTES DE MÊME LONGUEUR, et non les clés.
   * `timingSafeEqual` LÈVE si les deux tampons n'ont pas la même taille — et
   * la longueur de la clé donnée deviendrait alors elle-même une fuite. Le
   * passage par SHA-256 rend les deux côtés longs de 32 octets, toujours.
   */
  const a = empreinte(donnee);
  const b = empreinte(attendue);
  return timingSafeEqual(a, b);
}

function empreinte(valeur: string): Buffer {
  return createHash("sha256").update(valeur, "utf8").digest();
}

/** Le nom de l'administrateur distant, pour le journal. Jamais une identité de confiance. */
export function auteurDistant(req: Request): string {
  /*
   * ⚠️ CET EN-TÊTE N'AUTHENTIFIE PERSONNE. Il dit seulement « voilà qui a
   * cliqué, de l'autre côté » — c'est la console appelante qui l'affirme, et
   * elle peut écrire ce qu'elle veut. Il sert à retrouver un geste dans un
   * journal, jamais à accorder un droit. Le droit, c'est la clé.
   */
  const brut = (req.headers.get("x-service-auteur") ?? "").trim();
  if (!brut) return "alanyaCenter";
  // Tronqué et nettoyé : il finit dans une colonne de 64 et dans des journaux.
  return `alanyaCenter:${brut.replace(/[\r\n\t]/g, " ").slice(0, 48)}`;
}
