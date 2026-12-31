/**
 * Les rôles et les permissions de la console de gestion (alanyavox.com/gestion).
 *
 * 🔁 DEPUIS LE 24/10/2026, À L'IDENTIQUE D'ALANYA2026 (`Alanya2026/Alanya-backend`,
 * `src/constants/adminRoles.js`) : un compte Alanya promu « Admin » ou
 * « Super Admin » se connecte à la console, et chaque rôle a SA liste de
 * permissions — les mêmes noms, la même frontière entre les deux rôles.
 *
 * Une seule différence, voulue (décision du user du 24/10) : le rôle n'est pas
 * dans `users.type_compte`, qui dit chez nous ce qu'EST le compte (agent,
 * centre d'appels, compte officiel…) et que lit alanyaCenter, mais dans sa
 * propre colonne, `users.role_admin`.
 *
 * Les NOMS comptent : la console masque ses menus et ses boutons d'après la
 * liste que renvoie `GET /api/admin/me`. Un nom changé ici, et l'écran
 * correspondant disparaît sans erreur.
 */

/** Ce qu'un administrateur peut faire (leur `ADMIN_PERMISSIONS`). */
const PERMISSIONS_ADMIN = [
  // Lecture et diagnostic
  "stats.read",
  "users.read",
  "groups.read",
  "media.read",
  "meetings.read",
  "broadcasts.read",
  "trips.read",
  "purges.read",
  "settings.read",
  "phones.read",
  "official.read",
  "villes.read",
  "audit.read",
  // Modération
  "reports.read",
  "reports.handle",
  // Exports
  "users.export",
  "analytics.export",
  // Son propre compte
  "profile.read",
  "profile.update",
  "profile.password",
  // Contenus
  "media.delete",
  "meetings.end",
  "meetings.delete",
  "groups.delete",
  // Comptes, sans les actions irréversibles
  "users.create",
  "users.phone",
  // Diffusions
  "broadcasts.send",
  "broadcasts.cancel",
  // Assistance éditoriale
  "ai.editorial",
  // Dossiers d'identité
  "verifications.read",
  "verifications.decide",
  // Enseignes de l'API développeur : valider, refuser, suspendre (19/12/2026)
  "enseignes.read",
  "enseignes.decide",
  // Les avis de suivi de dossier envoyés par l'API (30/12/2026)
  "dossiers.read",
  // Stickers
  "stickers.read",
  "stickers.write",
  "stickers.moderate",
] as const;

/** Ce que le super-admin est seul à pouvoir faire (leur `SUPER_ADMIN_ONLY`). */
const PERMISSIONS_SUPER_ADMIN_SEUL = [
  "users.ban",
  "users.unban",
  "users.role",
  // Donner ou retirer une fonction à un AUTRE compte (30/12/2026).
  "fonctions.write",
  // La liste des vérifications et leur journal, SANS les résultats : quelqu'un
  // d'autre que les vérificateurs doit pouvoir lire qui a vérifié quoi.
  "empreintes.read",
  // Le journal des suivis en direct, SANS les positions : même raison.
  "deplacements.read",
  // Une clé de suivi de dossier fait parler N'IMPORTE QUELLE organisation.
  "dossiers.cles",
  "users.socle",
  // Le nombre de sessions web d'un compte (10/12/2026).
  "users.sessions",
  "users.delete",
  "purges.run",
  "purges.settings",
  "trips.purge",
  "settings.write",
  "phones.reserve",
  "phones.release",
  "official.create",
  "welcome.read",
  "welcome.draft",
  "welcome.publish",
  "welcome.backfill",
  "welcome.status",
  "stickers.publish",
  "stickers.settings",
] as const;

/**
 * LES FONCTIONS (30/12/2026, réunion : « séparer les rôles »).
 *
 * Ce qui engage quelqu'un — accuser une personne, écrire à toute la plateforme
 * — n'est dans AUCUN rôle, pas même celui du super-admin : une fonction se
 * donne compte par compte, et le super-admin ne peut pas se la donner à
 * lui-même. Table `gestion_fonction`.
 *
 * `acces.limite` retire au contraire tout ce que donne le rôle : le compte ne
 * voit que ses fonctions. C'est le « compte dédié à la vérification ».
 */
const PERMISSIONS_FONCTIONS = {
  "empreintes.demander": ["empreintes.read", "empreintes.demander"],
  "empreintes.autoriser": ["empreintes.read", "empreintes.decider"],
  "diffusions.valider": ["broadcasts.read", "broadcasts.validate"],
  // Voir quelqu'un se déplacer sur la carte (A11).
  "deplacements.suivre": ["deplacements.read", "deplacements.suivre"],
  "acces.limite": [],
} as const;

export type Fonction = keyof typeof PERMISSIONS_FONCTIONS;
export const FONCTIONS = Object.keys(PERMISSIONS_FONCTIONS) as Fonction[];

/** Ce que garde un compte à accès limité, en plus de ses fonctions. */
const PERMISSIONS_MINIMALES = ["profile.read", "profile.update", "profile.password"] as const;

/*
 * Absentes, et c'est voulu : la facturation (`billing.*`, exclue par le user
 * le 15/10 puis le 24/10/2026), le coffre-fort et les clés de sauvegarde de
 * leur chiffrement (`safebox.*`, `backup.keys` : le nôtre est différent). Ne
 * pas les déclarer suffit à faire disparaître les écrans de la console.
 */

export const TOUTES_LES_PERMISSIONS = [...PERMISSIONS_ADMIN, ...PERMISSIONS_SUPER_ADMIN_SEUL] as const;

type PermissionDeFonction = (typeof PERMISSIONS_FONCTIONS)[Fonction][number];
export type Permission = (typeof TOUTES_LES_PERMISSIONS)[number] | PermissionDeFonction;

export const ROLE_UTILISATEUR = 0;
export const ROLE_ADMIN = 1;
export const ROLE_SUPER_ADMIN = 2;

const PERMISSIONS_PAR_ROLE: Record<number, ReadonlySet<Permission>> = {
  [ROLE_ADMIN]: new Set(PERMISSIONS_ADMIN),
  [ROLE_SUPER_ADMIN]: new Set(TOUTES_LES_PERMISSIONS),
};

/** Les permissions d'un compte de la console : son rôle, plus ses fonctions. */
function permissionsEffectives(role: number, fonctions: readonly string[]): Set<Permission> {
  // Un simple utilisateur n'a rien, même si une fonction traînait en base.
  if (!PERMISSIONS_PAR_ROLE[role]) return new Set();
  const connues = FONCTIONS.filter((f) => fonctions.includes(f));
  const base: Iterable<Permission> = connues.includes("acces.limite") ? PERMISSIONS_MINIMALES : PERMISSIONS_PAR_ROLE[role];
  return new Set<Permission>([...base, ...connues.flatMap((f): readonly Permission[] => PERMISSIONS_FONCTIONS[f])]);
}

/** Ce compte a-t-il cette permission ? */
export function peut(role: number, permission: Permission, fonctions: readonly string[] = []): boolean {
  return permissionsEffectives(role, fonctions).has(permission);
}

/** Les permissions d'un compte, triées : c'est ce que la console lit. */
export function permissionsDe(role: number, fonctions: readonly string[] = []): Permission[] {
  return [...permissionsEffectives(role, fonctions)].sort();
}
