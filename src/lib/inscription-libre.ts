import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { CLE_REGLAGES_PLATEFORME } from "@/lib/maintenance";

/**
 * L'INSCRIPTION LIBRE, ET SON INTERRUPTEUR (30/12/2026, demande du user).
 *
 * Par défaut, n'importe qui installe l'application et se crée un compte. Cet
 * interrupteur ferme cette porte : l'application ne sert alors QUE les comptes
 * créés par l'administration. « Pour utiliser l'application, on doit d'abord te
 * créer le compte. »
 *
 * ⚠️ DEUX PORTES, PAS UNE. Le compte naît à `/api/auth/register` quand il n'y a
 * pas d'adresse, et à `/api/auth/verify` quand il y en a une — le parcours avec
 * adresse passe d'abord par un code. Ne garder que `register` laisserait
 * aboutir un code délivré AVANT la fermeture : celui-là créerait encore un
 * compte, des heures après la bascule.
 *
 * ⚠️ CE N'EST PAS LA MAINTENANCE. La maintenance refuse TOUT le monde, le temps
 * d'une intervention ; ici l'application marche normalement, seule la création
 * d'un compte est fermée. Les deux réglages vivent sous la même clé
 * (`plateforme.reglages`) mais ne se confondent pas.
 *
 * ⚠️ ET PAS LE MÊME CACHE QUE LA MAINTENANCE. Chacun garde le sien : partager
 * une variable entre deux interrupteurs ferait qu'en lever un rafraîchirait
 * l'autre par accident, et un tel couplage ne se voit qu'une fois en
 * production.
 *
 * Relu au plus toutes les 10 s, comme la maintenance : basculer ne coûte pas une
 * lecture de base à chaque inscription. Sous Next.js chaque route peut avoir sa
 * copie de ce module, donc de ce cache : une bascule prend jusqu'à 10 s pour
 * atteindre toutes les routes.
 */
const DUREE_CACHE_MS = 10_000;

let cache: { libre: boolean; lu: number } | null = null;

/** Par défaut OUVERTE : un réglage absent ne doit fermer la porte à personne. */
export const INSCRIPTION_LIBRE_PAR_DEFAUT = true;

export async function inscriptionLibre(options: { frais?: boolean } = {}): Promise<boolean> {
  if (!options.frais && cache && Date.now() - cache.lu < DUREE_CACHE_MS) return cache.libre;
  let libre = INSCRIPTION_LIBRE_PAR_DEFAUT;
  try {
    const r = await prisma.gestionReglage.findUnique({ where: { cle: CLE_REGLAGES_PLATEFORME } });
    const v = (r?.valeur as { inscriptionLibre?: unknown } | null)?.inscriptionLibre;
    // Seul `false` ferme : une valeur absente ou mal formée laisse ouvert.
    libre = v === false ? false : INSCRIPTION_LIBRE_PAR_DEFAUT;
  } catch {
    // La base ne répond pas : ce n'est pas à ce réglage de le dire, une autre
    // vérification s'en chargera. On n'invente pas une fermeture.
    libre = INSCRIPTION_LIBRE_PAR_DEFAUT;
  }
  cache = { libre, lu: Date.now() };
  return libre;
}

/** Après une bascule depuis la console : effet immédiat pour la route qui l'a reçue. */
export function oublierInscriptionLibre() {
  cache = null;
}

/**
 * Refuse la création d'un compte quand l'inscription libre est fermée.
 *
 * 403 et non 503 : rien n'est en panne et réessayer plus tard n'y changera
 * rien — c'est une décision, pas une indisponibilité. Le client distingue les
 * deux par le code.
 */
export async function refuserSiInscriptionFermee(): Promise<void> {
  if (!(await inscriptionLibre())) {
    throw new HttpError(
      403,
      "La création de compte est réservée à l'administration. Demandez la création de votre compte.",
      "INSCRIPTION_FERMEE",
    );
  }
}
