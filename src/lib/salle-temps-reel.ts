import http from "node:http";
// Le cote API du PONT INTERNE : d'ici, une route REST peut prevenir une salle
// de reunion ouverte.
//
// POURQUOI CE FICHIER EXISTE. L'API Next.js et le serveur temps reel
// (`ws-server.mjs`) sont DEUX PROCESSUS. Une route qui modifie une reunion ecrit
// en base et n'a aucun acces aux sockets : elles vivent dans l'autre process.
// Les participants deja dans la salle ne voyaient donc rien bouger et devaient
// sortir et revenir. La notification poussee ne comble pas ce trou : elle vise
// des APPAREILS par leur jeton, pas une salle, et ne reveille que les gens
// qu'on vient d'ajouter.
//
// L'autre bout est decrit en tete de la section « PONT INTERNE » de
// `ws-server.mjs`. Il ecoute sur 127.0.0.1 uniquement : l'API et le serveur
// temps reel doivent tourner sur le MEME hote.
//
// REGLE QUI TIENT TOUT LE RESTE : ces fonctions ne LEVENT JAMAIS. Le serveur
// temps reel arrete, le port change, le secret oublie — l'ajout du participant
// a deja ete ecrit en base, il est valide, et la route doit repondre son succes.
// On journalise, on rend `false`, on continue. Un pont casse degrade
// l'affichage ; il ne doit pas casser l'action.

/// PAR DEFAUT, UNE SOCKET DE FICHIER — rien a configurer, rien a faire fuiter.
///
/// Les deux processus vivent sur la meme machine : ils se parlent par un
/// fichier, et ce sont les permissions du systeme qui autorisent. Aucun port
/// n'est ouvert, aucun secret n'existe, donc aucun secret ne peut manquer ni
/// fuiter.
const SOCKET_PONT = process.env.WS_INTERNAL_SOCKET ?? "";

/// LE RESEAU, quand l'API et le serveur temps reel vivent sur deux machines.
///
/// La bascule ne se DEVINE pas — ce processus ne peut pas savoir ou tourne
/// l'autre. C'est la configuration qui la declare : poser cette URL, c'est dire
/// « l'ecouteur est ailleurs ». Le secret devient alors obligatoire des deux
/// cotes, et l'ecouteur d'en face refuse de demarrer sans lui.
const URL_PONT = (process.env.WS_INTERNAL_URL ?? "").replace(/\/+$/, "");
const SECRET_PONT = process.env.WS_INTERNAL_SECRET ?? "";
const PAR_RESEAU = URL_PONT !== "";

/// Le chemin de la socket, quand on n'est pas en reseau. Le meme defaut que
/// `ws-server.mjs`, et pour la meme raison : que le cas courant ne demande
/// AUCUNE variable.
/** Ce que les deux transports rendent en commun. */
interface ReponsePont {
  ok: boolean;
  status: number;
}

/** Par la socket de fichier — le cas courant, sans configuration ni secret. */
function viaSocket(corps: string, chemin: string): Promise<ReponsePont> {
  return new Promise((resoudre, rejeter) => {
    const requete = http.request(
      {
        socketPath: cheminSocket(),
        path: chemin,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(corps),
        },
        timeout: DELAI_MS,
      },
      (rep) => {
        // Le corps est consomme meme si l'on n'en fait rien : une reponse
        // laissee en suspens garde sa connexion ouverte.
        rep.resume();
        rep.on("end", () =>
          resoudre({ ok: (rep.statusCode ?? 0) < 400, status: rep.statusCode ?? 0 }),
        );
      },
    );
    requete.on("timeout", () => requete.destroy(new Error("delai depasse")));
    requete.on("error", rejeter);
    requete.end(corps);
  });
}

/** Par le reseau — deux machines, et le secret devient obligatoire. */
async function viaReseau(corps: string, chemin: string): Promise<ReponsePont> {
  const rep = await fetch(`${URL_PONT}${chemin}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [ENTETE_PONT]: SECRET_PONT,
    },
    body: corps,
    signal: AbortSignal.timeout(DELAI_MS),
    // Next.js instrumente `fetch` : une diffusion rejouee depuis un cache
    // n'aurait aucun sens.
    cache: "no-store",
  });
  await rep.text().catch(() => "");
  return { ok: rep.ok, status: rep.status };
}

// ⚠️ SOUS WINDOWS, UN TUYAU NOMME — ET CE N'EST PAS UN DETAIL DE CONFORT.
//
// 🐛 CONSTATE LE 22/09/2026 : `listen EACCES ... .ws-interne.sock`. Windows
// n'a pas de socket de FICHIER au sens POSIX ; Node y attend un tuyau nomme
// (`\\.\pipe\...`). Le pont interne n'a donc JAMAIS fonctionne sur les
// postes de developpement — en silence, puisqu'il a le droit d'etre absent.
// Tout ce qu'il porte marchait sur le VPS et pas en local, ce qui est la
// pire des situations : on ne peut pas tester ce qu'on livre.
//
// ⚠️ LES DEUX BOUTS DOIVENT CALCULER LE MEME DEFAUT. Le jumeau de ces lignes
// est dans `ws-server.mjs` ; les faire diverger rouvrirait le
// defaut sans rien dire.
//
// ⚠️ UN TUYAU NOMME N'A PAS DE PERMISSIONS DE FICHIER. Il est accessible aux
// autres sessions de la machine, la ou le `chmod 0600` du monde POSIX ferme
// la porte. C'est acceptable sur un poste de developpement, et c'est une
// raison de plus pour que la PRODUCTION reste sous Linux.
function cheminSocket(): string {
  if (SOCKET_PONT) return SOCKET_PONT;
  if (process.platform === "win32") return String.raw`\\.\pipe\alanya-ws-interne`;
  return `${process.cwd()}/.ws-interne.sock`;
}

const CHEMIN_PONT = "/interne/salle/diffuser";

/// La porte des PERSONNES, ouverte le 22/09/2026 pour le chiffrement.
///
/// POURQUOI ELLE EXISTE. Un message chiffre ne passe pas par le WebSocket :
/// sa ligne part en REST, et son TEXTE vit dans des enveloppes deposees juste
/// apres. Le serveur temps reel ne voit donc rien passer et n'a rien a
/// annoncer — c'est l'API qui doit sonner, et seulement une fois le depot
/// fait. Avant, le destinataire serait prevenu d'un message qu'il ne pourrait
/// pas encore lire.
const CHEMIN_PONT_PERSONNES = "/interne/personnes/diffuser";
/// La porte des MESSAGES OFFICIELS (16/10/2026) — voir `livrerMessagesOfficiels`.
const CHEMIN_PONT_OFFICIEL = "/interne/officiel/livrer";
/// La porte des REFUS D'APPEL (07/11/2026) — voir `previensRefusAppel`.
const CHEMIN_PONT_REFUS_APPEL = "/interne/appel/refus";
/// La porte des COUPURES (30/12/2026) — voir `couperEnDirect`.
const CHEMIN_PONT_COUPER = "/interne/personnes/couper";
const ENTETE_PONT = "x-alanya-interne";

/// Delai d'attente. C'est une requete vers un process de la MEME machine : elle
/// se compte en millisecondes ou elle ne reviendra pas. Cette borne existe pour
/// qu'un serveur temps reel vivant mais MUET — bloque, en train de mourir — ne
/// suspende pas derriere lui la requete HTTP d'un utilisateur. Un port ferme,
/// lui, refuse tout de suite et n'attend rien.
const DELAI_MS = 1500;

/**
 * MOTIFS de changement de composition d'une salle.
 *
 * Des CODES, jamais des phrases : le serveur ne rend aucun texte affichable, et
 * l'application parle neuf langues. C'est le client qui traduit.
 *
 * Le vocabulaire est declare ici, en un seul endroit, pour que le web et le
 * mobile parlent du meme evenement avec le meme mot.
 */
export type MotifSalle =
  | "PARTICIPANTS_ADDED"
  | "PARTICIPANT_REMOVED"
  | "ROLE_CHANGED"
  /// Quelqu'un a ete PROPOSE a l'organisateur, qui n'a pas encore tranche.
  | "INVITE_REQUESTED"
  /// L'organisateur a tranche — accepte ou refuse. Le client relit, et la
  /// demande disparait de sa liste dans les deux cas.
  | "INVITE_DECIDED"
  /// Le proposant a retire sa demande avant la decision.
  | "INVITE_CANCELLED";

/// Le verbe unique qui annonce qu'une composition de salle a change.
///
/// UN SEUL TYPE, ET UN MOTIF A L'INTERIEUR — plutot qu'un type par cas. Un
/// client qui ne connait pas encore `ROLE_CHANGED` relira quand meme la reunion
/// en le recevant ; avec un type inconnu, il aurait ignore le message et serait
/// reste sur un ecran perime. Ajouter un motif ne casse donc aucun client
/// deploye.
const VERBE_COMPOSITION = "meeting_participants_changed";

/// Le manque de configuration est signale UNE FOIS. Le repeter a chaque ajout
/// noierait le journal sous la meme ligne, et c'est au demarrage qu'il faut le
/// voir — `ws-server.mjs` le dit deja de son cote.
let manqueDejaSignale = false;

/**
 * Diffuse un verbe dans une salle de reunion.
 *
 * Rend `true` si l'ecouteur interne a accepte la diffusion. `false` couvre tout
 * le reste — pont non configure, process arrete, refus — et n'est JAMAIS une
 * raison de faire echouer l'appelant.
 *
 * ATTENTION A L'ORDRE : appeler cette fonction APRES l'ecriture en base, jamais
 * avant. L'evenement dit « votre copie est perimee, relisez » ; parti trop tot,
 * il enverrait tout le monde relire l'ancienne verite.
 *
 * Volontairement GENERALE : elle ignore ce que le verbe signifie. C'est ce qui
 * lui permet de servir l'exclusion et le changement de role sans changer.
 */
export async function previensLaSalle(params: {
  /// Identifiant de la reunion — la salle, cote serveur temps reel.
  meetingId: number;
  /// Verbe diffuse, de la forme `meeting_*`. L'ecouteur refuse le reste.
  type: string;
  /// Champs joints au message. Des codes et des identifiants, pas de texte
  /// affichable. `type` et `meetingId` sont poses par le serveur et ne peuvent
  /// pas etre ecrases d'ici.
  donnees?: Record<string, unknown>;
  /// Participant a ne pas servir — celui qui a provoque le changement, quand son
  /// propre client a deja la reponse de la route. A ne pas utiliser a la legere :
  /// exclure un utilisateur exclut TOUS ses appareils, y compris ceux qui n'ont
  /// rien demande.
  exclure?: string;
  /// Des gens a prevenir MEME S'ILS NE SONT PAS DANS LA SALLE.
  ///
  /// Le pont ne parlait qu'aux sockets inscrites dans la salle. L'organisateur
  /// qui consulte la fiche de sa reunion sans y etre entre n'y est pas : il ne
  /// voyait donc rien arriver et devait tirer pour rafraichir.
  ///
  /// Ceux qui sont deja dans la salle ne sont pas servis deux fois.
  personnes?: string[];
}): Promise<boolean> {
  const { meetingId, type, donnees, exclure, personnes } = params;

  /*
   * 🔴 LE SECRET N'EST EXIGE QU'EN RESEAU (corrige le 26/08/2026).
   *
   * Ce garde-fou sortait AVANT de choisir le transport, donc sans
   * `WS_INTERNAL_SECRET` le pont refusait TOUJOURS — y compris par la socket de
   * fichier, qui n'utilise aucun secret et qui est le cas courant. Le module
   * annonce pourtant en tete que « le cas courant ne demande AUCUNE variable » :
   * la garde n'avait pas suivi le passage a la socket par defaut.
   *
   * Consequence mesuree : le pont n'a jamais rien envoye, et les ecrans deja
   * ouverts ne se rafraichissaient pas — le defaut meme qu'il devait corriger.
   * L'ecouteur d'en face, lui, avait la bonne condition
   * (`if (PONT_PAR_RESEAU && !pontSecretValide(...))`).
   *
   * ⚠️ EN RESEAU IL RESTE OBLIGATOIRE, et des deux cotes : la requete traverse
   * alors une vraie interface, et l'ecouteur refuse de demarrer sans lui.
   */
  if (PAR_RESEAU && !SECRET_PONT) {
    if (!manqueDejaSignale) {
      manqueDejaSignale = true;
      console.warn(
        "[salle] WS_INTERNAL_URL est pose mais WS_INTERNAL_SECRET manque : les " +
          "salles ouvertes ne seront pas prevenues des changements faits depuis " +
          "l'API. Les actions restent valides.",
      );
    }
    return false;
  }

  try {
    const corps = JSON.stringify({
      salle: meetingId,
      type,
      donnees,
      exclure,
      ...(personnes && personnes.length > 0 ? { personnes } : {}),
    });
    const reponse = PAR_RESEAU
      ? await viaReseau(corps, CHEMIN_PONT)
      : // `fetch` ne sait PAS joindre une socket de fichier : il refuse le
        // schema `unix:` par « unknown scheme » — verifie a l'execution, la
        // forme `unix:/chemin:/route` est une convention de curl, pas de Node.
        // `http.request` avec `socketPath`, lui, le fait nativement.
        await viaSocket(corps, CHEMIN_PONT);
    if (!reponse.ok) {
      console.error(
        `[salle] pont temps reel : HTTP ${reponse.status} pour ${type} (reunion ${meetingId})`,
      );
      return false;
    }
    return true;
  } catch (e) {
    // Serveur temps reel arrete, port ferme, delai depasse. L'action de
    // l'utilisateur est deja faite et le reste : on ne fait que perdre le
    // rafraichissement immediat des ecrans deja ouverts.
    const raison = e instanceof Error ? e.message : String(e);
    console.error(
      `[salle] pont temps reel injoignable pour ${type} (reunion ${meetingId}) : ${raison}`,
    );
    return false;
  }
}

/**
 * Annonce que la COMPOSITION d'une salle a change — ajout, exclusion, role.
 *
 * ON ENVOIE UN CODE, PAS LA LISTE, et c'est le coeur de la decision.
 *
 * Envoyer la liste complete eviterait un aller-retour, et c'est son seul
 * avantage. Ce qu'il coute :
 *
 *  - DEUX CLIENTS, DEUX FUSIONS. Le web et le mobile rangent les participants
 *    chacun dans sa propre representation. Une liste poussee doit etre fusionnee
 *    dans chacune, avec ses regles a elle — et deux fusions ecrites
 *    separement finissent par diverger sur les cas tordus.
 *  - L'ORDRE N'EST PAS GARANTI. Deux ajouts rapproches produisent deux listes ;
 *    celle qui arrive en dernier n'est pas forcement la plus recente, et le
 *    client afficherait durablement un etat perime. Un « ca a change » est
 *    idempotent : quel que soit l'ordre, la derniere relecture rapporte la
 *    verite.
 *  - UNE SECONDE SOURCE DE VERITE. La liste voyagerait alors par deux chemins,
 *    la route REST et la socket, qui devraient rester d'accord pour toujours.
 *
 * Le message ne porte donc que de quoi decider de relire : un motif, qui l'a
 * provoque, et combien de lignes bougent. Les clients rechargent la reunion par
 * `GET /api/meetings/:id` — la MEME source pour tout le monde.
 *
 * Le prix, assume : un aller-retour par client. Ces evenements sont rares — un
 * organisateur qui ajoute quelqu'un — sans commune mesure avec la signalisation
 * WebRTC qui traverse la meme salle en continu.
 */
export async function previensChangementParticipants(params: {
  meetingId: number;
  motif: MotifSalle;
  /// Qui a provoque le changement. Deja connu de toute la salle ; sert au client
  /// a formuler son avis sans avoir a le deviner.
  parUserId: string;
  /// Combien de participants sont concernes. Un nombre, pas une liste : de quoi
  /// afficher un avis tout de suite, rien a fusionner.
  nombre?: number;
  /// Ceux qui doivent savoir meme hors de la salle — typiquement l'organisateur
  /// devant la fiche de sa reunion, et le proposant devant la sienne.
  personnes?: string[];
}): Promise<boolean> {
  return previensLaSalle({
    meetingId: params.meetingId,
    type: VERBE_COMPOSITION,
    donnees: {
      motif: params.motif,
      parUserId: params.parUserId,
      ...(typeof params.nombre === "number" ? { nombre: params.nombre } : {}),
    },
    personnes: params.personnes,
  });
}

/**
 * Annonce qu'une DEMANDE D'INVITATION a bouge : posee, tranchee, ou retiree.
 *
 * 🔴 CE N'EST PAS UNE DIFFUSION A LA SALLE, et c'est toute la difference avec
 * la fonction du dessus. Une demande en attente ne regarde que DEUX personnes :
 * l'organisateur, qui tranche, et le proposant, qui l'a faite. Les autres
 * participants n'ont pas a savoir qui a ete propose, ni ce qui a ete refuse —
 * c'est la regle que la route GET applique deja, et la diffuser a la salle la
 * contredirait.
 *
 * ⚠️ La personne PROPOSEE n'est jamais dans la liste : tant que l'organisateur
 * n'a pas accepte, elle n'existe pas pour cette reunion, et un refus doit lui
 * rester invisible.
 *
 * On reutilise le meme verbe que la composition — `meeting_participants_changed`
 * — parce que le client en fait la meme chose : il relit. Le motif dit lequel
 * des trois cas, et un client qui ne connait pas encore ces motifs relira quand
 * meme, ce qui est le bon comportement.
 */
export async function previensDemandeInvitation(params: {
  meetingId: number;
  motif: Extract<
    MotifSalle,
    "INVITE_REQUESTED" | "INVITE_DECIDED" | "INVITE_CANCELLED"
  >;
  /// Qui a provoque le changement : le proposant, ou l'organisateur.
  parUserId: string;
  /// L'organisateur et le proposant. Les doublons sont absorbes plus loin.
  destinataires: string[];
}): Promise<boolean> {
  /*
   * `exclure` N'EST PAS UTILISE ICI, volontairement.
   *
   * Celui qui agit a deja la reponse de la route — mais seulement sur
   * L'APPAREIL d'ou il a agi. Exclure un utilisateur exclut TOUS ses appareils :
   * son second telephone, resté ouvert sur la fiche, garderait une liste
   * perimee. L'aller-retour de trop coute moins cher que cet ecran-la.
   */
  return previensLaSalle({
    meetingId: params.meetingId,
    type: VERBE_COMPOSITION,
    donnees: { motif: params.motif, parUserId: params.parUserId },
    personnes: params.destinataires,
  });
}

/* ══════════════════ PREVENIR DES PERSONNES ══════════════════ */

/**
 * Sonne chez des gens nommement — sans salle, sans reunion.
 *
 * 🔴 LA TRAME EST UNE SONNETTE, PAS UN CONTENU. Elle dit « quelque chose est
 * arrive pour vous, relisez » et rien de plus. C'est ce qui la rend sans
 * risque : elle ne transporte aucun texte, donc rien qui doive rester secret,
 * et un client qui la manque ne perd rien — il relevera a sa prochaine
 * ouverture. Le bus n'est jamais la seule trace d'un fait ; la base l'est.
 *
 * ⚠️ ATTENTION A L'ORDRE, ET ICI PLUS QU'AILLEURS : appeler APRES le depot des
 * enveloppes, jamais entre la creation de la ligne et le depot. Parti trop tot,
 * l'avis enverrait le destinataire relever du vide, et il ne serait pas
 * rappele une seconde fois.
 *
 * Rend `true` si l'ecouteur a accepte. `false` couvre tout le reste — pont non
 * configure, process arrete, personne de connecte — et n'est JAMAIS une raison
 * de faire echouer l'appelant. Ne leve pas.
 */
/**
 * Fait livrer des messages écrits par le compte officiel (diffusions,
 * bienvenue) : trame `message` aux connectés, push aux autres.
 *
 * Le serveur WebSocket relit chaque message et refuse ce qui ne vient pas du
 * compte officiel — voir `PONT_CHEMIN_OFFICIEL` dans `ws-server.mjs`. Rend le
 * nombre de messages remis au pont ; `0` s'il est injoignable : les messages
 * sont écrits, ils s'afficheront à la prochaine ouverture de l'application.
 *
 * `apercu` remplace le texte du message dans la notification.
 */
export async function livrerMessagesOfficiels(messageIds: string[], apercu?: string): Promise<number> {
  return livrerParLePont(messageIds, { apercu });
}

/**
 * Livre des messages EN CLAIR écrits par le logiciel d'un numéro lié
 * (30/12/2026) : au correspondant, et aux appareils connectés du compte.
 */
export async function livrerMessagesDuLogiciel(messageIds: string[]): Promise<number> {
  return livrerParLePont(messageIds, { logiciel: true });
}

async function livrerParLePont(messageIds: string[], options: Record<string, unknown>): Promise<number> {
  if (messageIds.length === 0) return 0;
  if (PAR_RESEAU && !SECRET_PONT) return 0;
  let livres = 0;
  for (let i = 0; i < messageIds.length; i += 500) {
    try {
      const corps = JSON.stringify({ messageIds: messageIds.slice(i, i + 500), ...options });
      const reponse = PAR_RESEAU
        ? await viaReseau(corps, CHEMIN_PONT_OFFICIEL)
        : await viaSocket(corps, CHEMIN_PONT_OFFICIEL);
      if (reponse.ok) livres += Math.min(500, messageIds.length - i);
    } catch {
      // Pont injoignable : voir ci-dessus, rien à rattraper.
    }
  }
  return livres;
}

/**
 * Ferme TOUT DE SUITE les connexions en direct d'un compte bloqué (30/12/2026).
 *
 * Ses jetons sont déjà révoqués ; sans ceci, une socket ouverte continuait de
 * recevoir les messages jusqu'à 15 minutes. Le serveur temps réel relit
 * lui-même les appareils en base, et refuse de couper quelqu'un qui a encore
 * une session ouverte : cette porte ne peut déconnecter personne à elle seule.
 *
 * Ne lève jamais : la révocation en base reste la garantie de fond.
 */
export async function couperEnDirect(userId: string, raison: "blocage" | "effacement"): Promise<boolean> {
  if (PAR_RESEAU && !SECRET_PONT) return false;
  try {
    const corps = JSON.stringify({ userId, raison });
    const r = PAR_RESEAU ? await viaReseau(corps, CHEMIN_PONT_COUPER) : await viaSocket(corps, CHEMIN_PONT_COUPER);
    return r.ok;
  } catch {
    return false;
  }
}

export async function previensDesPersonnes(params: {
  /// Les comptes a prevenir. Tous leurs appareils connectes recevront la trame.
  personnes: string[];
  /// Verbe diffuse, de la forme `e2ee_*`. L'ecouteur refuse le reste.
  type: string;
  /// Champs joints. Des identifiants, jamais de texte lisible.
  donnees?: Record<string, unknown>;
}): Promise<boolean> {
  const { personnes, type, donnees } = params;
  if (personnes.length === 0) return false;
  if (PAR_RESEAU && !SECRET_PONT) return false;

  try {
    const corps = JSON.stringify({ personnes, type, donnees });
    const reponse = PAR_RESEAU
      ? await viaReseau(corps, CHEMIN_PONT_PERSONNES)
      : await viaSocket(corps, CHEMIN_PONT_PERSONNES);
    return reponse.ok;
  } catch {
    /*
     * ⚠️ SILENCIEUX, CONTRAIREMENT A LA DIFFUSION EN SALLE.
     *
     * Celle-ci part a CHAQUE message chiffre. Journaliser un pont injoignable
     * a chaque envoi noierait le journal sous la meme ligne, alors que la
     * consequence est benigne et deja connue : le destinataire relevera un peu
     * plus tard. Le demarrage, lui, dit deja si le pont est la.
     */
    return false;
  }
}

/**
 * Annonce au serveur temps réel qu'un refus d'appel vient d'être enregistré
 * par l'API (07/11/2026).
 *
 * 🐛 CE QU'IL CORRIGE. `POST /api/calls/:id/reject` ne faisait qu'écrire en
 * base : l'appelant n'apprenait le refus que par la trame `call_state` que
 * l'application du destinataire envoie ENSUITE sur son socket. Application
 * tuée, ce socket n'existe pas — le refus pris sur l'écran d'appel natif
 * partait par l'API seule, et chez l'appelant ça sonnait jusqu'au bout.
 *
 * Le serveur temps réel relit l'appel en base et ne diffuse que ce qui y est
 * réellement écrit : cette porte ne peut rien terminer d'elle-même.
 *
 * Ne lève jamais : le refus est déjà enregistré, la route répond son succès.
 */
export async function previensRefusAppel(params: {
  callId: string;
  userId: string;
}): Promise<boolean> {
  if (PAR_RESEAU && !SECRET_PONT) return false;
  try {
    const corps = JSON.stringify({ callId: params.callId, userId: params.userId });
    const reponse = PAR_RESEAU
      ? await viaReseau(corps, CHEMIN_PONT_REFUS_APPEL)
      : await viaSocket(corps, CHEMIN_PONT_REFUS_APPEL);
    if (!reponse.ok) console.warn(`[pont] refus d'appel non diffusé : HTTP ${reponse.status}`);
    return reponse.ok;
  } catch (e) {
    console.warn(`[pont] refus d'appel non diffusé : ${(e as Error)?.message ?? e}`);
    return false;
  }
}
