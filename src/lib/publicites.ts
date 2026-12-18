import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { filtreDepuisCriteres, gelerCriteres, lireCriteres } from "@/lib/gestion/diffusions";
import { publicUrl } from "@/modules/media/b2-public";
import { type VersionClient } from "@/lib/version-client";

/**
 * LES PUBLICITÉS DU PANNEAU D'INFORMATIONS (18/12/2026, demande du user).
 *
 * Sur le web, ouvrir une conversation ouvre le panneau de droite. Une
 * publicité — image ou vidéo — y occupe les deux tiers de la hauteur ; les
 * informations de la conversation restent dessous. Au bout de `dureeSecondes`
 * l'encart s'en va et elles reprennent toute la place.
 *
 * 🔁 MÊME MÉCANIQUE QUE LES FENÊTRES DE DÉMARRAGE (`fenetres-app.ts`) : mêmes
 * critères de ciblage, mêmes dates, même interrupteur, même table de vues.
 *
 * 🔴 LA FRÉQUENCE « PAR SESSION » SE TIENT CÔTÉ CLIENT, ET C'EST VOULU. Le
 * serveur n'a aucun moyen de savoir ce qu'est une session de navigateur : un
 * onglet ouvert, c'est une session ; deux onglets, deux sessions ; un onglet
 * fermé puis rouvert, une nouvelle. Le client le sait, lui, parce que
 * `sessionStorage` a exactement cette durée de vie. On renvoie donc toutes les
 * publicités éligibles avec leur fréquence, et c'est lui qui choisit celle
 * qu'il n'a pas encore montrée.
 *
 * Le comptage des vues, lui, reste au serveur : c'est ce que l'annonceur
 * achète, et un client ne compte pas sa propre facture.
 */

export interface PubliciteServie {
  id: string;
  type: "image" | "video";
  /** Adresse publique complète, fabriquée ici. La base, elle, range un chemin. */
  mediaUrl: string;
  afficheUrl: string | null;
  legende: string | null;
  lien: string | null;
  /** 0 = tant que la conversation reste ouverte. */
  dureeSecondes: number;
  frequence: "par_session" | "chaque_ouverture";
}

/**
 * Quelques-unes, pas une seule : le client écarte celles qu'il a déjà montrées
 * dans cette session, et il lui en faut encore une à afficher. Cinq suffisent
 * — au-delà, c'est l'encart qui tourne en boucle, pas le choix qui manque.
 */
const MAX_PUBLICITES = 5;

export async function publicitesPour(
  userId: string,
  v: VersionClient | null,
): Promise<PubliciteServie[]> {
  const maintenant = new Date();
  const candidates = await prisma.publicite.findMany({
    where: {
      active: true,
      OR: [{ debut: null }, { debut: { lte: maintenant } }],
      AND: [
        { OR: [{ fin: null }, { fin: { gt: maintenant } }] },
        /*
         * Sans version annoncée, seules les publicités qui ne visent aucune
         * plateforme en particulier passent. On ne devine pas : une
         * application qui ne dit pas ce qu'elle est n'est ciblée par personne.
         */
        v
          ? { OR: [{ plateformes: { isEmpty: true } }, { plateformes: { has: v.plateforme } }] }
          : { plateformes: { isEmpty: true } },
      ],
    },
    orderBy: [{ priorite: "desc" }, { creeLe: "desc" }],
    take: 20,
  });

  const retenues: PubliciteServie[] = [];
  for (const p of candidates) {
    if (retenues.length >= MAX_PUBLICITES) break;
    if (p.criteres && !(await compteVise(userId, p.criteres))) continue;
    /*
     * Un chemin que le seau ouvert ne sait pas adresser ne donne RIEN à
     * montrer : on écarte la publicité plutôt que de servir une adresse nulle
     * que le navigateur afficherait en cadre vide.
     */
    const media = publicUrl(p.mediaUrl);
    if (!media) continue;
    retenues.push({
      id: String(p.id),
      type: p.type === "video" ? "video" : "image",
      mediaUrl: media,
      afficheUrl: p.afficheUrl ? publicUrl(p.afficheUrl) : null,
      legende: p.legende,
      lien: p.lien,
      dureeSecondes: Math.max(0, p.dureeSecondes),
      frequence: p.frequence === "chaque_ouverture" ? "chaque_ouverture" : "par_session",
    });
  }
  return retenues;
}

/** Le compte répond-il aux critères (ceux des annonces) ? Critères illisibles : non. */
async function compteVise(userId: string, brut: Prisma.JsonValue): Promise<boolean> {
  try {
    const criteres = gelerCriteres(lireCriteres(brut));
    if (criteres.conditions.length === 0) return true;
    const n = await prisma.user.count({ where: { AND: [{ id: userId }, filtreDepuisCriteres(criteres)] } });
    return n > 0;
  } catch {
    return false;
  }
}

/**
 * Une vue de plus, et un clic si on en signale un.
 *
 * `nombre` monte à chaque affichage et non une fois par personne : un
 * annonceur achète des affichages, pas des têtes. Le nombre de personnes
 * touchées, c'est le nombre de LIGNES — les deux chiffres sont là.
 */
export async function marquerVue(publiciteId: bigint, userId: string, clic = false): Promise<void> {
  await prisma.publiciteVue.upsert({
    where: { publiciteId_userId: { publiciteId, userId } },
    create: { publiciteId, userId, nombre: clic ? 0 : 1, clics: clic ? 1 : 0 },
    update: {
      vueLe: new Date(),
      ...(clic ? { clics: { increment: 1 } } : { nombre: { increment: 1 } }),
    },
  });
}
