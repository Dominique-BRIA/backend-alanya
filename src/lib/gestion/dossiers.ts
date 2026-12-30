import { prisma } from "@/lib/prisma";
import { nomAffichage } from "@/lib/display-name.mjs";
import { nouvelleClePlateforme } from "@/lib/dossiers/cles";
import { ErreurAdmin } from "./reponses";
import { auteurId, type SessionAdmin } from "./session";

/** Les clés du suivi de dossier et les avis envoyés, pour la console. */

const presenterCle = (c: {
  id: string;
  nom: string;
  prefixe: string;
  actif: boolean;
  creeeLe: Date;
  utiliseeLe: Date | null;
}) => ({ id: c.id, nom: c.nom, prefixe: c.prefixe, actif: c.actif, creeeLe: c.creeeLe, utiliseeLe: c.utiliseeLe });

export async function listerCles() {
  const cles = await prisma.clePlateforme.findMany({ orderBy: { creeeLe: "desc" } });
  return { cles: cles.map(presenterCle) };
}

/** Crée une clé. La clé brute n'est rendue qu'ici, une seule fois. */
export async function creerCle(brut: { nom?: unknown }, session: SessionAdmin) {
  const nom = typeof brut?.nom === "string" ? brut.nom.trim() : "";
  if (nom.length < 2 || nom.length > 80) throw new ErreurAdmin(400, "Donnez un nom de 2 à 80 caractères", "FIELD_INVALID");
  const { brute, empreinte, prefixe } = nouvelleClePlateforme();
  const cle = await prisma.clePlateforme.create({ data: { nom, empreinte, prefixe, creeePar: auteurId(session) } });
  session.audit = { cibleType: "cle_plateforme", cibleId: cle.id, motif: `clé « ${nom} » créée` };
  return { cle: presenterCle(cle), secret: brute };
}

/** Révoque une clé, pour toujours : une clé révoquée a pu fuir, on en crée une autre. */
export async function revoquerCle(id: string, session: SessionAdmin) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErreurAdmin(404, "Clé introuvable", "NOT_FOUND");
  const { count } = await prisma.clePlateforme.updateMany({ where: { id, actif: true }, data: { actif: false } });
  if (count === 0) throw new ErreurAdmin(404, "Clé introuvable ou déjà révoquée", "NOT_FOUND");
  session.audit = { cibleType: "cle_plateforme", cibleId: id, motif: "clé révoquée" };
}

const PAR_PAGE = 30;

export async function listerAvis(page: number) {
  const [total, avis] = await Promise.all([
    prisma.dossierAvis.count(),
    prisma.dossierAvis.findMany({
      orderBy: { creeLe: "desc" },
      skip: (Math.max(1, page) - 1) * PAR_PAGE,
      take: PAR_PAGE,
      include: {
        cle: { select: { nom: true } },
        user: { select: { nom: true, pseudo: true, publicNumber: true } },
      },
    }),
  ]);
  return {
    total,
    pages: Math.max(1, Math.ceil(total / PAR_PAGE)),
    items: avis.map((a) => ({
      id: a.id,
      evenement: a.evenement,
      reference: a.reference,
      organisation: a.organisation,
      unite: a.unite,
      service: a.service,
      versService: a.versService,
      piece: a.piece,
      destinataire: { nom: nomAffichage(a.user), numero: a.user.publicNumber },
      cle: a.cle?.nom ?? null,
      envoye: a.messageId !== null,
      creeLe: a.creeLe,
    })),
  };
}
