// Envoi de notifications push FCM (partagé par ws-server.mjs).
// v1 : désactivé par défaut — aucun import firebase-admin tant que PUSH_ENABLED≠true.

import { canalPourExpediteur } from "./src/lib/canal-message.mjs";
import { signerJetonRefus } from "./src/lib/jeton-refus-appel.mjs";
import { envoyerVoip, voipConfigure } from "./apns-voip.mjs";

let firebase = null;

function pushExplicitlyDisabled() {
  const flag = process.env.PUSH_ENABLED;
  return flag === "0" || flag === "false";
}

function hasFirebaseCredentials() {
  return Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim());
}

export function isPushEnabled() {
  if (pushExplicitlyDisabled()) return false;
  if (!hasFirebaseCredentials()) return false;
  return true;
}

async function loadFirebase() {
  if (!isPushEnabled()) return null;
  if (firebase === false) return null;
  if (firebase) return firebase;

  try {
    const { initializeApp, cert, getApps } = await import("firebase-admin/app");
    const { getMessaging } = await import("firebase-admin/messaging");

    const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
    let app = getApps()[0] ?? null;
    if (!app) {
      const sa = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
      app = initializeApp({
        credential: cert(sa),
        projectId: process.env.FIREBASE_PROJECT_ID || sa.project_id,
      });
    }
    firebase = { app, getMessaging };
    return firebase;
  } catch (e) {
    if (e?.code === "ERR_MODULE_NOT_FOUND") {
      console.warn(
        "[push] firebase-admin non installé — npm install dans backend/ (ou laisse PUSH_ENABLED=false)",
      );
    } else {
      console.error("[push] init Firebase:", e.message);
    }
    firebase = false;
    return null;
  }
}

/**
 * Les jetons à notifier pour ce compte.
 *
 * 🔴 PAS DE SESSION VIVANTE, PAS DE NOTIFICATION (15/11/2026, user :
 * « quand une personne se déconnecte, elle continue de recevoir les
 * notifications »).
 *
 * La déconnexion supprime le jeton de l'appareil, mais seulement celui qu'elle
 * connaît à cet instant. En production, 24 jetons restaient rattachés à un
 * appareil sans aucune session : déconnexion dont le `DELETE` n'est pas
 * arrivé, jeton FCM renouvelé et réenregistré pendant la déconnexion elle-même,
 * session expirée. Chacun recevait encore messages et appels.
 *
 * La règle vit donc ICI, au moment d'envoyer : un jeton rattaché à un appareil
 * n'est notifié que si cet appareil a une session vivante (jeton de
 * rafraîchissement ni révoqué ni expiré). Sinon il est supprimé. Un jeton
 * ancien, sans appareil (enregistré avant le 06/11), reste notifié : on ne
 * sait pas à quel appareil il appartient.
 */
export async function tokensForUser(prisma, userId) {
  // Les jetons VoIP des iPhone (19/11/2026) ne sont pas des jetons Firebase :
  // ils partent par `apns-voip.mjs`, jamais par ici.
  return (await appareilsVivants(prisma, userId))
    .filter((r) => r.platform !== "ios_voip")
    .map((r) => r.token);
}

/** Même règle, avec la plateforme de chaque jeton. */
async function appareilsVivants(prisma, userId) {
  const rows = await prisma.pushDevice.findMany({
    where: { userId },
    select: { id: true, token: true, deviceId: true, platform: true },
  });
  if (rows.length === 0) return [];
  const appareils = [...new Set(rows.map((r) => r.deviceId).filter(Boolean))];
  const vivants = new Set(
    appareils.length === 0
      ? []
      : (
          await prisma.refreshToken.findMany({
            where: {
              userId,
              deviceId: { in: appareils },
              revoked: false,
              expiresAt: { gt: new Date() },
            },
            select: { deviceId: true },
          })
        ).map((r) => r.deviceId),
  );
  const orphelins = rows.filter((r) => r.deviceId && !vivants.has(r.deviceId));
  if (orphelins.length > 0) {
    await prisma.pushDevice
      .deleteMany({ where: { id: { in: orphelins.map((r) => r.id) } } })
      .catch(() => undefined);
    console.log(`[push] ${orphelins.length} jeton(s) sans session supprimé(s)`);
  }
  return rows.filter((r) => !r.deviceId || vivants.has(r.deviceId));
}

/**
 * Durée de vie d'un push, en millisecondes.
 *
 * ⚠️ SANS TTL, FCM CONSERVE UN MESSAGE JUSQU'À QUATRE SEMAINES. Un téléphone
 * éteint pendant un appel recevait donc « Appel entrant » en se rallumant le
 * lendemain, pour un appel terminé depuis longtemps. Pire : rien ne garantit
 * l'ordre entre deux messages en attente, si bien que l'annulation pouvait être
 * délivrée AVANT l'appel qu'elle annule — la sonnerie repartait alors sans
 * jamais s'arrêter.
 *
 * 90 s pour l'appel : la valeur au-delà de laquelle le serveur le déclare sans
 * réponse. 120 s pour l'annulation, volontairement plus long — elle doit
 * toujours survivre à l'appel qu'elle vient éteindre.
 */
export const TTL_APPEL_MS = 90 * 1000;
export const TTL_ANNULATION_MS = 120 * 1000;

export async function sendPushToUser(prisma, userId, { title, body, data = {}, dataOnly = false, ttlMs = null, canal = null, sansIos = false }) {
  const fb = await loadFirebase();
  if (!fb) return;

  const lignes = (await appareilsVivants(prisma, userId)).filter((r) => r.platform !== "ios_voip");
  // ⚠️ ANDROID ET WEB : EXACTEMENT LE MÊME ENVOI QU'AVANT. Les iPhone
  // (19/11/2026) ont le leur, plus bas — iOS ne livre pas un message « données
  // seules » à une application fermée.
  const tokens = lignes.filter((r) => r.platform !== "ios").map((r) => r.token);
  const tokensIos = sansIos ? [] : lignes.filter((r) => r.platform === "ios").map((r) => r.token);
  if (tokens.length === 0 && tokensIos.length === 0) return;

  if (tokensIos.length > 0) {
    await envoyerIos(prisma, fb, tokensIos, { title, body, data, dataOnly, ttlMs });
  }
  if (tokens.length === 0) return;

  try {
    const messaging = fb.getMessaging(fb.app);
    // dataOnly : pas de bloc "notification" → le handler d'arrière-plan du
    // client contrôle l'affichage (nécessaire pour la notif d'appel plein écran).
    const payload = {
      tokens,
      data,
      // `ttl` en millisecondes côté Android (firebase-admin), en SECONDES pour
      // l'en-tête webpush, et en horodatage d'expiration absolu pour APNs :
      // trois unités différentes pour la même intention.
      android: {
        priority: "high",
        ...(ttlMs != null ? { ttl: ttlMs } : {}),
        /*
         * LE CANAL, ET C'EST LUI QUI DECIDE DU SON.
         *
         * 🔴 SANS CE CHAMP, LE REGLAGE DE SONNERIE D'UNE LISTE N'EXISTAIT PAS
         * HORS DE L'APPLICATION. Telephone verrouille ou application tuee, c'est
         * FCM qui affiche la notification sans passer par le client : celui-ci
         * n'a aucun moyen de choisir le son. Et depuis Android 8, ce son est
         * porte par le CANAL, qui ne peut plus en changer une fois cree — d'ou
         * un canal par son, et son identifiant cite ici.
         *
         * ⚠️ N'EST POSE QUE SI `canal` EST FOURNI : les autres envois (appels,
         * reunions) gardent exactement leur comportement.
         */
        ...(canal ? { notification: { channelId: canal } } : {}),
      },
      apns: {
        payload: { aps: { sound: "default" } },
        ...(ttlMs != null
          ? {
              headers: {
                "apns-expiration": String(
                  Math.floor(Date.now() / 1000) + Math.floor(ttlMs / 1000),
                ),
              },
            }
          : {}),
      },
      webpush: {
        headers: {
          Urgency: "high",
          ...(ttlMs != null ? { TTL: String(Math.floor(ttlMs / 1000)) } : {}),
        },
      },
    };
    if (!dataOnly) payload.notification = { title, body };
    const res = await messaging.sendEachForMulticast(payload);

    const stale = [];
    res.responses.forEach((r, i) => {
      if (
        !r.success &&
        r.error?.code &&
        ["messaging/invalid-registration-token", "messaging/registration-token-not-registered"].includes(
          r.error.code,
        )
      ) {
        stale.push(tokens[i]);
      }
    });
    if (stale.length > 0) {
      await prisma.pushDevice.deleteMany({ where: { token: { in: stale } } });
    }
  } catch (e) {
    console.error("[push] envoi FCM:", e.message);
  }
}

/*
 * ══════════════ LES iPHONE (19/11/2026) ══════════════
 *
 * iOS n'affiche un message « données seules » ni ne le livre à une
 * application fermée par l'utilisateur. D'où :
 *   · une notification VISIBLE (titre, texte) pour tout ce qui en a une, et
 *     pour un appel entrant quand la notification VoIP n'a pas pu partir ;
 *   · un réveil discret (`content-available`, au mieux) pour le reste, comme
 *     l'annulation d'un appel — l'application vérifie de toute façon l'état
 *     de l'appel en se connectant.
 */
export function chargeIos({ title, body, data, dataOnly, ttlMs }) {
  const expiration =
    ttlMs != null
      ? { "apns-expiration": String(Math.floor(Date.now() / 1000) + Math.floor(ttlMs / 1000)) }
      : {};
  const visible = !dataOnly || data?.type === "incoming_call";
  if (visible) {
    const titre = (dataOnly ? data?.title : title) || title || "Alanya Work";
    const texte = (dataOnly ? data?.body : body) || body || "";
    return {
      data,
      notification: { title: titre, body: texte },
      apns: {
        headers: { "apns-push-type": "alert", "apns-priority": "10", ...expiration },
        payload: {
          aps: {
            sound: "default",
            "mutable-content": 1,
            ...(data?.convId ? { "thread-id": String(data.convId) } : {}),
          },
        },
      },
    };
  }
  return {
    data,
    apns: {
      headers: { "apns-push-type": "background", "apns-priority": "5", ...expiration },
      payload: { aps: { "content-available": 1 } },
    },
  };
}

async function envoyerIos(prisma, fb, tokens, options) {
  try {
    const messaging = fb.getMessaging(fb.app);
    const res = await messaging.sendEachForMulticast({ tokens, ...chargeIos(options) });
    const morts = [];
    res.responses.forEach((r, i) => {
      if (
        !r.success &&
        ["messaging/invalid-registration-token", "messaging/registration-token-not-registered"].includes(
          r.error?.code,
        )
      ) {
        morts.push(tokens[i]);
      }
    });
    if (morts.length > 0) await prisma.pushDevice.deleteMany({ where: { token: { in: morts } } });
  } catch (e) {
    console.error("[push] envoi iOS:", e.message);
  }
}

/**
 * L'appel entrant vers les iPhone du destinataire, par notification VoIP.
 * Rend le nombre d'iPhone servis (0 si les réglages Apple manquent).
 */
async function envoyerAppelVoip(prisma, userId, champs, ttlMs) {
  if (!voipConfigure()) return 0;
  const jetons = (await appareilsVivants(prisma, userId))
    .filter((r) => r.platform === "ios_voip")
    .map((r) => r.token);
  if (jetons.length === 0) return 0;
  const { servis, morts } = await envoyerVoip(jetons, champs, { ttlMs });
  if (morts.length > 0) {
    await prisma.pushDevice.deleteMany({ where: { token: { in: morts } } }).catch(() => undefined);
  }
  return servis;
}

/**
 * Le nom que le DESTINATAIRE a donné à [autreId] dans son répertoire, s'il en
 * a donné un — `null` sinon (18/10/2026).
 *
 * 🔴 DEMANDE DU PATRON : « quand tu m'écris, quand tu m'appelles, c'est ce
 * nom-là qui doit s'afficher ». Une notification se construit ici, souvent
 * application fermée : c'est donc ici, et pour CHAQUE destinataire, que le
 * nom donné remplace celui du compte.
 *
 * ⚠️ UN COMPTE QUI REFUSE D'ÊTRE RENOMMÉ (`nomVerrouille`) garde son nom.
 * Ne lève jamais : une erreur rend `null`, donc le nom du compte.
 */
async function nomDonnePar(prisma, destinataireId, autreId) {
  if (!destinataireId || !autreId) return null;
  try {
    const c = await prisma.contact.findUnique({
      where: { userId_contactId: { userId: destinataireId, contactId: autreId } },
      select: { alias: true, contact: { select: { nomVerrouille: true } } },
    });
    const alias = c?.alias?.trim();
    return alias && !c.contact.nomVerrouille ? alias : null;
  } catch {
    return null;
  }
}

export async function pushNewMessage(prisma, {
  recipientId,
  senderName,
  // ⚠️ SANS VALEUR PAR DEFAUT, et c'est volontaire : `senderId = null` fait
  // inferer le type `null` a TypeScript pour tous les appelants `.ts`, qui ne
  // peuvent alors plus passer la moindre chaine. `canalPourExpediteur` traite
  // deja l'absence en rendant le canal par defaut.
  senderId,
  convId,
  convTitle,
  preview,
  messageType,
}) {
  if (!isPushEnabled()) return;

  // Le nom donné par le destinataire. En tête-à-tête, le titre EST le nom de
  // l'expéditeur : il change avec lui ; un nom de groupe, lui, reste.
  const nomDonne = await nomDonnePar(prisma, recipientId, senderId);
  if (nomDonne) {
    if (convTitle === senderName) convTitle = nomDonne;
    senderName = nomDonne;
  }

  const title = convTitle || senderName || "Nouveau message";
  // ⚠️ VIDEO manquait : une vidéo reçue application fermée annonçait
  // « Nouveau message » sans rien dire de ce qui arrivait, `preview` étant nul
  // pour tout ce qui n'est pas du TEXT.
  //
  // CONTACT et LOCATION passent par `preview`, que le serveur temps réel
  // remplit avec leur libellé (« 👤 Jean Dupont ») : la notification annonce
  // donc QUI ou QUOI est partagé, et jamais la charge JSON.
  const body =
    messageType === "IMAGE"
      ? `${senderName} : 🖼️ Image`
      : messageType === "VIDEO"
        ? `${senderName} : 🎬 Vidéo`
        : messageType === "AUDIO"
          ? `${senderName} : 🎤 Message vocal`
          : messageType === "FILE"
            ? `${senderName} : 📎 Fichier`
            : messageType === "CONTACT"
              ? `${senderName} : ${preview || "👤 Contact"}`
              : messageType === "LOCATION"
                ? `${senderName} : ${preview || "📍 Position"}`
                : preview || "Nouveau message";

  // Le son de la liste a laquelle appartient l'expediteur, chez le
  // DESTINATAIRE. Ne leve jamais : un echec rend le canal par defaut.
  const canal = await canalPourExpediteur(prisma, recipientId, senderId);

  await sendPushToUser(prisma, recipientId, {
    title,
    body,
    data: {
      type: "message",
      convId: convId ?? "",
      title: convTitle || senderName || "",
      // ⚠️ AUSSI DANS `data`, ET PAS SEULEMENT DANS `android.notification` :
      // application AU PREMIER PLAN, FCM n'affiche rien et c'est le client qui
      // construit la notification. Il lit le canal ici. Les deux chemins
      // doivent citer le meme, sinon le son changerait selon que l'application
      // est ouverte ou non.
      canal,
    },
    canal,
  });
}

/**
 * La photo de l'appelant telle que le push peut la porter : une adresse
 * publique absolue, ou rien (07/11/2026).
 *
 * - `/api/media/<id>` (ancienne forme relative) : cette route exige un jeton,
 *   que le téléphone n'a plus forcément application tuée. La même photo est
 *   servie SANS jeton par `/api/avatars/<id>`, qui accepte les deux formes.
 * - `data:` (photo en base64, écrite par l'application de l'équipe) : JAMAIS
 *   dans le push. FCM refuse un message de plus de 4 Ko — l'appel entier ne
 *   sonnerait pas, pour une photo.
 * - Une adresse anormalement longue : même risque, même réponse.
 */
function photoPourPush(brute) {
  const v = String(brute ?? "").trim();
  if (!v || v.length > 512) return "";
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith("/api/media/")) {
    const id = v.slice("/api/media/".length);
    if (!id || id.includes("/")) return "";
    const base = (process.env.PUBLIC_BASE_URL ?? "https://alanyavox.com").replace(/\/+$/, "");
    return `${base}/api/avatars/${id}`;
  }
  return "";
}

export async function pushIncomingCall(prisma, {
  recipientId,
  callId,
  convId,
  callerName,
  // L'identité AFFICHÉE de l'appelant (masque d'entreprise compris), pour le
  // nom que le destinataire lui a donné. Facultatif : absent, rien ne change.
  callerId,
  callType,
  isGroup,
  groupName,
  callerAvatarUrl,
  moteur,
}) {
  if (!isPushEnabled()) return;
  callerName = (await nomDonnePar(prisma, recipientId, callerId)) ?? callerName;

  const title = isGroup ? `Appel de groupe · ${groupName || "Groupe"}` : "Appel entrant";
  const body = isGroup
    ? `${callerName} appelle le groupe`
    : `${callerName} · ${callType === "VIDEO" ? "Vidéo" : "Audio"}`;

  const data = {
    type: "incoming_call",
    callId,
    convId: convId ?? "",
    callerName,
    callType,
    // Identité de l'appelant, comme dans la trame socket (06/11/2026) :
    // application fermée, c'est ce push SEUL qui fait sonner. Sans
    // `callerId`, le téléphone ne retrouvait ni la sonnerie de la liste de
    // l'appelant ni sa conversation ; sans photo, l'écran d'appel natif
    // n'affichait que l'initiale.
    callerId: callerId ?? "",
    callerAvatarUrl: photoPourPush(callerAvatarUrl),
    // Le droit de refuser CET appel sans session (07/11/2026) : application
    // tuée, le jeton d'accès laissé au téléphone a souvent expiré. Voir
    // `src/lib/jeton-refus-appel.mjs`.
    jetonRefus: signerJetonRefus(recipientId, callId),
    // `sfu` pour un appel de groupe en SFU (07/11/2026), `mesh` sinon.
    moteur: moteur === "sfu" ? "sfu" : "mesh",
    isGroup: String(Boolean(isGroup)),
    title,
    body,
    // Horodatage d'ÉMISSION. Le TTL empêche FCM de garder le message trop
    // longtemps, mais un push déjà en transit peut malgré tout arriver en
    // retard : le client compare cette date à l'heure de réception et ignore
    // un appel périmé, plutôt que de faire sonner dans le vide.
    sentAt: new Date().toISOString(),
  };

  // iPhone (19/11/2026) : l'appel part par PushKit, directement chez Apple.
  // Servi, il ne repart pas par Firebase vers les mêmes iPhone.
  const iphones = await envoyerAppelVoip(
    prisma,
    recipientId,
    // Le nom du groupe, pour l'écran CallKit (« Awa · Équipe terrain »).
    { ...data, groupName: groupName ?? "" },
    TTL_APPEL_MS,
  );

  await sendPushToUser(prisma, recipientId, {
    title,
    body,
    // data-only → déclenche le handler d'arrière-plan qui affiche la notif
    // d'appel PLEIN ÉCRAN (full-screen intent) même app fermée.
    dataOnly: true,
    ttlMs: TTL_APPEL_MS,
    sansIos: iphones > 0,
    data,
  });
}

/**
 * Notifie quelqu'un qu'il vient d'être ajouté à une réunion.
 *
 * ⚠️ AUCUNE DATE N'EST ÉCRITE DANS LE TEXTE, et c'est délibéré. Le serveur
 * tourne en UTC, ses utilisateurs non : formater ici « à 14 h 30 » afficherait
 * une heure fausse d'un décalage horaire, et une notification ne peut pas être
 * corrigée après coup. La date exacte est lisible dans l'application, qui la
 * rend dans le fuseau du téléphone ; on ne dit ici que ce qui reste vrai
 * partout — le sujet, l'organisateur, et le fait qu'elle ait déjà commencé.
 */
export async function pushMeetingInvitation(prisma, {
  recipientId,
  meetingId,
  objet,
  organiserName,
  enCours = false,
}) {
  if (!isPushEnabled()) return;
  const sujet = objet?.trim() || "Réunion";
  await sendPushToUser(prisma, recipientId, {
    title: enCours ? "Réunion en cours" : "Invitation à une réunion",
    body: enCours
      ? `${organiserName} vous a ajouté à « ${sujet} », déjà commencée`
      : `${organiserName} vous a ajouté à « ${sujet} »`,
    data: {
      type: "meeting_invitation",
      meetingId: String(meetingId),
      objet: sujet,
      organiserName: organiserName ?? "",
      enCours: String(Boolean(enCours)),
    },
  });
}

/**
 * Rappelle qu'une réunion commence bientôt.
 *
 * Le délai est dit de façon RELATIVE — « dans 5 minutes » — et non par une
 * heure : même raison que pour l'invitation, le serveur est en UTC et une heure
 * absolue serait fausse d'un décalage horaire. Un délai relatif reste juste
 * sous tous les fuseaux.
 */
export async function pushMeetingReminder(prisma, {
  recipientId,
  meetingId,
  objet,
  minutes,
}) {
  if (!isPushEnabled()) return;
  const sujet = objet?.trim() || "Réunion";
  await sendPushToUser(prisma, recipientId, {
    title: `Réunion dans ${minutes} minutes`,
    body: `« ${sujet} » commence bientôt`,
    data: {
      type: "meeting_reminder",
      meetingId: String(meetingId),
      objet: sujet,
      minutes: String(minutes),
    },
  });
}

/**
 * Prévient l'organisateur qu'on lui demande de faire entrer quelqu'un.
 *
 * L'identité du proposé est nommée ici, et c'est voulu : c'est précisément
 * l'information sur laquelle l'organisateur doit trancher.
 */
export async function pushMeetingRequest(prisma, {
  recipientId,
  meetingId,
  objet,
  demandeurName,
  inviteName,
}) {
  if (!isPushEnabled()) return;
  const sujet = objet?.trim() || "Réunion";
  await sendPushToUser(prisma, recipientId, {
    title: "Demande d'ajout à une réunion",
    body: `${demandeurName} propose d'ajouter ${inviteName} à « ${sujet} »`,
    data: {
      type: "meeting_invite_request",
      meetingId: String(meetingId),
      objet: sujet,
    },
  });
}

/**
 * Annonce au DEMANDEUR la décision de l'organisateur.
 *
 * ⚠️ Ne sert QU'AU DEMANDEUR. La personne proposée, elle, n'apprend rien d'un
 * refus — ni qu'il a eu lieu, ni qu'une demande a existé. En cas d'acceptation
 * elle reçoit une invitation ordinaire, indiscernable de celles que
 * l'organisateur envoie lui-même : rien ne doit lui indiquer qu'elle a été
 * proposée par un tiers, ni qu'elle aurait pu être refusée.
 */
export async function pushMeetingRequestDecided(prisma, {
  recipientId,
  meetingId,
  objet,
  inviteName,
  accepte,
}) {
  if (!isPushEnabled()) return;
  const sujet = objet?.trim() || "Réunion";
  await sendPushToUser(prisma, recipientId, {
    title: accepte ? "Demande acceptée" : "Demande refusée",
    body: accepte
      ? `${inviteName} a été ajouté à « ${sujet} »`
      : `L'organisateur a refusé d'ajouter ${inviteName} à « ${sujet} »`,
    data: {
      type: "meeting_request_decided",
      meetingId: String(meetingId),
      objet: sujet,
      accepte: String(Boolean(accepte)),
    },
  });
}

/**
 * GROUPE PRIVÉ : QUELQU'UN DEMANDE À ENTRER PAR LE LIEN (18/11/2026).
 * Part vers chaque admin du groupe ; toucher la notification ouvre la liste
 * des demandes.
 */
export async function pushDemandeGroupe(prisma, { recipientId, convId, groupe, demandeurName }) {
  if (!isPushEnabled()) return;
  const nom = groupe?.trim() || "Groupe";
  await sendPushToUser(prisma, recipientId, {
    title: nom,
    body: `${demandeurName || "Quelqu'un"} demande à rejoindre le groupe`,
    data: { type: "groupe_demande", convId },
  });
}

/**
 * La réponse des admins, au DEMANDEUR seul (18/11/2026). Acceptée, toucher la
 * notification ouvre le groupe.
 */
/**
 * Les contacts de récupération (27/11/2026) : une invitation, ou une demande
 * d'aide. Le texte est générique — un nom, jamais d'appareil ni de lieu.
 */
export async function pushRecuperation(prisma, { recipientId, quoi, nom }) {
  if (!isPushEnabled()) return;
  const qui = nom?.trim() || "Un de vos contacts";
  await sendPushToUser(prisma, recipientId, {
    title: "Alanya Work",
    body:
      quoi === "demande"
        ? `${qui} demande votre aide pour retrouver ses anciens messages`
        : `${qui} vous choisit comme contact de récupération`,
    data: { type: "e2ee_recuperation", quoi },
  });
}

export async function pushDecisionGroupe(prisma, { recipientId, convId, groupe, accepte }) {
  if (!isPushEnabled()) return;
  const nom = groupe?.trim() || "Groupe";
  await sendPushToUser(prisma, recipientId, {
    title: nom,
    body: accepte
      ? "Votre demande a été acceptée : vous êtes membre du groupe"
      : "Votre demande pour rejoindre le groupe a été refusée",
    data: { type: "groupe_decision", convId, accepte: String(Boolean(accepte)) },
  });
}

/** Notifie (data-only) que l'appel est terminé/annulé → le client retire la
 *  notif d'appel plein écran, même app fermée. Ciblé par le callId partagé. */
/**
 * APPEL REÇU PENDANT UNE ABSENCE — une notification, jamais une sonnerie.
 *
 * 🔴 CE N'EST PAS `pushIncomingCall`. Celle-là fait sonner le téléphone et
 * ouvre l'écran d'appel plein cadre : exactement ce que quelqu'un qui a posé une
 * absence a demandé à ne PAS subir. Celle-ci se pose dans la liste comme un
 * message, sans bruit et sans plein écran.
 *
 * ⚠️ ELLE PART QUAND MÊME, et c'est un choix : le silence complet ferait
 * découvrir dix appels manqués d'un coup en rouvrant l'application. Être
 * injoignable n'est pas la même chose qu'être tenu dans l'ignorance.
 */
export async function pushCallMissed(prisma, { recipientId, callId, convId, callerName, callerId, callType }) {
  if (!isPushEnabled()) return;
  callerName = (await nomDonnePar(prisma, recipientId, callerId)) ?? callerName;
  const qui = callerName || "Quelqu'un";
  await sendPushToUser(prisma, recipientId, {
    title: qui,
    body: callType === "VIDEO" ? "Appel vidéo manqué" : "Appel manqué",
    data: {
      // `message` et non `call` : le type dicte le comportement du client, et
      // « call » rouvrirait l'écran d'appel d'un appel qui n'existe plus.
      type: "message",
      convId: convId ?? "",
      callId: callId ?? "",
      title: qui,
    },
  });
}

export async function pushCallCancelled(prisma, { recipientId, callId }) {
  if (!isPushEnabled()) return;
  await sendPushToUser(prisma, recipientId, {
    title: "",
    body: "",
    dataOnly: true,
    // Plus long que l'appel : une annulation doit toujours survivre à ce
    // qu'elle éteint, sinon la notification d'appel reste affichée.
    ttlMs: TTL_ANNULATION_MS,
    data: { type: "call_cancelled", callId: callId ?? "" },
  });
}
