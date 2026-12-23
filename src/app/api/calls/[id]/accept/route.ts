import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { activeCallParticipants, conversationMeta } from "@/lib/calls";
import { marquerRecontacte } from "@/lib/queue";
import { enregistrementPourAgent } from "@/lib/ivr.mjs";
import { appareilSaitLeSfu } from "@/lib/sfu-salle";
import { placesMaxPour } from "@/lib/places-appel.mjs";

// POST /api/calls/:id/accept — accepte / rejoint un appel (direct ou groupe).
export const POST = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const { id } = await ctx.params;

  const part = await prisma.callParticipant.findUnique({
    where: { callId_userId: { callId: id, userId } },
    include: { call: true },
  });
  if (!part) return fail("Appel introuvable", 404, "NOT_FOUND");
  if (part.call.initiatorId === userId) return fail("L'appelant ne peut pas accepter", 400, "BAD_STATE");
  if (part.joinedAt && !part.leftAt) return fail("Déjà dans l'appel", 409, "ALREADY_JOINED");

  const status = part.call.status;
  // Autorise à rejoindre un appel RINGING ou ONGOING (invitation / transfert en
  // cours d'appel inclus). Le doublon est déjà bloqué par ALREADY_JOINED ci-dessus.
  // NO_ANSWER et BUSY rejoignent la liste : sans eux, un appel expiré par le
  // minuteur des 90 s restait acceptable, et décrocher l'aurait fait repasser
  // en ONGOING alors qu'il était déjà clos.
  if (
    status === "ENDED" ||
    status === "REJECTED" ||
    status === "MISSED" ||
    status === "NO_ANSWER" ||
    status === "BUSY"
  ) {
    return fail("Appel terminé", 409, "BAD_STATE");
  }

  // Appel en SFU (07/11/2026) : une application qui ne le connaît pas
  // décrocherait sans rien entendre. Le SFU n'est retenu que si tous les
  // membres ont une application à jour, mais un compte peut aussi décrocher
  // depuis un appareil plus ancien : c'est donc l'APPAREIL qui doit le dire,
  // par l'en-tête que seules les versions à jour envoient.
  if (part.call.moteur === "sfu" && !appareilSaitLeSfu(req)) {
    return fail("Mettez à jour Alanya Work pour rejoindre cet appel", 409, "APP_A_METTRE_A_JOUR");
  }

  const now = new Date();
  if (status === "RINGING") {
    await prisma.call.update({
      where: { id },
      data: { status: "ONGOING", answeredAt: now },
    });

    /*
     * RAPPEL ABOUTI (15/08/2026) — `callerMaskId` n'est posé que par
     * `POST /api/queue/callback` : sa présence signifie que cet appel est le
     * rappel d'un client abandonné, et on arrive ici parce qu'il A DÉCROCHÉ.
     * Il sort donc de la liste « à rappeler ».
     *
     * Ici et pas à la création de l'appel : un rappel que le client ne prend
     * pas doit rester dans la liste. Et dans le `if (RINGING)` : un
     * participant qui rejoint un appel DÉJÀ en cours (invitation, transfert)
     * n'est pas le décrochage du client rappelé.
     *
     * Volontairement silencieux en cas d'échec — une ligne d'historique de
     * file qui ne bascule pas ne doit pas faire échouer un décrochage.
     */
    if (part.call.callerMaskId) {
      try {
        await marquerRecontacte(part.call.callerMaskId, userId);
      } catch (e) {
        console.error("[accept] marquerRecontacte:", e);
      }
    }
  }
  await prisma.callParticipant.update({
    where: { callId_userId: { callId: id, userId } },
    data: { joinedAt: now, leftAt: null },
  });

  const meta = await conversationMeta(part.call.convId);
  const activeParticipants = await activeCallParticipants(id);

  /*
   * ENREGISTREMENT DE LA CONVERSATION — décidé ICI, au décrochage.
   *
   * C'est le seul instant où l'on connaît à la fois QUI décroche et que la
   * conversation commence. Le porter par l'événement temps réel aurait obligé
   * chaque client à le corréler avec son propre décrochage.
   *
   * 🔴 **ANNONCÉ AVANT DE COMMENCER** (décision du user, 12/12/2026). La réponse
   * ne dit plus « enregistre » : elle dit « cet appel est à enregistrer, APRÈS
   * l'annonce ». `enregistrer` reste dans la réponse, TOUJOURS FAUX : c'est ce
   * champ que lisent les applications d'avant, qui enregistraient sans rien
   * annoncer — elles cessent donc d'elles-mêmes, sans mise à jour.
   *
   * Silencieux en cas d'échec, et `false` par défaut : une lecture ratée ne doit
   * ni empêcher de décrocher, ni déclencher un enregistrement non autorisé.
   */
  let enregistrement: { idCompany: number | null } | null = null;
  try {
    enregistrement = await enregistrementPourAgent(prisma, userId);
  } catch (e) {
    console.error("[accept] enregistrementPourAgent:", e);
  }

  return ok({
    id,
    status: "ONGOING",
    answeredAt: now,
    isGroup: meta.isGroup,
    groupName: meta.groupName,
    /*
     * 🔴 SANS CE CHAMP, QUI REJOINT UN APPEL VIDEO ARRIVE EN AUDIO.
     *
     * Le client apprend le type d'un appel par la trame `incoming_call`. Or il
     * existe un chemin qui ne la voit jamais : application fermee, l'appel est
     * annonce par le push, et l'on decroche depuis l'ecran natif. Le client
     * n'a alors que l'identifiant, appelle `/accept`, et son `activeType`
     * restait sur sa valeur par defaut — AUDIO. La camera ne s'ouvrait pas.
     *
     * C'est le cas ORDINAIRE d'un invite : on l'ajoute a un appel en cours
     * pendant qu'il fait autre chose, son application n'est pas au premier
     * plan, et il arrive donc en audio dans un appel video.
     *
     * La reponse d'`/accept` est le seul endroit ou le serveur parle a ce
     * chemin-la : c'est ici que le type doit etre dit.
     */
    type: part.call.type,
    activeParticipants,
    /// Toujours faux depuis le 12/12/2026 : arrête les applications d'avant, qui
    /// enregistraient sans annonce.
    enregistrer: false,
    /// À enregistrer APRÈS l'annonce (trame `call_recording`).
    enregistrementAAnnoncer: enregistrement != null,
    enregistrementCompanyId: enregistrement?.idCompany ?? null,
    moteur: part.call.moteur === "sfu" ? "sfu" : "mesh",
    /// Trois personnes au plus dans un appel ordinaire, `null` pour un groupe
    /// (23/12/2026) : l'application grise « Inviter » quand c'est plein.
    placesMax: placesMaxPour(meta.isGroup),
  });
});
