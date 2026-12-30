/**
 * Démarrage du serveur Next — tâches de fond.
 *
 * Next appelle `register()` une fois par processus. On n'y lance que ce qui
 * DOIT vivre côté API, faute d'accès ailleurs : l'effacement des fichiers à
 * vue unique passe par le module de stockage (TypeScript), que le serveur
 * WebSocket (`ws-server.mjs`, JavaScript pur) ne peut pas importer.
 */
export async function register() {
  // Pas dans le runtime « edge » : ni Prisma ni le stockage n'y tournent.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  /*
   * 🔴 UNE SEULE INSTANCE PORTE CES TÂCHES (04/12/2026).
   *
   * L'API tourne désormais en PLUSIEURS processus derrière nginx. Or `register`
   * est appelée une fois PAR PROCESSUS : sans ce garde, six instances
   * feraient tourner les trois minuteurs ci-dessous six fois.
   *
   * Ce que ça coûterait, mesuré sur le code :
   *  - les diffusions seraient interrogées toutes les 5 secondes au lieu de 30 ;
   *  - les purges, six fois par heure pour le même travail ;
   *  - et surtout le RATTRAPAGE DE BIENVENUE n'est gardé que par un booléen de
   *    module (`rattrapageEnCours`), donc un par processus : six processus
   *    pourraient servir le même lot de comptes en même temps, et quelqu'un
   *    recevrait sa bienvenue plusieurs fois.
   *
   * Les diffusions elles-mêmes résisteraient (`FOR UPDATE SKIP LOCKED`) et les
   * purges sont idempotentes — mais on ne laisse pas une protection dépendre du
   * nombre de processus qu'un fichier de configuration décide.
   *
   * ⚠️ LA POLARITÉ EST VOLONTAIRE : on sort si la variable vaut « 0 », pas si
   * elle est absente. Une variable oubliée laisse donc le comportement
   * d'avant — un déploiement à une seule instance, l'ancien serveur et le
   * développement continuent de fonctionner sans rien déclarer. Seules les
   * instances SUPPLÉMENTAIRES portent `TACHES_DE_FOND=0`. L'inverse aurait fait
   * taire les diffusions en silence le jour où quelqu'un oublie la variable.
   */
  if (process.env.TACHES_DE_FOND === "0") return;

  const { purgerVuesUniques } = await import("@/modules/messaging/vue-unique");

  /*
   * LA PURGE DE SECOURS DES VUES UNIQUES, toutes les 5 minutes.
   *
   * Le chemin normal efface à la fermeture du visionneur. Celle-ci rattrape
   * l'application tuée avant de le dire, et les médias jamais ouverts depuis
   * 14 jours. Un échec n'arrête rien : il sera retenté au tour suivant.
   */
  const tour = () =>
    purgerVuesUniques()
      .then((n) => {
        if (n > 0) console.log(`[vue-unique] fichiers effacés : ${n}`);
      })
      .catch((e) => console.error("[vue-unique] purge :", e));
  setTimeout(tour, 30_000);
  setInterval(tour, 5 * 60 * 1000).unref?.();

  /*
   * LES DIFFUSIONS DU COMPTE OFFICIEL, toutes les 30 secondes (console de
   * gestion, 16/10/2026).
   *
   * Lance les diffusions planifiées arrivées à échéance, et REPREND celles
   * qu'un redémarrage a interrompues (leur verrou expire). Une diffusion
   * immédiate n'attend pas ce tour : sa route la lance juste après avoir
   * répondu — ce tour-ci n'est que le filet.
   */
  const { traiterDiffusionsDues } = await import("@/lib/gestion/diffusions");
  const { poursuivreRattrapage } = await import("@/lib/gestion/bienvenue");
  const { annoncerDecisionsEnseignes } = await import("@/lib/developer/decision-enseigne");
  setInterval(() => {
    // Les décisions sur les enseignes (console OU plateforme partenaires) :
    // le compte officiel prévient le propriétaire (19/12/2026).
    annoncerDecisionsEnseignes()
      .then((n) => {
        if (n > 0) console.log(`[enseignes] annonces envoyées : ${n}`);
      })
      .catch((e) => console.error("[enseignes] annonces :", e));
    traiterDiffusionsDues()
      .then((n) => {
        if (n > 0) console.log(`[diffusion] traitées : ${n}`);
      })
      .catch((e) => console.error("[diffusion] tour :", e));
    // Le rattrapage de la bienvenue demandé depuis la console, s'il reste à faire.
    poursuivreRattrapage()
      .then((n) => {
        if (n > 0) console.log(`[bienvenue] rattrapage : ${n} compte(s) servi(s)`);
      })
      .catch((e) => console.error("[bienvenue] rattrapage :", e));
  }, 30_000).unref?.();

  /*
   * LES WEBHOOKS ET LES NUMÉROS LIÉS (30/12/2026) : les envois à réessayer
   * toutes les 5 secondes (le premier réessai est dû après 10), le reste
   * toutes les 30.
   */
  const { traiterLivraisonsDues } = await import("@/lib/developer/livraisons.mjs");
  const { prisma } = await import("@/lib/prisma");
  let livraisonsEnCours = false;
  setInterval(() => {
    if (livraisonsEnCours) return;
    livraisonsEnCours = true;
    traiterLivraisonsDues(prisma)
      .catch((e: unknown) => console.error("[webhook] réessais :", e))
      .finally(() => {
        livraisonsEnCours = false;
      });
  }, 5_000).unref?.();
  const { entretenirAppareils } = await import("@/lib/numero-lie/appareil");
  const { releverEnAttente } = await import("@/lib/numero-lie/reception");
  const { purgerFichiers } = await import("@/lib/numero-lie/fichiers");
  const { alerterProprietaires } = await import("@/lib/numero-lie/alertes");
  let entretienEnCours = false;
  setInterval(() => {
    if (entretienEnCours) return;
    entretienEnCours = true;
    entretenirAppareils()
      .then(releverEnAttente)
      .then(purgerFichiers)
      .then(alerterProprietaires)
      .catch((e) => console.error("[numéro lié] entretien :", e))
      .finally(() => {
        entretienEnCours = false;
      });
  }, 30_000).unref?.();

  /*
   * LES PURGES DE LA CONSOLE, une fois par heure : chacune décide elle-même si
   * son dernier passage automatique date de plus d'un jour.
   */
  const { purgesAutomatiques } = await import("@/lib/gestion/purges");
  setInterval(() => {
    purgesAutomatiques().catch((e) => console.error("[purges] tour :", e));
  }, 60 * 60 * 1000).unref?.();
}
