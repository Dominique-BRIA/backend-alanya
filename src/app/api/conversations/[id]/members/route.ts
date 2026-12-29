import { type NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { MEMBRE_ACTIF, donneesDepart } from "@/lib/appartenance.mjs";
import { invaliderConversation } from "@/lib/cache-redis.mjs";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { isGroupAdmin } from "@/lib/groups";
import { proprietaireEffectif, transmettrePropriete } from "@/lib/groupe-droits.mjs";
import { integrerMembres, peutPartagerLien, refusChiffrement } from "@/lib/groupe-adhesion";
import { previensDesPersonnes } from "@/lib/salle-temps-reel";
import { etatArrivees, previensManquants } from "@/lib/e2ee-v2";
import { nomAffichage } from "@/lib/display-name.mjs";
import { deposerMessageSysteme, nomPourAvis } from "@/lib/messages-systeme";
import { avatarPublicUrl } from "@/lib/avatar";

// GET /api/conversations/:id/members — liste les membres du groupe.
export const GET = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    include: {
      participants: {
        where: MEMBRE_ACTIF,
        include: { user: true },
      },
    },
  });
  if (!conv) return fail("Conversation introuvable", 404, "NOT_FOUND");

  const moi = conv.participants.find((p) => p.userId === userId);
  if (!moi) return fail("Accès refusé", 403, "FORBIDDEN");
  const proprietaire = proprietaireEffectif(conv, conv.participants);
  const jeSuisAdmin = isGroupAdmin(conv.participants, userId);
  // Les demandes du lien en attente : les admins seuls les voient (18/11/2026).
  const demandesEnAttente = jeSuisAdmin
    ? await prisma.demandeAdhesion.count({ where: { convId, statut: "attente" } })
    : 0;
  // Façon A (10/12/2026) : la plus petite version de clé due à chaque membre,
  // pour que l'ancien système ne donne pas le passé à un arrivant.
  const arrivees = conv.e2eeActif ? await etatArrivees(convId, conv.cleVersion) : null;

  return ok({
    /*
     * LE GROUPE LUI-MÊME (01/11/2026) : description, propriétaire, réglages,
     * et ce qui me concerne — la bannière « Rester / Quitter ». Additif : un
     * client qui l'ignore ne change pas de comportement.
     */
    groupe: {
      description: conv.description,
      proprietaireId: proprietaire,
      adminsSeulsEcrivent: conv.adminsSeulsEcrivent,
      adminsSeulsModifient: conv.adminsSeulsModifient,
      adminsSeulsAjoutent: conv.adminsSeulsAjoutent,
      historiqueCacheNouveaux: conv.historiqueCacheNouveaux,
      // Privé ou public, et ce qui touche au lien (18/11/2026).
      acces: conv.acces,
      peutPartagerLien: peutPartagerLien(conv, conv.participants, userId),
      demandesEnAttente,
    },
    moi: { arriveeAConfirmer: moi.arriveeAConfirmer },
    members: conv.participants.map((p) => ({
      id: p.userId,
      pseudo: nomAffichage(p.user),
      publicNumber: p.user.publicNumber,
      avatarUrl: avatarPublicUrl(p.user.avatarUrl ?? null),
      // Confidentialité : masque la présence d'un membre qui a choisi « personne ».
      isOnline:
        p.userId !== userId && p.user.lastSeenVisibility === 0
          ? 0
          : p.user.isOnline,
      role: p.role,
      // Le propriétaire garde le rôle ADMIN ; ce drapeau le distingue.
      estProprietaire: p.userId === proprietaire,
      joinedAt: p.joinedAt,
      /*
       * FAÇON A (10/12/2026) : la plus petite version de clé de groupe due à
       * ce membre. `null` : toutes. Les applications ne lui envoient, par
       * l'ancien système, que les versions à partir de celle-ci.
       */
      versionMinCle: arrivees?.versionMin.get(p.userId) ?? null,
      /*
       * JUSQU'OÙ CE MEMBRE A LU. Même ajout que dans `GET /api/conversations`
       * (`8ad8fbf`), pour la même raison — et il manquait ICI, alors que c'est
       * cette route-ci que le mobile appelle en ouvrant un groupe.
       *
       * Sans lui, le compteur « N lu » ne connaîtrait que les lectures reçues
       * PENDANT qu'on regarde : il repartirait de zéro à chaque ouverture, et
       * tout ce qui a été lu avant serait invisible.
       *
       * `null` = ce membre n'a jamais ouvert la conversation. C'est une
       * information, pas une absence de donnée.
       *
       * Facultatif et additif : aucun champ existant ne bouge, aucune
       * migration — la colonne sert déjà aux non-lus et aux infos du message.
       */
      lastReadAt: p.lastReadAt ?? null,
    })),
  });
});

// POST /api/conversations/:id/members — ajouter des membres au groupe.
export const POST = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;
  const { publicNumbers } = await req.json(); // string[]

  if (!Array.isArray(publicNumbers) || publicNumbers.length === 0) {
    return fail("Aucun numéro fourni", 400, "NO_NUMBERS");
  }

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    include: { participants: { where: MEMBRE_ACTIF } },
  });
  if (!conv) return fail("Conversation introuvable", 404, "NOT_FOUND");
  if (!conv.isGroup) return fail("Ce n'est pas un groupe", 400, "NOT_GROUP");

  /*
   * QUI AJOUTE (01/11/2026) : les admins ; tout membre si le groupe a levé
   * « seuls les admins ajoutent ».
   */
  const me = conv.participants.find((p) => p.userId === userId);
  if (!me) return fail("Accès refusé", 403, "FORBIDDEN");
  const ajouteurAdmin = isGroupAdmin(conv.participants, userId);
  if (conv.adminsSeulsAjoutent && !ajouteurAdmin) {
    return fail("Seul un admin peut ajouter des membres", 403, "NOT_ADMIN");
  }

  // Trouve les utilisateurs par numéro public
  const users = await prisma.user.findMany({
    where: { publicNumber: { in: publicNumbers } },
    select: { id: true, publicNumber: true, typeCompte: true },
  });

  const existingMemberIds = new Set(conv.participants.map((p) => p.userId));
  const toAdd = users.filter((u) => !existingMemberIds.has(u.id));

  if (toAdd.length === 0) {
    return fail("Tous les utilisateurs sont déjà membres", 400, "ALREADY_MEMBERS");
  }

  /*
   * 🔴 DANS UN GROUPE CHIFFRÉ, ON N'AJOUTE QUE QUELQU'UN QUI PEUT LIRE
   * (décision du user, 09/10/2026 : refus). Un type de compte hors périmètre,
   * ou un compte qui n'a publié de clés sur AUCUN appareil, ne pourrait ni
   * recevoir le trousseau ni déchiffrer quoi que ce soit : il verrait un
   * groupe muet. On refuse TOUT l'ajout, en nommant les numéros en cause,
   * plutôt que d'en ajouter une partie en silence.
   */
  const refus = await refusChiffrement(conv, toAdd);
  if (refus) return NextResponse.json({ error: refus }, { status: 409 });

  const lignesAnciennes = await prisma.participant.findMany({
    where: { convId, userId: { in: toAdd.map((u) => u.id) }, estMembre: false },
    select: { userId: true, excluPar: true },
  });
  /*
   * 🔴 UN SIMPLE MEMBRE NE RÉINTÈGRE PAS UN EXCLU (01/11/2026, la faille que le
   * dépôt de référence a corrigée) : sans cela, un admin retirait quelqu'un et
   * n'importe quel membre le faisait revenir aussitôt. Un départ VOLONTAIRE
   * (exclu_par nul) peut, lui, être réparé par tout le monde.
   */
  if (!ajouteurAdmin) {
    const exclus = lignesAnciennes.filter((l) => l.excluPar != null).map((l) => l.userId);
    if (exclus.length > 0) {
      return fail("Seul un admin peut faire revenir un membre retiré", 403, "NOT_ADMIN");
    }
  }
  /*
   * L'ENTRÉE ELLE-MÊME (`groupe-adhesion.ts`, commune avec le lien du groupe) :
   * réactive les anciens membres, crée les autres, puis invalide le cache —
   * ⚠️ AVANT L'AVIS SYSTÈME QUI SUIT, sans quoi le serveur WebSocket lirait
   * une liste sans les nouveaux venus et l'avis de leur arrivée ne leur
   * parviendrait pas. Ajouté par quelqu'un : la bannière « Rester / Quitter ».
   */
  await integrerMembres(conv, toAdd.map((u) => u.id), { arriveeAConfirmer: true });
  /*
   * Une demande du lien restée en attente n'a plus d'objet : la personne est
   * entrée autrement (18/11/2026).
   */
  await prisma.demandeAdhesion.updateMany({
    where: { convId, userId: { in: toAdd.map((u) => u.id) }, statut: "attente" },
    data: { statut: "acceptee", traiteePar: userId, traiteeLe: new Date() },
  });

  // Un avis par personne ajoutée : « X a été ajouté par Y ». Les noms sont
  // figés dans l'avis — si quelqu'un change de pseudo plus tard, l'historique
  // garde celui qu'il portait au moment de l'action.
  const auteur = await nomPourAvis(userId);
  for (const u of toAdd) {
    await deposerMessageSysteme(convId, userId, "member_added", {
      targetId: u.id,
      actorId: userId,
      target: await nomPourAvis(u.id),
      actor: auteur,
    });
  }

  /*
   * GROUPE CHIFFRÉ : LES MEMBRES QUI ONT LES CLÉS EMBALLENT POUR LES NOUVEAUX
   * (chiffrement des groupes v2, 11/11/2026). L'appareil qui vient d'ajouter
   * le fait aussitôt ; les autres complètent si besoin (`…/e2ee/manquants`).
   */
  if (conv.e2eeActif) await previensManquants(convId);

  return ok({
    message: `${toAdd.length} membre(s) ajouté(s)`,
    added: toAdd.map((u) => u.publicNumber),
    /*
     * FAÇON A (10/12/2026) : historique caché → l'appareil qui vient
     * d'ajouter tire une nouvelle clé pour tout le groupe (motif ARRIVEE), au
     * lieu de donner la clé en cours aux nouveaux.
     */
    rotationRequise: conv.e2eeActif && conv.historiqueCacheNouveaux && toAdd.length > 0,
  });
});

// DELETE /api/conversations/:id/members?userId=xxx — retirer un membre du groupe.
// Le userId à retirer est passé en query param (pas en body JSON).
export const DELETE = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;

  // Lit le userId cible depuis l'URL query param
  const url = new URL(req.url);
  const targetId = url.searchParams.get("userId");

  if (!targetId) {
    return fail("userId manquant dans l'URL", 400, "MISSING_USER_ID");
  }

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    include: { participants: { where: MEMBRE_ACTIF } },
  });
  if (!conv) return fail("Conversation introuvable", 404, "NOT_FOUND");
  if (!conv.isGroup) return fail("Ce n'est pas un groupe", 400, "NOT_GROUP");

  // Seul un admin peut retirer des membres (ou soi-même qui quitte)
  const me = conv.participants.find((p) => p.userId === userId);
  if (!me) return fail("Accès refusé", 403, "FORBIDDEN");

  if (targetId !== userId && !isGroupAdmin(conv.participants, userId)) {
    return fail("Seul un admin peut retirer des membres", 403, "NOT_ADMIN");
  }

  const target = conv.participants.find((p) => p.userId === targetId);
  if (!target) return fail("Membre introuvable dans ce groupe", 404, "NOT_MEMBER");

  /*
   * 🔴 LE PROPRIÉTAIRE NE SE RETIRE PAS (01/11/2026), et seul lui retire un
   * admin. Avant, n'importe quel admin pouvait exclure le créateur du groupe.
   */
  const proprietaire = proprietaireEffectif(conv, conv.participants);
  if (targetId !== userId && proprietaire) {
    if (targetId === proprietaire) {
      return fail("Le propriétaire du groupe ne peut pas être retiré", 403, "CANNOT_REMOVE_OWNER");
    }
    if (target.role === "ADMIN" && userId !== proprietaire) {
      return fail("Seul le propriétaire retire un admin", 403, "OWNER_REQUIRED");
    }
  }

  // Les noms sont lus AVANT la suppression : après, le participant n'est plus
  // là pour être nommé.
  const nomCible = await nomPourAvis(targetId);
  const nomAuteur = targetId === userId ? nomCible : await nomPourAvis(userId);

  /*
   * 🔴 LE DÉPART EST MARQUÉ, PAS EFFACÉ (09/10/2026, `appartenance.mjs`) :
   * `exclu_par` dit qui a retiré ; nul quand on part de soi-même. Sa copie
   * personnelle du trousseau d'un groupe chiffré part avec (décision du user).
   */
  await prisma.$transaction([
    prisma.participant.update({
      where: { convId_userId: { convId, userId: targetId } },
      data: donneesDepart(targetId === userId ? null : userId),
    }),
    prisma.e2eeTrousseau.deleteMany({ where: { convId, userId: targetId } }),
    // Ses boîtes permanentes aussi (chapitre 39).
    prisma.e2eeBoite.deleteMany({ where: { convId, userId: targetId } }),
    // Et ses emballages (chiffrement des groupes v2, 11/11/2026).
    prisma.e2eeEmballage.deleteMany({ where: { convId, userId: targetId } }),
  ]);
  /*
   * 🔴 IMMÉDIATEMENT APRÈS LE RETRAIT. Cette liste est le contrôle d'accès de la
   * conversation : tant qu'une copie périmée circule, la personne retirée
   * continue d'y écrire et d'en recevoir les messages.
   */
  await invaliderConversation(convId);

  /*
   * 🔴 LE PARTANT EFFACE SON TROUSSEAU (groupe chiffré, décision du user). Ses
   * appareils sont prévenus ici ; les messages DÉJÀ LUS restent chez lui,
   * comme sur WhatsApp. Pas de nouvelle clé pour un départ volontaire ; pour
   * une exclusion, c'est l'appareil de l'administrateur qui la crée
   * (`e2ee/versions`).
   */
  if (conv.e2eeActif) {
    await previensDesPersonnes({
      personnes: [targetId],
      type: "e2ee_membre_parti",
      donnees: { convId, exclu: targetId !== userId },
    });
  }
  // La nouvelle clé (11/12/2026) : tirée par l'administrateur à l'exclusion,
  // ou, s'il n'y arrive pas, par le premier membre en ligne prévenu ici.
  if (conv.e2eeActif) await previensManquants(convId);

  /*
   * LA PERSONNE RETIRÉE L'APPREND EN DIRECT (recette du 10/12/2026), que le
   * groupe soit chiffré ou non : un fil ouvert chez elle redemande ses
   * messages, reçoit `PLUS_MEMBRE` (avec le nom de qui l'a retirée) et
   * remplace sa zone de saisie par « X vous a retiré(e) de ce groupe ». Sans
   * ce signal, elle voyait un groupe apparemment normal, devenu silencieux.
   * Le signal ne porte que l'identifiant du groupe (règle du pont).
   */
  if (targetId !== userId) {
    await previensDesPersonnes({ personnes: [targetId], type: "groupe_retire", donnees: { convId } });
  }

  // Le propriétaire qui part transmet le groupe (01/11/2026).
  if (targetId === userId) await transmettrePropriete(prisma, convId, userId);

  // Si c'est soi-même qui quitte, on peut aussi supprimer la conv si vide
  let convSupprimee = false;
  if (targetId === userId) {
    const remaining = await prisma.participant.count({ where: { convId, ...MEMBRE_ACTIF } });
    if (remaining === 0) {
      await prisma.conversation.delete({ where: { id: convId } });
      convSupprimee = true;
    }
  }

  // Un départ volontaire ne nomme pas d'auteur : « X a quitté le groupe ».
  // Retiré par quelqu'un d'autre, l'avis le dit : « X a été retiré par Y ».
  // Rien à déposer si la conversation vient d'être supprimée — le message
  // n'aurait plus de fil où vivre.
  if (!convSupprimee) {
    await (targetId === userId
      ? deposerMessageSysteme(convId, targetId, "member_left", { targetId, target: nomCible })
      : deposerMessageSysteme(convId, userId, "member_removed", {
          targetId,
          actorId: userId,
          target: nomCible,
          actor: nomAuteur,
        }));
  }

  return ok({ message: "Membre retiré", userId: targetId });
});

// PATCH /api/conversations/:id/members — change le rôle d'un membre.
// Body : { userId: string, role: "ADMIN" | "MEMBER" }. Réservé aux admins.
export const PATCH = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;
  const { userId: targetId, role } = await req.json();

  if (typeof targetId !== "string" || (role !== "ADMIN" && role !== "MEMBER")) {
    return fail("Paramètres invalides", 400, "BAD_PARAMS");
  }

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    include: { participants: true },
  });
  if (!conv) return fail("Conversation introuvable", 404, "NOT_FOUND");
  if (!conv.isGroup) return fail("Ce n'est pas un groupe", 400, "NOT_GROUP");

  if (!isGroupAdmin(conv.participants, userId)) {
    return fail("Seul un admin peut changer les rôles", 403, "NOT_ADMIN");
  }

  const target = conv.participants.find((p) => p.userId === targetId);
  if (!target) return fail("Membre introuvable dans ce groupe", 404, "NOT_MEMBER");

  /*
   * 🔴 SEUL LE PROPRIÉTAIRE CHANGE LES RÔLES, et le sien ne change pas
   * (01/11/2026). Un groupe sans propriétaire garde la règle d'avant.
   */
  const proprietaire = proprietaireEffectif(conv, conv.participants);
  if (proprietaire) {
    if (userId !== proprietaire) {
      return fail("Seul le propriétaire du groupe change les rôles", 403, "OWNER_REQUIRED");
    }
    if (targetId === proprietaire) {
      return fail("Le rôle du propriétaire ne change pas", 403, "CANNOT_CHANGE_OWNER");
    }
  }

  await prisma.participant.update({
    where: { convId_userId: { convId, userId: targetId } },
    data: { role },
  });

  return ok({
    message: role === "ADMIN" ? "Promu administrateur" : "Rétrogradé membre",
    userId: targetId,
    role,
  });
});
