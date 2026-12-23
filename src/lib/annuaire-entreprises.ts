import { prisma } from "@/lib/prisma";
import { lireOuCharger, cles, DUREES } from "@/lib/cache-redis.mjs";

/**
 * ANNUAIRE DES ENTREPRISES — types, entreprises, et les centres qu'on appelle.
 *
 * ── CE QUI EST MONTRÉ, ET À QUI ──────────────────────────────────────────
 *
 * La navigation est filtrée sur LE PAYS DE L'UTILISATEUR : on cherche à joindre
 * le service client d'une entreprise qu'on peut réellement appeler. La
 * RECHERCHE, elle, ignore ce filtre — c'est la demande explicite du user, et
 * c'est ce qui permet de trouver une entreprise étrangère qu'on connaît déjà par
 * son nom.
 *
 * ⚠️ UNE ENTREPRISE SANS PAYS N'APPARAÎT QUE DANS LA RECHERCHE. Elle ne peut
 * être rattachée à aucun pays, donc à aucune liste filtrée — mais la masquer
 * partout la rendrait introuvable. « Open solution » est dans ce cas en
 * production au 25/08/2026.
 *
 * ── CE QU'ON APPELLE ─────────────────────────────────────────────────────
 *
 * 🔴 L'ALANYA ID DU CENTRE, jamais le numéro court de l'entreprise. C'est lui
 * qu'on compose pour tomber sur le standard et son menu à touches, et chaque
 * centre a le sien. Le numéro court (`company.numero_court`) désigne
 * l'entreprise, pas un standard : il ne distingue pas les centres entre eux.
 */

/** Comptes de standard : 3 = centre d'appel, 4 = centre vocal. */
const TYPE_CENTRE_APPEL = 3;
const TYPE_CENTRE_VOCAL = 4;

/** Une entreprise « active ». La colonne est nullable, `null` vaut actif. */
/*
 * CE QUI COMPTE COMME « ACTIVE ».
 *
 * 🐛 `NOT: { actif: 0 }` PERDAIT LES ENTREPRISES DONT `actif` EST NULL. C'est la
 * logique à trois valeurs de SQL et non un défaut de Prisma : `NOT (NULL = 0)`
 * vaut NULL, donc « ni vrai ni faux », donc la ligne est écartée. Mesuré le
 * 27/09/2026 sur une base d'essai — trois entreprises, `actif` à 1, NULL et 0 :
 * seule la première ressortait.
 *
 * La colonne est `Int? @default(1)` : un NULL n'y signifie pas « désactivée »,
 * il signifie « personne ne s'est prononcé ». Une entreprise dans ce cas
 * existait en base, ne s'affichait nulle part, et rien ne disait pourquoi.
 *
 * ⚠️ SEUL `0` DÉSACTIVE, explicitement. C'est la seule valeur qui exprime une
 * décision.
 *
 * ⚠️ CE `OR` EST AU PREMIER NIVEAU DU `where`. Tout appelant qui a besoin d'un
 * autre `OR` doit l'envelopper dans un `AND: [...]` — sinon le second écrase le
 * premier et le filtre disparaît en silence. `chercherEntreprises` le fait déjà,
 * et son commentaire annonçait précisément ce jour.
 */
// ⚠️ PAS DE `as const` ICI : il rendrait le tableau `readonly`, que le type
// `CompanyWhereInput` de Prisma refuse. L'objet n'est jamais muté de toute façon.
const ACTIVE = { OR: [{ actif: { not: 0 } }, { actif: null }] };

export interface TypeEntreprise {
  idTypeCompany: number;
  libelle: string;
  /** Nombre d'entreprises VISIBLES pour cet appelant — pays compris. */
  nbEntreprises: number;
}

/**
 * Les types d'entreprise, avec le nombre d'entreprises que l'appelant verra
 * réellement derrière.
 *
 * ⚠️ LE COMPTE EST CELUI D'APRÈS FILTRE, pas le total. Annoncer « 12 » puis
 * n'en montrer aucune parce qu'aucune n'est dans le pays serait le pire des
 * deux mondes : l'utilisateur croit à une panne.
 */
export async function typesDEntreprise(idPaysUtilisateur: number | null): Promise<TypeEntreprise[]> {
  return lireOuCharger(cles.annuaireTypes(idPaysUtilisateur), DUREES.annuaire, () =>
    typesDepuisLaBase(idPaysUtilisateur),
  );
}

async function typesDepuisLaBase(idPaysUtilisateur: number | null): Promise<TypeEntreprise[]> {
  const types = await prisma.typeCompany.findMany({ orderBy: { libelle: "asc" } });

  const comptes = await prisma.company.groupBy({
    by: ["idTypeCompany"],
    where: { ...ACTIVE, ...filtrePays(idPaysUtilisateur) },
    _count: { _all: true },
  });
  const parType = new Map(comptes.map((c) => [c.idTypeCompany, c._count._all]));

  /*
   * 🐛 LE FILTRE PAR PAYS NE CHANGEAIT RIEN À L'ÉCRAN.
   *
   * Tous les types étaient rendus, y compris ceux qui n'ont AUCUNE entreprise
   * dans le pays retenu — avec un compteur à zéro. D'un pays à l'autre, la
   * liste affichait donc exactement les mêmes lignes, dans le même ordre : on
   * changeait de filtre et il ne se passait visiblement rien. Et chaque ligne
   * vide était une impasse — on cliquait pour tomber sur une liste vide.
   *
   * ⚠️ ON NE REND PLUS LES TYPES VIDES. Un type sans entreprise ici n'est pas
   * une information, c'est une porte fermée. Quand il n'en reste aucun, l'écran
   * dit « rien dans ce pays », ce qui est la vérité — et c'est bien plus utile
   * qu'une liste de portes fermées.
   */
  return types
    .map((t) => ({
      idTypeCompany: t.idTypeCompany,
      libelle: t.libelle,
      nbEntreprises: parType.get(t.idTypeCompany) ?? 0,
    }))
    .filter((t) => t.nbEntreprises > 0);
}

/**
 * Le filtre par pays.
 *
 * ⚠️ SANS PAYS CHOISI, ON VOIT TOUT. On ne peut pas filtrer sur une valeur
 * qu'on n'a pas, et rendre une liste vide reviendrait à dire qu'aucune
 * entreprise n'existe. Le cas est réel : `users.idPays` est nul pour la moitié
 * des comptes en production.
 *
 * 🔴 UNE ENTREPRISE SANS PAYS N'EST AFFICHÉE NULLE PART — tranché par le user
 * le 31/08/2026, en connaissance de cause.
 *
 * Ce que cela implique, mesuré en production le même jour : 2 entreprises
 * actives, dont **1 sans pays**. Cette entreprise-là n'apparaît donc ni dans la
 * navigation, ni dans la recherche — qui suit désormais le filtre. Elle n'est
 * pas perdue, elle est INVISIBLE tant que son `idPays` n'est pas renseigné.
 *
 * ⚠️ NE PAS « RÉPARER » ÇA en réintroduisant les non classées : la décision est
 * délibérée, et le remède est de renseigner le pays de l'entreprise.
 *
 * ⚠️ Un APPELANT sans pays, lui, voit tout : on ne peut pas filtrer sur une
 * valeur qu'on n'a pas, et lui rendre une liste vide reviendrait à dire
 * qu'aucune entreprise n'existe. `users.idPays` est nul pour la moitié des
 * comptes en production. C'est un cas distinct de celui ci-dessus.
 */
function filtrePays(idPays: number | null) {
  return idPays == null ? {} : { idPays };
}

/** Les entreprises d'un type, dans MON pays. */
/**
 * TOUTES LES ENTREPRISES D'UN PAYS, tous types confondus.
 *
 * 🔴 POURQUOI CETTE FONCTION EXISTE. La navigation demandait forcément un
 * TYPE : « les banques au Cameroun ». Or on veut aussi pouvoir poser la seule
 * question « qu'y a-t-il au Cameroun ? » — c'est ce que fait l'écran quand on
 * saisit un nom de pays dans la recherche. Passer par la recherche textuelle
 * n'aurait pas marché : elle fouille les raisons sociales et les mots-clés, pas
 * les pays, et « Cameroun » n'y aurait trouvé que les entreprises qui portent ce
 * mot dans leur nom.
 *
 * Même borne que la recherche : l'annuaire reste petit, la borne protège du jour
 * où il ne le serait plus.
 */
export async function entreprisesDuPays(idPays: number) {
  return prisma.company.findMany({
    where: { ...ACTIVE, idPays },
    orderBy: { libelle: "asc" },
    take: 200,
    select: selectionEntreprise,
  });
}

export async function entreprisesDuType(idTypeCompany: number, idPaysUtilisateur: number | null) {
  return prisma.company.findMany({
    where: { ...ACTIVE, idTypeCompany, ...filtrePays(idPaysUtilisateur) },
    orderBy: { libelle: "asc" },
    select: selectionEntreprise,
  });
}

/**
 * LES PAYS QUI ONT AU MOINS UNE ENTREPRISE.
 *
 * 🔴 SEUL LE SERVEUR PEUT RÉPONDRE À ÇA, et c'est pour cette raison que la
 * route existe : un client qui construirait le menu depuis la table `pays`
 * proposerait 67 pays dont 65 rendraient une liste vide. Le filtre doit
 * n'offrir que des choix qui mènent quelque part.
 *
 * ⚠️ Les entreprises SANS pays ne pèsent sur rien ici — elles n'ont pas de pays
 * à proposer — et elles ne s'affichent nulle part ailleurs non plus (voir
 * `filtrePays`, décision du user du 31/08/2026).
 *
 * Le même `ACTIVE` que partout ailleurs : un pays dont toutes les entreprises
 * sont désactivées ne doit pas être proposé.
 */
export async function paysAvecEntreprises(): Promise<
  { idPays: number; libelle: string; iso2: string | null }[]
> {
  return lireOuCharger(cles.annuairePays(), DUREES.annuaire, paysDepuisLaBase);
}

async function paysDepuisLaBase(): Promise<{ idPays: number; libelle: string; iso2: string | null }[]> {
  const groupes = await prisma.company.groupBy({
    by: ["idPays"],
    where: { ...ACTIVE, idPays: { not: null } },
    _count: { _all: true },
  });
  const ids = groupes
    .map((g) => g.idPays)
    .filter((id): id is number => id != null);
  if (ids.length === 0) return [];

  return prisma.pays.findMany({
    where: { idPays: { in: ids }, isDelete: false },
    // `iso2` : le drapeau devant le nom du pays dans le filtre (23/12/2026).
    select: { idPays: true, libelle: true, iso2: true },
    orderBy: { libelle: "asc" },
  });
}

/**
 * Recherche d'entreprise — DANS LE PAYS SÉLECTIONNÉ.
 *
 * 🔴 DÉCISION RENVERSÉE LE 31/08/2026, à la demande du user : « je pense que
 * c'est mieux si la recherche est alignée sur le filtrage ». Elle ignorait
 * auparavant le pays, à sa demande également — ne pas revenir en arrière sans
 * lui.
 *
 * Ce que ce renversement coûte : la recherche était le seul chemin vers une
 * entreprise étrangère, et le seul vers une entreprise SANS pays. Pour
 * l'étrangère, il suffit de changer de pays dans le filtre. Pour celle sans
 * pays, il n'y a plus de chemin du tout — le user l'a tranché, voir
 * `filtrePays` : elle ne s'affiche nulle part tant que son pays n'est pas
 * renseigné.
 *
 * Le libellé ET les mots-clés sont fouillés : `company.motcles` existe pour ça —
 * une entreprise connue sous une marque différente de sa raison sociale reste
 * trouvable.
 */
export async function chercherEntreprises(requete: string, idPays: number | null) {
  const q = requete.trim();
  if (q === "") return [];

  return prisma.company.findMany({
    where: {
      ...ACTIVE,
      ...filtrePays(idPays),
      /*
       * ⚠️ `AND` EXPLICITE, ET IL N'EST PLUS SUPERFLU — IL EST PORTEUR.
       *
       * Le `OR` ci-dessous porte les deux colonnes fouillées. Depuis le
       * 27/09/2026, `ACTIVE` en porte un AUSSI : sans cette enveloppe, les deux
       * se retrouveraient dans le même objet et le second écraserait le premier.
       * La recherche cesserait de filtrer sur l'activité, en silence — elle
       * ressortirait les entreprises désactivées.
       *
       * Ce commentaire annonçait ce jour quand `filtrePays` posait un `OR`, en
       * août. Le garder a évité le défaut ; c'est la raison de l'écrire.
       */
      AND: [
        {
          OR: [
            { libelle: { contains: q, mode: "insensitive" } },
            { motcles: { contains: q, mode: "insensitive" } },
          ],
        },
      ],
    },
    orderBy: { libelle: "asc" },
    // L'annuaire reste petit ; la borne protège du cas où il ne le serait plus.
    take: 50,
    select: selectionEntreprise,
  });
}

const selectionEntreprise = {
  idCompany: true,
  libelle: true,
  description: true,
  adresse: true,
  idPays: true,
  pays: { select: { libelle: true, iso2: true } },
  ville: { select: { nom: true } },
} as const;

export interface ServiceTouche {
  /** Le numéro de touche à composer dans le menu. */
  touche: number;

  /**
   * Le nom du service, ou `null` quand il n'est PAS renseigné.
   *
   * 🔴 `null` ET NON UN LIBELLÉ DE REPLI. Le serveur ne fabrique pas de nom :
   * c'est le client qui affichera « Sans nom », dans la langue de
   * l'utilisateur — l'application en parle neuf, et un repli écrit ici serait
   * du français servi à tout le monde.
   *
   * ⚠️ Ne pas y mettre « Touche N » non plus : ça RESSEMBLE à un nom de
   * service, et l'appelant croirait lire un intitulé réel. Le numéro de touche
   * voyage déjà dans [touche] — le client l'affiche à part, ce qui garde le
   * geste actionnable sans inventer d'intitulé.
   */
  nom: string | null;
}

export interface CentreEntreprise {
  /** `appel` = standard humain, `vocal` = serveur vocal. */
  type: "appel" | "vocal";
  nom: string;
  /** L'Alanya ID à composer. */
  alanyaId: string;
  services: ServiceTouche[];
}

/**
 * Les centres d'une entreprise, avec les services de chaque touche.
 *
 * ⚠️ LES CENTRES VIENNENT DE `users`, pas des tables de touches. Un centre qui
 * n'a encore AUCUNE touche configurée existe quand même, et on peut l'appeler :
 * le déduire des seules lignes `center` / `center_audio` l'aurait fait
 * disparaître de l'annuaire tant que personne ne l'a paramétré.
 */
export async function centresDeLEntreprise(idCompany: number): Promise<CentreEntreprise[]> {
  const comptes = await prisma.user.findMany({
    where: { idCompany, typeCompte: { in: [TYPE_CENTRE_APPEL, TYPE_CENTRE_VOCAL] } },
    select: { id: true, publicNumber: true, nom: true, pseudo: true, typeCompte: true },
    orderBy: { publicNumber: "asc" },
  });
  if (comptes.length === 0) return [];

  const ids = comptes.map((c) => c.id);

  const touchesAppel = await prisma.center.findMany({
    where: { center_alanyaID: { in: ids } },
    select: { center_alanyaID: true, menuNro: true, nomService: true, libelle: true },
  });
  const touchesVocal = await prisma.centerAudio.findMany({
    where: { center_alanyaID: { in: ids } },
    select: { center_alanyaID: true, menuNro: true, titre: true },
  });

  return comptes.map((compte) => {
    const estVocal = compte.typeCompte === TYPE_CENTRE_VOCAL;
    const nom = (compte.nom ?? compte.pseudo ?? "").trim() || compte.publicNumber;

    const services: ServiceTouche[] = estVocal
      ? touchesVocal
          .filter((t) => t.center_alanyaID === compte.id)
          .map((t) => ({
            touche: t.menuNro,
            // Vide en base → `null`. Les six touches vocales de la production
            // sont dans ce cas au 25/08/2026 : ce n'est pas un cas de bord,
            // c'est ce que l'écran affichera.
            nom: (t.titre ?? "").trim() || null,
          }))
      : touchesAppel
          .filter((t) => t.center_alanyaID === compte.id)
          .map((t) => ({
            touche: t.menuNro ?? 0,
            // `nom_service` est le nom À MONTRER à l'appelant ; `libelle` est le
            // nom interne de la ligne et ne sert que de repli. Les deux vides →
            // `null`, et c'est le client qui dira « Sans nom ».
            nom: (t.nomService ?? "").trim() || (t.libelle ?? "").trim() || null,
          }));

    // Dédoublonné par touche : la plateforme de l'équipe peut poser plusieurs
    // agents sur la MÊME touche (c'est le cas de la touche 1 du 202020), et
    // l'appelant, lui, ne compose ce chiffre qu'une fois.
    const parTouche = new Map<number, ServiceTouche>();
    for (const s of services) if (!parTouche.has(s.touche)) parTouche.set(s.touche, s);

    return {
      type: estVocal ? ("vocal" as const) : ("appel" as const),
      nom,
      alanyaId: compte.publicNumber,
      services: [...parTouche.values()].sort((a, b) => a.touche - b.touche),
    };
  });
}
