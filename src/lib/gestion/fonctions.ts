import { prisma } from "@/lib/prisma";
import { nomAffichage } from "@/lib/display-name.mjs";
import { FONCTIONS, ROLE_UTILISATEUR, type Fonction } from "./permissions";
import { ErreurAdmin } from "./reponses";
import { auteurId, type SessionAdmin } from "./session";

/** Les comptes de la console et leurs fonctions, pour l'écran « Rôles ». */
export async function listerFonctions() {
  const comptes = await prisma.user.findMany({
    where: { roleAdmin: { gt: ROLE_UTILISATEUR }, isDelete: false },
    orderBy: [{ roleAdmin: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      nom: true,
      pseudo: true,
      publicNumber: true,
      email: true,
      roleAdmin: true,
      fonctionsGestion: { select: { fonction: true } },
    },
  });
  return {
    comptes: comptes.map((c) => ({
      id: c.id,
      nom: nomAffichage(c),
      numero: c.publicNumber,
      email: c.email,
      role: c.roleAdmin,
      fonctions: c.fonctionsGestion.map((f) => f.fonction).sort(),
    })),
  };
}

/**
 * Remplace les fonctions d'un compte.
 *
 * 🔴 JAMAIS LES SIENNES. Sans cette garde, le super-admin réunirait seul toutes
 * les fonctions en deux clics, et la séparation ne séparerait plus personne.
 */
export async function ecrireFonctions(id: string, brut: unknown, session: SessionAdmin) {
  if (id === session.userId) {
    throw new ErreurAdmin(403, "Vous ne pouvez pas changer vos propres fonctions", "CANNOT_TARGET_SELF");
  }
  if (!Array.isArray(brut) || brut.some((f) => !FONCTIONS.includes(f as Fonction))) {
    throw new ErreurAdmin(400, "Fonction inconnue", "FIELD_INVALID");
  }
  const voulues = [...new Set(brut as Fonction[])];
  const compte = await prisma.user.findUnique({
    where: { id },
    select: { roleAdmin: true, isDelete: true, fonctionsGestion: { select: { fonction: true } } },
  });
  if (!compte || compte.isDelete) throw new ErreurAdmin(404, "Utilisateur introuvable", "USER_NOT_FOUND");
  if (compte.roleAdmin <= ROLE_UTILISATEUR) {
    throw new ErreurAdmin(400, "Donnez d'abord un rôle d'administration à ce compte", "INSUFFICIENT_ROLE");
  }
  const avant = compte.fonctionsGestion.map((f) => f.fonction);
  const ajoutees = voulues.filter((f) => !avant.includes(f));
  const retirees = avant.filter((f) => !voulues.includes(f as Fonction));
  await prisma.$transaction([
    prisma.gestionFonction.deleteMany({ where: { userId: id, fonction: { in: retirees } } }),
    prisma.gestionFonction.createMany({
      data: ajoutees.map((fonction) => ({ userId: id, fonction, donneePar: auteurId(session) })),
      skipDuplicates: true,
    }),
  ]);
  session.audit = {
    motif:
      [ajoutees.length ? `donné : ${ajoutees.join(", ")}` : null, retirees.length ? `retiré : ${retirees.join(", ")}` : null]
        .filter(Boolean)
        .join(" ; ") || "aucun changement",
  };
  return { id, fonctions: voulues.sort() };
}
