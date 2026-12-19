import { prisma } from "@/lib/prisma";
import { MEMBRE_ACTIF } from "@/lib/appartenance.mjs";
import { apercuMessage, codeTypeDernierMessage, tronqueContenu } from "@/lib/message-payload.mjs";
import { stickerPourEnvoi } from "@/lib/sticker-message.mjs";
import { peutVoirStatutsDe } from "@/lib/statut-visibilite";
import { TYPES_VUE_UNIQUE } from "@/modules/messaging/vue-unique";
import { refusMediaEnClair } from "@/lib/e2ee-clair.mjs";
import { refusAnnonce } from "@/lib/groupe-droits.mjs";
import { ecritureVersOfficiel } from "@/lib/compte-officiel.mjs";
import type { ChargeGroupe } from "@/lib/e2ee-groupe-charge";
import { etatArrivees } from "@/lib/e2ee-v2";
import { notifierMessageEntrant } from "@/lib/developer/webhook-entrant.mjs";

/* Une mémoire de 5 s par groupe et par version : l'état se recalcule au plus
   une fois par rafale de messages, et une nouvelle version change la clé. */
const memoireRotation = new Map<string, { le: number; bloque: boolean }>();
async function rotationBloqueEnvoi(convId: string, cleVersion: number): Promise<boolean> {
  const cle = `${convId}:${cleVersion}`;
  const connu = memoireRotation.get(cle);
  if (connu && Date.now() - connu.le < 5_000) return connu.bloque;
  let bloque = false;
  try {
    const e = await etatArrivees(convId, cleVersion);
    bloque = e.rotationArrivee && e.rotationPossible;
  } catch {
    bloque = false;
  }
  if (memoireRotation.size > 5_000) memoireRotation.clear();
  memoireRotation.set(cle, { le: Date.now(), bloque });
  return bloque;
}

/**
 * LE CŒUR D'ENVOI D'UN MESSAGE — partagé par la route de conversation et par
 * l'API v1.
 *
 * 🔴 POURQUOI IL EXISTE. `POST /api/v1/messages/send` avait sa propre copie de
 * cette séquence, et elle en avait perdu QUATRE morceaux en chemin :
 *
 * 1. **Aucun contrôle de blocage.** Un porteur de clé pouvait écrire à
 *    quelqu'un qui l'avait bloqué — ce que le client refuse, ce que le
 *    WebSocket refuse, et ce que la route HTTP refuse aussi. L'API était la
 *    seule porte restée ouverte.
 * 2. **Les messages éphémères étaient ignorés** : `expiresAt` n'était jamais
 *    posé, donc un message envoyé par l'API dans une conversation à
 *    effacement automatique y restait pour toujours.
 * 3. **Les médias étaient liés à la main** (`mediaFile.create` avec une taille
 *    inventée) au lieu de la relation `media: { connect: … }`.
 * 4. **`lastMessageType` et `lastMessageStatus` n'étaient pas écrits**, alors
 *    que les trois clients s'en servent pour l'icône de la liste.
 *
 * Une copie perd toujours quelque chose. Celle-ci en avait perdu quatre choses
 * en un seul fichier — d'où cette fonction, qui est désormais **le seul endroit
 * où un message naît** hors du WebSocket et du transfert.
 */

/** Les types qu'un appelant peut créer. `SYSTEM` est réservé au serveur. */
export type TypeMessage =
  | "TEXT"
  | "IMAGE"
  | "FILE"
  | "AUDIO"
  | "VIDEO"
  | "CONTACT"
  | "LOCATION"
  | "STICKER";

export type ResultatEnvoi =
  | { ok: true; message: Awaited<ReturnType<typeof creerLigneMessage>> }
  | {
      ok: false;
      motif:
        | "BLOQUE"
        | "MEDIA_ETRANGER"
        | "CONTENU_TROP_LONG"
        // La conversation est chiffree : ce chemin-la ne peut pas y ecrire.
        | "CONVERSATION_CHIFFREE"
        // Le chemin chiffre a presente du texte, ce qu il ne doit jamais faire.
        | "CONTENU_EN_CLAIR"
        // Groupe en mode annonce : seuls les admins écrivent (01/11/2026).
        | "ADMINS_SEULS"
        // Le message cité n'est pas dans cette conversation.
        | "CITATION_ETRANGERE"
        | "VUE_UNIQUE_INVALIDE"
        // Groupe chiffré : charge absente, ou présente hors d'un groupe chiffré.
        | "CHARGE_GROUPE_INVALIDE"
        // Groupe chiffré : la clé a changé depuis que le client a chiffré.
        | "VERSION_PERIMEE"
        // Groupe chiffré : l'appareil signataire n'a pas d'identité publiée.
        | "APPAREIL_INCONNU"
        // Groupe chiffré : l'identifiant tiré par l'appareil est déjà pris.
        | "ID_DEJA_PRIS"
        // On ne répond pas au compte officiel (`compte-officiel.mjs`).
        | "COMPTE_OFFICIEL"
        // Sticker en clair refusé (`sticker-message.mjs`) : voir `codeSticker`.
        | "STICKER_REFUSE";
      codeSticker?: string;
    };

/** Isolée pour que `ResultatEnvoi` puisse en déduire le type de retour exact. */
function creerLigneMessage(data: Parameters<typeof prisma.message.create>[0]["data"]) {
  return prisma.message.create({ data, include: { media: true, mentions: true } });
}

/**
 * Les mentions RÉELLEMENT retenues pour un message.
 *
 * 🔴 FILTRÉES SUR LES PARTICIPANTS, et c'est la garde de sécurité de la
 * fonction : le client envoie des identifiants, et rien n'empêcherait d'y
 * glisser celui de quelqu'un qui n'est pas dans le groupe. Une mention
 * acceptée telle quelle enverrait alors une notification à un inconnu, en lui
 * apprenant l'existence d'une conversation à laquelle il n'appartient pas.
 *
 * ⚠️ HORS GROUPE, AUCUNE MENTION N'EST RETENUE. Mentionner la seule autre
 * personne d'un tête-à-tête ne veut rien dire, et le client ne le propose pas :
 * accepter la charge quand même laisserait entrer par l'API ce que l'écran
 * interdit.
 *
 * Le libellé est tronqué à la longueur de la colonne plutôt que refusé : un nom
 * trop long est un défaut d'affichage, pas une raison de perdre le message.
 */
async function mentionsRetenues(params: {
  convId: string;
  expediteurId: string;
  demandees: { userId: string; libelle: string }[];
}): Promise<{ userId: string; libelle: string }[]> {
  const { convId, expediteurId, demandees } = params;
  if (demandees.length === 0) return [];

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    select: { isGroup: true },
  });
  if (!conv?.isGroup) return [];

  const membres = new Set(
    (
      await prisma.participant.findMany({
        where: { convId, ...MEMBRE_ACTIF },
        select: { userId: true },
      })
    ).map((p) => p.userId),
  );

  const vus = new Set<string>();
  const retenues: { userId: string; libelle: string }[] = [];
  for (const m of demandees) {
    // Se mentionner soi-même n'a pas de sens et se notifierait tout seul.
    if (m.userId === expediteurId) continue;
    if (!membres.has(m.userId)) continue;
    if (vus.has(m.userId)) continue;
    vus.add(m.userId);
    retenues.push({ userId: m.userId, libelle: m.libelle.slice(0, 80) });
  }
  return retenues;
}

/**
 * Crée un message, met à jour la conversation et les compteurs de non-lus.
 *
 * Ne notifie personne : la diffusion temps réel appartient au WebSocket et la
 * notification poussée à l'appelant qui en a besoin (l'API v1 en a besoin, la
 * route de conversation non — son client est déjà à l'écran).
 */
export async function creerMessage(params: {
  convId: string;
  expediteurId: string;
  type: TypeMessage;
  content?: string | null;
  mediaId?: string;
  mediaIds?: string[];
  replyToId?: string;
  /// Le statut auquel ce message répond.
  ///
  /// ⚠️ LE CLIENT N'ENVOIE QU'UN IDENTIFIANT ; l'aperçu est recopié ICI depuis
  /// la base, après contrôle de visibilité. Laisser le client fournir le texte
  /// et l'image aurait permis de fabriquer une citation qui n'a jamais existé.
  statutCite?: string;
  /// Les comptes visés par une mention `@`, tels que le client les annonce.
  /// Filtrés par [mentionsRetenues] avant d'être écrits.
  mentions?: { userId: string; libelle: string }[];
  /// Le message mentionne TOUT le groupe. Ignoré hors groupe.
  mentionneTous?: boolean;
  /// Le texte tapé après le « @ », sans le « @ ». Sert au surlignage.
  mentionTousLibelle?: string;
  /// L'appel que ce message PROLONGE : une messagerie vocale laissée après un
  /// appel sans réponse.
  ///
  /// ⚠️ LES CONTRÔLES N'ONT PAS LIEU ICI mais chez l'appelant — la route de
  /// dépôt — qui seule peut vérifier que l'appel existe, qu'il n'a pas été
  /// décroché, que le déposant en est bien l'appelant et qu'aucun message ne
  /// l'a déjà prolongé. Cette fonction ne fait qu'écrire ce qu'on lui donne.
  callId?: string;
  /// Boutons d'action, posés par le serveur seul (bienvenue de la console).
  boutons?: { label: string; action: "url" | "route"; target: string }[];
  /// Ce message est-il l'enveloppe VIDE d'un contenu chiffré ?
  ///
  /// 🔴 SEUL LE CHEMIN CHIFFRÉ A LE DROIT D'ÉCRIRE DANS UNE CONVERSATION
  /// CHIFFRÉE, et il le fait sans contenu : le texte vit dans
  /// `e2ee_enveloppes`, jamais ici.
  ///
  /// ⚠️ CE DRAPEAU N'EST PAS UNE PERMISSION QU'ON S'ACCORDE : il dit « je
  /// n'apporte pas de texte ». La garde ci-dessous refuse quand même si un
  /// contenu l'accompagne.
  chiffre?: boolean;
  vueUnique?: boolean;
  /// Le chiffré d'un message de GROUPE chiffré (cours, chapitre 32), déjà lu
  /// par `lireChargeGroupe`. Un seul corps pour tous les membres.
  groupe?: ChargeGroupe;
  /// L'identifiant tiré par l'appareil — groupe chiffré seulement, et alors
  /// obligatoire : il est signé dans le chiffré (`idMessageClient`).
  id?: string;
}): Promise<ResultatEnvoi> {
  const { convId, expediteurId, type, replyToId } = params;

  // La mention collective n'a de sens qu'en GROUPE, et le libellé est
  // indispensable au surlignage : sans lui, rien à mettre en évidence.
  const conversation = await prisma.conversation.findUnique({
    where: { id: convId },
    select: { isGroup: true, e2eeActif: true, cleVersion: true },
  });

  // Personne ne répond au compte officiel ; lui seul écrit dans ses fils.
  if (await ecritureVersOfficiel(prisma, convId, expediteurId)) {
    return { ok: false, motif: "COMPTE_OFFICIEL" };
  }

  // MODE ANNONCE (01/11/2026) : dans un groupe où seuls les admins écrivent.
  if (conversation?.isGroup && (await refusAnnonce(prisma, convId, expediteurId))) {
    return { ok: false, motif: "ADMINS_SEULS" };
  }

  /*
   * 🔴 ON N'ÉCRIT PAS EN CLAIR DANS UNE CONVERSATION CHIFFRÉE.
   *
   * 🐛 TROU RÉEL, TROUVÉ EN RELISANT CE QUI ÉCRIT DES MESSAGES. Rien
   * n'empêchait la route ordinaire NI l'API v1 des entreprises de déposer du
   * texte en clair dans une conversation marquée `e2eeActif`. L'écran aurait
   * annoncé « chiffrée » pendant que le serveur rangeait le contenu lisible à
   * côté — la pire des situations, puisqu'elle ment à l'utilisateur au lieu de
   * simplement échouer.
   *
   * ⚠️ LA GARDE VIT ICI PARCE QUE QUATRE ROUTES PASSENT PAR CETTE FONCTION :
   * le fil ordinaire, l'API v1 des messages, celle des médias, et le dépôt de
   * messagerie vocale. La poser dans chacune, c'est accepter qu'une cinquième
   * l'oublie — et c'est exactement ainsi que les trois oublis du répondeur sont
   * nés.
   *
   * 🔴 CE QUE CE REFUS RÉVÈLE, ET QU'IL FAUT REGARDER EN FACE : l'API v1 ne
   * POURRA jamais écrire dans une conversation chiffrée. Une entreprise qui
   * envoie par clé d'API n'a aucune identité cryptographique, donc aucune
   * session, donc rien à chiffrer avec. Ce n'est pas une limite à lever plus
   * tard : c'est ce que le bout en bout signifie.
   */
  if (conversation?.e2eeActif === true) {
    if (params.chiffre !== true) {
      return { ok: false, motif: "CONVERSATION_CHIFFREE" };
    }
    if ((params.content ?? "").trim() !== "") {
      // Le drapeau dit « pas de texte » ; du texte l'accompagne. On refuse
      // plutôt que de choisir à la place de l'appelant.
      return { ok: false, motif: "CONTENU_EN_CLAIR" };
    }
  }

  /*
   * 🔴 UN GROUPE CHIFFRÉ EXIGE SON CORPS, ET RIEN D'AUTRE NE LE PORTE.
   *
   * Dans un groupe, le texte ne voyage pas en enveloppes (une par appareil,
   * trois cents fois) mais en UN chiffré, écrit ici avec la ligne du message.
   * Sans corps, la ligne serait un message vide que personne ne pourrait
   * jamais lire ; un corps hors d'un groupe chiffré n'aurait aucune clé pour
   * l'ouvrir.
   *
   * ⚠️ LA VERSION DOIT ÊTRE LA COURANTE. Après une exclusion, l'ancienne clé
   * est connue de l'exclu : écrire encore avec elle, c'est lui écrire. Le
   * client qui reçoit `VERSION_PERIMEE` attend le nouveau trousseau et
   * rechiffre. (Une exclusion qui tomberait ENTRE ce contrôle et l'écriture
   * laisse passer un message en version n : l'exclu a la clé mais plus
   * l'accès au fil — le serveur ne le lui sert plus.)
   */
  const groupeChiffre = conversation?.e2eeActif === true && conversation.isGroup === true;
  const groupe = params.groupe;
  if (groupeChiffre !== (groupe !== undefined)) {
    return { ok: false, motif: "CHARGE_GROUPE_INVALIDE" };
  }
  /*
   * L'IDENTIFIANT TIRÉ PAR L'APPAREIL : obligatoire en groupe chiffré, et
   * permis — sans charge de groupe — dans un fil chiffré À DEUX.
   *
   * ⚠️ CE SECOND CAS N'EST OUVERT QU'À LA PUBLICATION DIFFÉRÉE d'un envoi en
   * morceaux (10/10/2026). Ses enveloppes, préparées avant que le fichier ait
   * fini d'arriver, scellent déjà l'identifiant du message : il faut donc le
   * connaître d'avance. La route REST, elle, ne transmet un `id` qu'avec une
   * charge de groupe (`idClient`) : rien ne change pour elle.
   */
  const filChiffreADeux = conversation?.e2eeActif === true && conversation.isGroup !== true;
  if (groupe !== undefined && params.id === undefined) {
    return { ok: false, motif: "CHARGE_GROUPE_INVALIDE" };
  }
  if (params.id !== undefined && groupe === undefined && !filChiffreADeux) {
    return { ok: false, motif: "CHARGE_GROUPE_INVALIDE" };
  }
  if (params.id !== undefined) {
    const pris = await prisma.message.findUnique({ where: { id: params.id }, select: { id: true } });
    if (pris) return { ok: false, motif: "ID_DEJA_PRIS" };
  }
  if (groupe) {
    if (groupe.version !== conversation!.cleVersion) return { ok: false, motif: "VERSION_PERIMEE" };
    /*
     * 🔴 UNE VERSION QUE CONNAÎT QUELQU'UN QUI EST PARTI, OU QU'UN ARRIVANT NE
     * PEUT PAS LIRE (11/12/2026, décision du user) : refusée comme périmée.
     * L'application met le message en attente, tire la nouvelle version (ou
     * attend qu'un autre membre la tire) et le renvoie. Seulement si un membre
     * a une application qui sait la tirer — sinon le groupe serait bloqué.
     */
    if (await rotationBloqueEnvoi(params.convId, conversation!.cleVersion)) {
      return { ok: false, motif: "VERSION_PERIMEE" };
    }
    const identite = await prisma.e2eeIdentite.findUnique({
      where: { userId_deviceId: { userId: expediteurId, deviceId: groupe.appareil } },
      select: { id: true },
    });
    if (!identite) return { ok: false, motif: "APPAREIL_INCONNU" };
  }
  const mentionneTous =
    params.mentionneTous === true &&
    conversation?.isGroup === true &&
    (params.mentionTousLibelle ?? "").trim() !== "";

  /*
   * ⚠️ RAMENÉ À LA LONGUEUR DE LA COLONNE AVANT TOUT LE RESTE.
   *
   * `message.content` est un VARCHAR(500) depuis le 25/08/2026 : PostgreSQL
   * REFUSE une valeur plus longue (erreur 22001), il ne la coupe pas. Un texte
   * de 600 caractères serait donc devenu une erreur 500 en bout de course,
   * après le contrôle de blocage, la vérification des médias et la lecture du
   * TTL — trois requêtes pour rien, et un message perdu.
   *
   * La coupe se fait ICI et non dans les schémas zod des appelants : c'est le
   * seul endroit que traversent les trois portes HTTP (conversation, API v1,
   * média v1). Le poser dans les schémas aurait laissé la troisième dehors.
   */
  const longueur = tronqueContenu(type, params.content ?? null);
  if (longueur.refuse) return { ok: false, motif: "CONTENU_TROP_LONG" };
  let content = params.vueUnique === true ? null : longueur.contenu;

  /*
   * Un STICKER EN CLAIR (24/10/2026) : le serveur relit tout en base et
   * réécrit la charge. Dans un fil chiffré, il n'a pas la charge et ne
   * contrôle rien — c'est le contrat d'Alanya2026 (`stickerMessage.js`).
   */
  if (type === "STICKER" && params.chiffre !== true) {
    const s = await stickerPourEnvoi(prisma, content, expediteurId);
    if (!s.ok) return { ok: false, motif: "STICKER_REFUSE", codeSticker: s.code };
    content = s.contenu;
  }

  /*
   * Blocage. On répond par un refus, jamais par un faux succès : mentir à
   * l'appelant n'est pas le rôle de l'API. Le contrôle ne vaut que pour un
   * tête-à-tête — dans un groupe, un blocage entre deux membres ne retire la
   * parole à personne.
   */
  const participants = await prisma.participant.findMany({
    where: { convId, ...MEMBRE_ACTIF },
    select: { userId: true },
  });
  if (participants.length === 2) {
    const autre = participants.find((p) => p.userId !== expediteurId)?.userId;
    if (autre) {
      const blocage = await prisma.blocked.findFirst({
        where: {
          OR: [
            { alanyaID: expediteurId, idCallerBlock: autre },
            { alanyaID: autre, idCallerBlock: expediteurId },
          ],
        },
        select: { idBlock: true },
      });
      if (blocage) return { ok: false, motif: "BLOQUE" };
    }
  }

  /*
   * 🔴 ON NE CITE QU'UN MESSAGE DE CETTE CONVERSATION.
   *
   * 🐛 `replyToId` N'ÉTAIT JAMAIS VÉRIFIÉ, et la citation se résout par le
   * seul identifiant à la lecture : Bob, dans SON fil, citait un message
   * d'Alice à Carole, et le serveur lui rendait le texte cité. Même famille
   * que le transfert d'un message étranger (H-3), par une autre porte.
   * Prouvé par `scripts/e2ee-clair-banc.mjs` ④ le 28/09/2026.
   */
  if (replyToId) {
    const cite = await prisma.message.findFirst({
      where: { id: replyToId, convId },
      select: { id: true },
    });
    if (!cite) return { ok: false, motif: "CITATION_ETRANGERE" };
  }

  /*
   * ⚠️ LES MÉDIAS DOIVENT APPARTENIR À L'EXPÉDITEUR.
   *
   * `media: { connect: { id } }` accepte n'importe quel identifiant existant :
   * sans ce contrôle, connaître l'UUID d'un fichier suffit à le rattacher à son
   * propre message, donc à le faire lire par le contrôle d'accès de
   * `/api/media/:id` — qui autorise les participants du message porteur.
   * Un identifiant n'est pas un secret ; c'est la propriété qui l'est.
   *
   * (Le TRANSFERT de message ne passe pas par ici : il recopie légitimement le
   * média d'autrui et garde son propre chemin.)
   */
  const idsMedias = params.mediaIds?.length ? params.mediaIds : params.mediaId ? [params.mediaId] : [];
  if (idsMedias.length > 0) {
    const possedes = await prisma.mediaFile.count({
      where: { id: { in: idsMedias }, ownerId: expediteurId },
    });
    if (possedes !== idsMedias.length) return { ok: false, motif: "MEDIA_ETRANGER" };

    /*
     * 🔴 UN MÉDIA À VUE UNIQUE NE REPART PAS. Le rattacher à un nouveau
     * message (transfert, renvoi) le DÉPLACERAIT — `connect` change sa ligne
     * de message — et le rendrait lisible sans limite à de nouveaux
     * destinataires, alors qu'il devait disparaître après une vue.
     */
    const deVueUnique = await prisma.mediaFile.count({
      where: { id: { in: idsMedias }, message: { is: { vueUnique: true } } },
    });
    if (deVueUnique > 0) return { ok: false, motif: "MEDIA_ETRANGER" };

    /*
     * 🔴 FIL CHIFFRÉ : CHAQUE FICHIER DOIT ÊTRE CHIFFRÉ (lot D, chapitre 26).
     *
     * Le drapeau `chiffre: true` de l'appel dit « pas de texte en clair » ;
     * il ne dit rien des fichiers. Sans ce contrôle, le chemin chiffré
     * lui-même pouvait rattacher une photo EN CLAIR à un fil chiffré. On lit
     * le drapeau des fichiers en BASE, posé au téléversement — jamais la
     * parole du client.
     */
    if (conversation?.e2eeActif === true) {
      const fichiers = await prisma.mediaFile.findMany({
        where: { id: { in: idsMedias } },
        select: { chiffre: true },
      });
      if (refusMediaEnClair({ filChiffre: true, medias: fichiers })) {
        return { ok: false, motif: "CONVERSATION_CHIFFREE" };
      }
    }
  }

  /*
   * LA VUE UNIQUE : une photo, une vidéo ou un vocal, UN seul fichier, SANS
   * légende — comme WhatsApp. Une légende resterait lisible dans la bulle, la
   * liste des discussions et la notification bien après l'effacement du
   * média ; un lot de photos n'aurait pas une seule « vue ».
   */
  const vueUnique = params.vueUnique === true;
  if (vueUnique && (!TYPES_VUE_UNIQUE.has(type) || idsMedias.length !== 1)) {
    return { ok: false, motif: "VUE_UNIQUE_INVALIDE" };
  }

  // Messages éphémères : l'expiration suit le réglage de la conversation.
  const convCfg = await prisma.conversation.findUnique({
    where: { id: convId },
    select: { disappearingSeconds: true },
  });
  const ttl = convCfg?.disappearingSeconds ?? 0;
  const expiresAt = ttl > 0 ? new Date(Date.now() + ttl * 1000) : null;

  /*
   * Les mentions sont résolues AVANT la création, et écrites AVEC elle.
   *
   * ⚠️ EN UNE SEULE ÉCRITURE (`mentions: { create: … }`) et non par un second
   * appel : un message créé puis une insertion qui échoue laisserait une
   * mention perdue — un « @Dominique » à l'écran qui ne notifierait personne,
   * sans que rien ne le signale.
   */
  const mentions = await mentionsRetenues({
    convId,
    expediteurId,
    demandees: params.mentions ?? [],
  });

  const message = await creerLigneMessage({
    convId,
    senderId: expediteurId,
    content,
    type,
    replyToId,
    status: "SENT",
    expiresAt,
    ...(params.callId ? { callId: params.callId } : {}),
    ...(params.boutons?.length ? { boutons: params.boutons } : {}),
    ...(idsMedias.length > 0 ? { media: { connect: idsMedias.map((id) => ({ id })) } } : {}),
    ...(mentions.length > 0 ? { mentions: { create: mentions } } : {}),
    /*
     * LA MENTION COLLECTIVE — jumeau exact de `ws-server.mjs`.
     *
     * Un booléen, et non une ligne par membre : une liste figée à l'envoi serait
     * fausse dès le lendemain, quand quelqu'un rejoint le groupe et n'y figure
     * pas alors que le message dit « tout le monde ».
     *
     * Refusée hors groupe, comme les mentions nominatives : le serveur ne fait
     * jamais confiance à ce que le client lui envoie.
     */
    mentionneTous,
    mentionTousLibelle: mentionneTous ? (params.mentionTousLibelle ?? "").trim().slice(0, 80) : null,
    vueUnique,
    ...(params.id ? { id: params.id } : {}),
    // Le chiffré du groupe, écrit AVEC la ligne : un message sans son corps
    // serait illisible pour toujours.
    ...(groupe
      ? {
          groupe: {
            create: {
              convId,
              version: groupe.version,
              expediteurAppareil: groupe.appareil,
              corps: groupe.corps,
            },
          },
        }
      : {}),
  });

  /*
   * L'INSTANTANÉ DU STATUT CITÉ.
   *
   * Écrit APRÈS le message, puisqu'il porte sa clé. Un échec ici laisse un
   * message ordinaire — sans aperçu, mais remis — plutôt que pas de message du
   * tout : c'est le bon compromis pour une décoration.
   *
   * ⚠️ RECOPIÉ, JAMAIS RÉFÉRENCÉ : le statut est purgé au bout de 24 h, et une
   * citation qui pointerait vers lui disparaîtrait avec.
   */
  if (params.statutCite) {
    try {
      const statut = await prisma.status.findUnique({
        where: { id: params.statutCite },
        select: { id: true, userId: true, type: true, text: true, mediaUrl: true, bgColor: true },
      });
      // On ne cite que ce qu'on avait le droit de voir — sinon la citation
      // deviendrait une porte dérobée sur un statut privé.
      if (statut && (await peutVoirStatutsDe(expediteurId, statut.userId))) {
        await prisma.statusReplyQuote.create({
          data: {
            messageId: message.id,
            statusId: statut.id,
            authorId: statut.userId,
            type: statut.type,
            text: statut.text,
            mediaUrl: statut.mediaUrl,
            bgColor: statut.bgColor,
          },
        });
      }
    } catch (e) {
      console.error("[messages] citation de statut ignorée :", e);
    }
  }

  /*
   * `lastMessage` reçoit le LIBELLÉ, jamais la charge utile.
   *
   * Un CONTACT ou une LOCATION porte du JSON dans `content` ; l'y recopier
   * afficherait `{"v":1,…}` sous le nom du correspondant. Et `apercuStructure`
   * seul laissait la colonne à NULL pour un média sans légende, ce qui faisait
   * basculer la liste sur l'aperçu du dernier APPEL (défaut mesuré en
   * production le 18/08/2026). `apercuMessage` couvre les deux cas.
   */
  await prisma.conversation.update({
    where: { id: convId },
    data: {
      lastMessage: apercuMessage(type, content)?.slice(0, 500) ?? null,
      lastMessageAt: new Date(),
      lastMessageSenderID: expediteurId,
      lastMessageType: codeTypeDernierMessage(type),
      lastMessageStatus: 0,
    },
  });

  await prisma.participant.updateMany({
    where: { convId, userId: { not: expediteurId }, ...MEMBRE_ACTIF },
    data: { unreadCount: { increment: 1 } },
  });

  // Une enseigne destinataire reçoit le message sur son webhook (19/12/2026).
  void notifierMessageEntrant(prisma, message.id);

  return { ok: true, message };
}

/** Sérialisation d'un message et de ses médias, commune aux deux routes. */
export function serialiserMessage(message: Awaited<ReturnType<typeof creerLigneMessage>>) {
  return {
    id: message.id,
    convId: message.convId,
    senderId: message.senderId,
    content: message.content,
    type: message.type,
    // Une messagerie vocale se reconnait a son appel, pas a son nom de
    // fichier : sans ce champ elle arrive comme une piece jointe audio.
    callId: message.callId ?? null,
    // Les boutons d'un message officiel ; absent des messages ordinaires.
    ...(message.boutons ? { boutons: message.boutons } : {}),
    status: message.status,
    replyToId: message.replyToId,
    media: message.media.map((f) => ({
      id: f.id,
      // L'URL de lecture reste proxyfiée par le backend : c'est elle qui porte
      // le contrôle d'accès, quel que soit le stockage derrière.
      url: `/api/media/${f.id}`,
      filename: f.filename,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      durationMs: f.durationMs,
      // Chiffré de bout en bout : à déchiffrer, jamais à afficher tel quel.
      ...(f.chiffre ? { chiffre: true } : {}),
    })),
    /*
     * LES MENTIONS ACCOMPAGNENT LE MESSAGE, jamais son texte.
     *
     * Le client met en évidence `@libelle` dans la bulle et sait, pour chaque
     * mention, QUEL compte est visé — ce que le texte seul ne dit pas. Un
     * client plus ancien ignore le champ et affiche une phrase ordinaire :
     * c'est tout l'intérêt d'avoir laissé le texte en clair.
     */
    mentions: (message.mentions ?? []).map((m) => ({
      userId: m.userId,
      libelle: m.libelle,
    })),
    createdAt: message.createdAt,
    // Juste créé : personne n'a encore ouvert, le fichier est là.
    ...(message.vueUnique
      ? { vueUnique: true, vueUniqueOuverte: false, vueUniqueEffacee: false }
      : {}),
  };
}
