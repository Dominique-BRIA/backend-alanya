import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { MEMBRE_ACTIF } from "@/lib/appartenance.mjs";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { createCallSchema } from "@/lib/validation";
import { assertParticipant } from "@/modules/messaging/access";
import {
  conversationMeta,
  serialiseAppelPour,
  estOccupe,
  DELAI_SANS_REPONSE_MS,
} from "@/lib/calls";
import { nomAffichage } from "@/lib/display-name.mjs";
import { ouvreUnStandard } from "@/lib/ivr.mjs";
import { placesMaxPour } from "@/lib/places-appel.mjs";
import { TYPE_COMPTE_ENSEIGNE } from "@/lib/developer/enseignes";
import { avatarPublicUrl } from "@/lib/avatar";
import { moteurPour } from "@/lib/reglages-appels";

// GET /api/calls — historique des appels de l'utilisateur (50 derniers).
export const GET = withAuth(async (_req: NextRequest, userId: string) => {
  const parts = await prisma.callParticipant.findMany({
    where: { userId },
    orderBy: { call: { startedAt: "desc" } },
    take: 50,
    include: {
      call: {
        include: {
          initiator: true,
          callerMask: true,
          participants: { include: { user: true } },
        },
      },
    },
  });

  const convIds = [...new Set(parts.map((p) => p.call.convId).filter(Boolean))] as string[];
  const convs = await prisma.conversation.findMany({
    where: { id: { in: convIds } },
    select: { id: true, isGroup: true, name: true },
  });
  const convMap = new Map(convs.map((c) => [c.id, c]));

  // Formulé pour CE destinataire par le point commun `serialiseAppelPour` —
  // `isOutgoing` dérivé de l'initiateur réel, libellé déjà écrit, et statut du
  // POINT DE VUE du participant (un transféreur sorti d'un appel qui continue
  // voit « terminé », pas « en cours »).
  //
  // Cette route reconstruisait la même charge à la main, à quelques lignes près.
  // C'est exactement la divergence que le fichier partagé existe pour empêcher :
  // le statut virtuel n'aurait été appliqué qu'aux deux autres lectures.
  const calls = parts.map((p) =>
    serialiseAppelPour(
      p.call,
      p.call.convId ? convMap.get(p.call.convId) ?? null : null,
      userId,
    ),
  );

  // Déduplique (un appel = une entrée par participant).
  const seen = new Set<string>();
  const unique = calls.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });

  return ok({ calls: unique });
});

// POST /api/calls — démarre un appel (statut RINGING) dans une conversation.
export const POST = withAuth(async (req: NextRequest, userId: string) => {
  const { convId, type } = createCallSchema.parse(await req.json());
  await assertParticipant(convId, userId);

  // AUTO-CLEANUP des appels restés bloqués en sonnerie après un crash de l'app.
  //
  // Deux corrections par rapport à la version précédente :
  //  - le seuil passe de 2 min à 90 s, la valeur du minuteur Telecom côté
  //    Android. Quand les deux divergent, l'appel disparaît de l'écran du
  //    téléphone avant que le serveur ne le clôture ;
  //  - le statut devient NO_ANSWER et non ENDED. Un ENDED sans durée forçait le
  //    client à deviner « personne n'a décroché » à partir de `durationSec == 0`,
  //    ce qui est précisément le bricolage qu'on retire.
  const staleThreshold = new Date(Date.now() - DELAI_SANS_REPONSE_MS);
  const staleCalls = await prisma.callParticipant.findMany({
    where: {
      userId,
      leftAt: null,
      call: {
        status: "RINGING",
        startedAt: { lt: staleThreshold },
      },
    },
    select: { callId: true },
  });
  if (staleCalls.length > 0) {
    await prisma.call.updateMany({
      where: { id: { in: staleCalls.map((s) => s.callId) } },
      data: { status: "NO_ANSWER", endedAt: new Date() },
    });
    await prisma.callParticipant.updateMany({
      where: { callId: { in: staleCalls.map((s) => s.callId) } },
      data: { leftAt: new Date() },
    });
  }

  if (await estOccupe(userId)) {
    return fail("Vous êtes déjà en appel", 409, "BUSY");
  }

  const convParts = await prisma.participant.findMany({
    where: { convId, ...MEMBRE_ACTIF },
    select: { userId: true },
  });
  const memberIds = convParts.map((p) => p.userId);

  // L'APPELÉ est-il déjà en ligne ? Ce contrôle n'existait pas : seul
  // l'appelant était vérifié, si bien qu'un second appelant pouvait faire
  // sonner quelqu'un déjà en communication.
  //
  // Uniquement en direct : dans un groupe, qu'un membre soit occupé ne doit pas
  // empêcher l'appel pour tous les autres.
  const autresMembres = memberIds.filter((id) => id !== userId);
  if (autresMembres.length === 1) {
    const calleeId = autresMembres[0];
    /**
     * ⚠️ EXCEPTION CENTRE D'APPELS — sans elle, un standard ne prend qu'un seul
     * appel à la fois.
     *
     * `estOccupe` se calcule sur les lignes `callParticipant` d'un appel en
     * sonnerie ou en cours. Or le numéro d'un centre est participant de CHAQUE
     * appel qu'on lui passe : dès le premier appelant, le centre serait déclaré
     * occupé et tous les suivants recevraient `CALLEE_BUSY`. C'est exactement
     * l'inverse de ce qu'on attend d'un standard, dont le rôle est justement de
     * recevoir plusieurs appelants en parallèle.
     *
     * Le contrôle d'occupation n'est pas perdu pour autant : il est reporté sur
     * L'AGENT, au moment de la touche, où il a un sens — c'est lui qui ne peut
     * tenir qu'une conversation à la fois.
     */
    const cible = await prisma.user.findUnique({
      where: { id: calleeId },
      select: { typeCompte: true, appelsContactsSeulement: true },
    });

    /*
     * 🔴 UNE ENSEIGNE NE REÇOIT PAS D'APPELS (07/11/2026). C'est le compte au
     * nom duquel l'API envoie ses messages : personne ne s'y connecte, aucun
     * téléphone ne sonnerait. Refusé avant de sonner, avec un motif que les
     * clients traduisent.
     */
    if (cible?.typeCompte === TYPE_COMPTE_ENSEIGNE) {
      return fail("Ce compte envoie des messages automatiques et ne reçoit pas d'appels", 403, "APPEL_ENSEIGNE");
    }

    /*
     * 🔴 « CONTACTS PRÉFÉRÉS UNIQUEMENT » (29/10/2026, user) : l'appelé n'accepte
     * que les appels des comptes qu'il a enregistrés. Refusé AVANT de sonner :
     * l'appelant reçoit le motif, l'appelé n'est pas dérangé. Un standard
     * (centre d'appels, centre vocal) n'est pas concerné : il est fait pour
     * recevoir n'importe qui.
     */
    if (cible?.appelsContactsSeulement && !ouvreUnStandard(cible)) {
      const connu = await prisma.contact.findFirst({
        where: { userId: calleeId, contactId: userId, isBlocked: false },
        select: { id: true },
      });
      if (!connu) {
        return fail(
          "Ce correspondant n'accepte que les appels de ses contacts",
          403,
          "APPEL_CONTACTS_SEULEMENT",
        );
      }
    }
    /*
     * ⚠️ `ouvreUnStandard` ET NON `estCompteCentre` (corrigé le 18/08/2026).
     *
     * `estCompteCentre` ne reconnaît que `type_compte = 3`. Un CENTRE VOCAL est
     * en 4 : il retombait donc dans le cas ordinaire et se déclarait occupé dès
     * le premier appelant, alors qu'un serveur vocal n'a par nature aucune
     * raison de ne servir qu'une personne à la fois — il ne fait que jouer des
     * sons, il n'y a personne à monopoliser.
     *
     * La question posée ici n'est pas « est-ce un centre d'appels ? » mais
     * « ce numéro ouvre-t-il un standard ? ». Les deux sortes y répondent oui.
     */
    if (!ouvreUnStandard(cible) && (await estOccupe(calleeId))) {
      // L'appel est tracé plutôt que simplement refusé : sans cette ligne,
      // l'appelant ne verrait aucune trace de sa tentative dans l'historique.
      // Les deux participants sont marqués `leftAt` : l'appel est clos d'emblée
      // et ne peut pas bloquer un appel suivant.
      const now = new Date();
      await prisma.call.create({
        data: {
          initiatorId: userId,
          convId,
          type,
          status: "BUSY",
          endedAt: now,
          participants: {
            create: memberIds.map((id) => ({ userId: id, leftAt: now })),
          },
        },
      });
      return fail("Le correspondant est déjà en appel", 409, "CALLEE_BUSY");
    }
  }

  // Le moteur de l'appel, fixé ici pour toute sa durée (07/11/2026) : le SFU
  // pour un GROUPE si la console l'a choisi et que tous les membres ont une
  // application qui le sait ; le direct (mesh) sinon, et toujours à deux.
  const meta = await conversationMeta(convId);
  const moteur = meta.isGroup ? await moteurPour(memberIds) : "mesh";

  const call = await prisma.call.create({
    data: {
      initiatorId: userId,
      convId,
      type,
      status: "RINGING",
      moteur,
      participants: {
        create: memberIds.map((id) => ({
          userId: id,
          joinedAt: id === userId ? new Date() : null,
        })),
      },
    },
    include: {
      initiator: true,
      participants: { include: { user: true } },
    },
  });

  const callees = call.participants
    .filter((p) => p.userId !== userId)
    .map((p) => ({
      userId: p.userId,
      pseudo: nomAffichage(p.user),
      publicNumber: p.user.publicNumber,
      avatarUrl: avatarPublicUrl(p.user.avatarUrl ?? null),
    }));

  return ok(
    {
      id: call.id,
      convId: call.convId,
      type: call.type,
      status: call.status,
      isGroup: meta.isGroup,
      groupName: meta.groupName,
      memberCount: meta.memberCount,
      callees,
      callerName: nomAffichage(call.initiator),
      moteur,
      // Trois personnes au plus dans un appel ordinaire (23/12/2026).
      placesMax: placesMaxPour(meta.isGroup),
    },
    201,
  );
});
