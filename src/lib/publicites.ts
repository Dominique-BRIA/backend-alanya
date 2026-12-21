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
  for (const p of melangerAEgalite(candidates)) {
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

/**
 * À PRIORITÉ ÉGALE, L'ORDRE EST TIRÉ AU SORT (21/12/2026).
 *
 * 🔴 SANS CELA, UNE PUBLICITÉ EN AFFAMAIT UNE AUTRE. Le tri de la base départage
 * les ex æquo par date de création : la plus récente passait donc TOUJOURS en
 * premier, pour tout le monde et à chaque fois. Si elle est réglée sur
 * « à chaque conversation », elle ne laisse jamais la main — et la seconde,
 * vendue au même prix et pour la même période, n'aurait jamais été affichée une
 * seule fois. L'annonceur aurait payé pour rien, et le relevé le lui aurait
 * montré.
 *
 * Le tirage se fait par PERSONNE et par appel, non une fois pour toutes : sur
 * l'ensemble des comptes, deux publicités de même priorité se partagent les
 * affichages à parts égales. C'est ce qu'on peut promettre à deux annonceurs
 * qui ont payé la même chose.
 *
 * La priorité, elle, est respectée à la lettre : seuls les ex æquo sont mêlés,
 * jamais un rang avec un autre.
 */
function melangerAEgalite<T extends { priorite: number }>(liste: T[]): T[] {
  const sortie = [...liste];
  let debut = 0;
  while (debut < sortie.length) {
    let fin = debut + 1;
    while (fin < sortie.length && sortie[fin].priorite === sortie[debut].priorite) fin += 1;
    // Fisher-Yates sur la tranche [debut, fin) : chaque ordre est aussi probable.
    for (let i = fin - 1; i > debut; i -= 1) {
      const j = debut + Math.floor(Math.random() * (i - debut + 1));
      [sortie[i], sortie[j]] = [sortie[j], sortie[i]];
    }
    debut = fin;
  }
  return sortie;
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
 * DEUX COMPTAGES POUR LA MÊME PERSONNE NE PEUVENT PAS SE SUIVRE DE PLUS PRÈS
 * QUE ÇA.
 *
 * 🔴 CE CHIFFRE EST UNE FACTURE. N'importe quel compte connecté peut appeler
 * `POST /api/app/publicites/:id/vue` en boucle : sans garde, il gonflerait les
 * affichages d'un annonceur — ou les clics, ce qui coûte encore plus cher — et
 * personne ne s'en apercevrait avant la facturation.
 *
 * Cinq secondes laissent passer une personne qui ouvre une douzaine de
 * conversations par minute, ce qui est déjà vif, et arrêtent net une boucle.
 * Le seuil est volontairement bas : mieux vaut compter un affichage de trop
 * que d'en perdre un vrai, puisque c'est ce que l'annonceur a payé.
 */
const ANTI_BOUCLE_MS = 5_000;

/**
 * Une vue de plus, et un clic si on en signale un.
 *
 * `nombre` monte à chaque affichage et non une fois par personne : un
 * annonceur achète des affichages, pas des têtes. Le nombre de personnes
 * touchées, c'est le nombre de LIGNES — les deux chiffres sont là.
 */
export async function marquerVue(publiciteId: bigint, userId: string, clic = false): Promise<void> {
  const maintenant = new Date();
  const increment = clic ? { clics: { increment: 1 } } : { nombre: { increment: 1 } };

  /*
   * ⚠️ `updateMany` AVEC LA CONDITION DE TEMPS, et non un `upsert` précédé
   * d'une lecture. Lire puis écrire laisse une fenêtre entre les deux : deux
   * requêtes simultanées liraient la même date ancienne et compteraient toutes
   * les deux. Ici la condition est DANS l'écriture, donc évaluée par la base.
   */
  const touche = await prisma.publiciteVue.updateMany({
    where: {
      publiciteId,
      userId,
      vueLe: { lt: new Date(maintenant.getTime() - ANTI_BOUCLE_MS) },
    },
    data: { vueLe: maintenant, ...increment },
  });
  if (touche.count > 0) return;

  /*
   * Zéro ligne touchée veut dire l'une de deux choses : la personne n'avait
   * jamais vu cette publicité, ou elle vient de la voir il y a moins de cinq
   * secondes. La création tranche — elle échoue sur la clé primaire dans le
   * second cas, et ce refus EST la réponse : on ne compte pas.
   */
  await prisma.publiciteVue
    .create({ data: { publiciteId, userId, nombre: clic ? 0 : 1, clics: clic ? 1 : 0 } })
    .catch(() => undefined);
}
