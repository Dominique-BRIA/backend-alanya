import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { addContactSchema } from "@/lib/validation";
import { nomAffichage } from "@/lib/display-name.mjs";
import { avatarPublicUrl } from "@/lib/avatar";
import { comptesParNumerosPublics } from "@/lib/publicNumber";

interface ContactWithUser {
  id: string;
  alias: string | null;
  isBlocked: boolean;
  contact: {
    id: string;
    publicNumber: string;
    pseudo: string | null;
    avatarUrl: string | null;
    statusMsg: string | null;
    nomVerrouille: boolean;
    isOnline: number;
    lastSeen: Date | null;
    lastSeenVisibility: number;
  };
}

// OPTIONS — répond aux preflight CORS (Flutter mobile + Vercel)
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

// GET /api/contacts — liste le répertoire de l'utilisateur.
export const GET = withAuth(async (_req: NextRequest, userId: string) => {
  const contacts = await prisma.contact.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: { contact: true },
  });

  return ok({
    contacts: contacts.map((c: ContactWithUser) => ({
      id: c.id,
      // Un compte qui refuse d'être renommé : son nom donné est ignoré (il
      // reste en base, et revient s'il rouvre la possibilité).
      alias: c.contact.nomVerrouille ? null : c.alias,
      nomVerrouille: c.contact.nomVerrouille,
      isBlocked: c.isBlocked,
      user: {
        id: c.contact.id,
        publicNumber: c.contact.publicNumber,
        pseudo: nomAffichage(c.contact),
        avatarUrl: avatarPublicUrl(c.contact.avatarUrl ?? null),
        statusMsg: c.contact.statusMsg ?? null,
        /*
         * LA PRÉSENCE DU CONTACT (13/12/2026). Ajout FACULTATIF : les clients
         * qui l'ignorent continuent de n'afficher aucune pastille.
         *
         * Elle manquait, et le web avait donc `online: false` écrit en dur dans
         * son service de contacts : le point vert de l'écran Contacts et celui
         * de « Nouvelle discussion » étaient du CODE MORT, jamais affiché même
         * pour quelqu'un de réellement connecté.
         *
         * Même règle de confidentialité que les conversations : `lastSeen`
         * à 0 → on n'annonce rien, et ce n'est pas au client d'y veiller.
         */
        isOnline: c.contact.lastSeenVisibility === 0 ? 0 : c.contact.isOnline,
        lastSeen:
          c.contact.lastSeenVisibility === 0
            ? null
            : (c.contact.lastSeen?.toISOString() ?? null),
      },
    })),
  });
});

// POST /api/contacts — ajoute un contact via son numéro public à 6 chiffres.
export const POST = withAuth(async (req: NextRequest, userId: string) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("Corps de requête JSON invalide", 400, "BAD_JSON");
  }

  const parsed = addContactSchema.safeParse(body);
  if (!parsed.success) {
    const msg = parsed.error.errors.map((e) => e.message).join(", ");
    return fail(msg || "Données invalides", 422, "VALIDATION");
  }
  const { publicNumber, alias } = parsed.data;

  // La résolution « numéro → compte » vit dans `comptesParNumerosPublics` et
  // n'est plus écrite ici : les listes de contacts résolvent les numéros composés
  // au clavier de la même façon, et deux résolutions séparées finiraient par ne
  // plus accepter les mêmes saisies — un numéro ajoutable au répertoire mais
  // refusé dans une liste. Comportement inchangé : la colonne est unique, ce
  // `IN (...)` d'un seul élément trouve exactement ce que trouvait `findUnique`.
  const comptes = await comptesParNumerosPublics([publicNumber]);
  const targetId = comptes.get(publicNumber);
  if (!targetId) return fail("Aucun utilisateur avec ce numéro Alanya", 404, "NOT_FOUND");
  if (targetId === userId) return fail("Tu ne peux pas t'ajouter toi-même", 400, "SELF");

  const existing = await prisma.contact.findUnique({
    where: { userId_contactId: { userId, contactId: targetId } },
  });
  if (existing) return fail("Ce contact est déjà dans ton répertoire", 409, "ALREADY_CONTACT");

  // Un compte qui refuse d'être renommé s'enregistre sous son propre nom.
  const cible = await prisma.user.findUnique({
    where: { id: targetId },
    select: { nomVerrouille: true },
  });
  const created = await prisma.contact.create({
    data: { userId, contactId: targetId, alias: cible?.nomVerrouille ? null : alias },
    include: { contact: true },
  });

  return ok(
    {
      id: created.id,
      alias: created.alias,
      nomVerrouille: created.contact.nomVerrouille,
      isBlocked: created.isBlocked,
      user: {
        id: created.contact.id,
        publicNumber: created.contact.publicNumber,
        pseudo: nomAffichage(created.contact),
        avatarUrl: avatarPublicUrl(created.contact.avatarUrl ?? null),
      },
    },
    201,
  );
});
