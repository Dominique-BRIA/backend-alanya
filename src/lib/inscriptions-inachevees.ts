import { type Prisma } from "@prisma/client";
import { TYPE_COMPTE_OFFICIEL } from "@/lib/compte-officiel.mjs";

/**
 * LES INSCRIPTIONS INACHEVÉES (11/12/2026).
 *
 * Le compte naît à la PREMIÈRE étape de l'inscription (le numéro, avec ou sans
 * adresse : `/api/auth/register`, `/api/auth/verify`), et ne devient
 * utilisable qu'à la seconde (`/api/auth/setup` : nom et mot de passe). Qui
 * s'arrête entre les deux laisse un compte vide : sans nom, sans mot de passe,
 * jamais connecté. Le 11/12/2026, 29 comptes sur 317 en production.
 *
 * 🔴 LE FILTRE EST VOLONTAIREMENT ÉTROIT. Les enseignes et le compte officiel
 * sont créés eux aussi SANS mot de passe : ils sont écartés par leur type
 * (`typeCompte = 0`, compte personnel seulement). Et rien n'est retenu qui
 * porte la moindre trace d'usage : session, message, conversation, version
 * d'application, nom ou pseudo.
 *
 * ⚠️ SAUF LA BIENVENUE : le compte officiel ouvre d'office une conversation
 * avec chaque nouveau compte (et le rattrapage de bienvenue l'a fait pour les
 * anciens). Une conversation À DEUX avec l'officiel, où le compte n'a jamais
 * écrit, n'est pas une trace d'usage — 14 des 29 comptes du 11/12/2026
 * n'avaient que celle-là. Toute AUTRE conversation protège le compte.
 */
export const INSCRIPTION_INACHEVEE: Prisma.UserWhereInput = {
  typeCompte: 0,
  passwordHash: null,
  lastSeen: null,
  AND: [
    { OR: [{ nom: null }, { nom: "" }] },
    { OR: [{ pseudo: null }, { pseudo: "" }] },
  ],
  refreshTokens: { none: {} },
  participations: {
    every: { conv: { isGroup: false, participants: { some: { user: { typeCompte: TYPE_COMPTE_OFFICIEL } } } } },
  },
  sentMessages: { none: {} },
  appareilsVersions: { none: {} },
};

/** Les inscriptions inachevées commencées avant `avant` : celles qu'on peut effacer. */
export function inacheveesAvant(avant: Date): Prisma.UserWhereInput {
  return { ...INSCRIPTION_INACHEVEE, createdAt: { lt: avant } };
}
