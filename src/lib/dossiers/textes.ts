/**
 * LES TROIS AVIS D'UN DOSSIER, dans les neuf langues de l'application
 * (réunion du 30/12/2026, A1). La langue est celle du compte (`users.langue`) :
 * inconnue, elle retombe sur le français.
 *
 * 🔴 AUCUN DE CES TEXTES NE NOMME LA PERSONNE QUI TRAITE LE DOSSIER : seuls
 * l'organisation, l'unité et le service apparaissent (décision de la réunion).
 */
export type Evenement = "pris_en_charge" | "transfere" | "piece_manquante";

type Avis = {
  dossier: string;
  pris_en_charge: (service: string) => string;
  transfere: (de: string, vers: string) => string;
  piece_manquante: (piece: string) => string;
};

const TEXTES: Record<string, Avis> = {
  fr: {
    dossier: "Dossier",
    pris_en_charge: (s) => `Votre dossier est pris en charge au service ${s}.`,
    transfere: (a, b) => `Votre dossier est transféré du service ${a} au service ${b}.`,
    piece_manquante: (p) => `Il manque une pièce à votre dossier : ${p}`,
  },
  en: {
    dossier: "File",
    pris_en_charge: (s) => `Your file is now being handled by the ${s} department.`,
    transfere: (a, b) => `Your file has been transferred from the ${a} department to the ${b} department.`,
    piece_manquante: (p) => `A document is missing from your file: ${p}`,
  },
  es: {
    dossier: "Expediente",
    pris_en_charge: (s) => `Su expediente está siendo tramitado por el servicio ${s}.`,
    transfere: (a, b) => `Su expediente ha sido transferido del servicio ${a} al servicio ${b}.`,
    piece_manquante: (p) => `Falta un documento en su expediente: ${p}`,
  },
  de: {
    dossier: "Vorgang",
    pris_en_charge: (s) => `Ihr Vorgang wird jetzt in der Abteilung ${s} bearbeitet.`,
    transfere: (a, b) => `Ihr Vorgang wurde von der Abteilung ${a} an die Abteilung ${b} übergeben.`,
    piece_manquante: (p) => `In Ihrem Vorgang fehlt ein Dokument: ${p}`,
  },
  pt: {
    dossier: "Processo",
    pris_en_charge: (s) => `O seu processo está a ser tratado pelo serviço ${s}.`,
    transfere: (a, b) => `O seu processo foi transferido do serviço ${a} para o serviço ${b}.`,
    piece_manquante: (p) => `Falta um documento no seu processo: ${p}`,
  },
  ru: {
    dossier: "Дело",
    pris_en_charge: (s) => `Ваше дело принято в работу. Отдел: ${s}.`,
    transfere: (a, b) => `Ваше дело передано. Из отдела: ${a}. В отдел: ${b}.`,
    piece_manquante: (p) => `В вашем деле не хватает документа: ${p}`,
  },
  zh: {
    dossier: "档案",
    pris_en_charge: (s) => `您的档案已由「${s}」部门受理。`,
    transfere: (a, b) => `您的档案已从「${a}」部门转交至「${b}」部门。`,
    piece_manquante: (p) => `您的档案缺少以下材料：${p}`,
  },
  sv: {
    dossier: "Ärende",
    pris_en_charge: (s) => `Ditt ärende handläggs nu av avdelningen ${s}.`,
    transfere: (a, b) => `Ditt ärende har överförts från avdelningen ${a} till avdelningen ${b}.`,
    piece_manquante: (p) => `Det saknas en handling i ditt ärende: ${p}`,
  },
  no: {
    dossier: "Sak",
    pris_en_charge: (s) => `Saken din behandles nå av avdelingen ${s}.`,
    transfere: (a, b) => `Saken din er overført fra avdelingen ${a} til avdelingen ${b}.`,
    piece_manquante: (p) => `Det mangler et dokument i saken din: ${p}`,
  },
};

/**
 * Un crochet devient un BOUTON chez les clients (`[Oui]`) et disparaît de la
 * phrase : un libellé ou une pièce qui en contient passe en parenthèses.
 */
const sansCrochets = (t: string) => t.replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim();

export interface ContenuAvis {
  evenement: Evenement;
  organisation: string;
  unite: string;
  service: string;
  versService?: string | null;
  piece?: string | null;
  reference?: string | null;
}

/** Le message complet : l'en-tête (organisation, unité, service, dossier), puis l'avis. */
export function texteAvis(c: ContenuAvis, langue: string | null | undefined): string {
  const t = TEXTES[(langue ?? "").toLowerCase()] ?? TEXTES.fr;
  const n = (x: string | null | undefined) => sansCrochets(x ?? "");
  const phrase =
    c.evenement === "pris_en_charge"
      ? t.pris_en_charge(n(c.service))
      : c.evenement === "transfere"
        ? t.transfere(n(c.service), n(c.versService))
        : t.piece_manquante(n(c.piece));
  const entete = [n(c.organisation), n(c.unite), n(c.service)];
  if (c.reference) entete.push(`${t.dossier} ${n(c.reference)}`);
  return `${entete.join("\n")}\n\n${phrase}`;
}
