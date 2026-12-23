import type { Metadata } from "next";
import Image from "next/image";
import { env } from "@/lib/env";
import styles from "./accueil.module.css";

/**
 * LA PAGE D'ACCUEIL D'alanyavox.com (04/12/2026).
 *
 * Jusqu'ici, la racine montrait la page de démarrage laissée par le gabarit du
 * cadriciel : en anglais, et qui nommait nos outils. Elle présente maintenant
 * Alanya Work et mène au client web (`/webapp/`).
 *
 * ⚠️ SEULE LA RACINE `/` EST CONCERNÉE. L'application mobile et le client web
 * appellent ce même domaine, mais seulement sous `/api/…` et `/ws` ; les liens
 * Android (App Links) ne couvrent que `/u/`, `/i/` et `/g/`. Rien d'eux ne passe
 * par cette page.
 *
 * Pas de bouton « Ouvrir dans l'application » : aucun lien Android ne couvre la
 * racine, l'application ne s'ouvrirait pas. Pas de lien de téléchargement non
 * plus (décision du user, voir `_liens/PageLien.tsx`).
 *
 * Aucun nom de technologie ni de fournisseur dans le texte visible : règle du
 * user (18/11/2026).
 */

// Le site (web.alanya.cloud) ; l'image de l'aperçu vient du serveur
// (23/12/2026 : alanyavox.com peut être abandonné, et cette page n'est plus
// servie que par api.alanya.cloud, où les chemins /webapp/ n'existent pas).
const ORIGINE = env.webBaseUrl;
const TITRE = "Alanya Work — messagerie, appels et réunions";
const DESCRIPTION =
  "Discutez, appelez et réunissez-vous, sur votre téléphone comme sur votre ordinateur.";

export const metadata: Metadata = {
  title: TITRE,
  description: DESCRIPTION,
  openGraph: {
    title: TITRE,
    description: DESCRIPTION,
    images: [`${env.publicBaseUrl}/logo-alanya.png`],
    siteName: "Alanya Work",
  },
};

/** Les icônes sont dessinées ici : jamais d'émoji comme pictogramme. */
function Icone({ d }: { d: string }) {
  return (
    <svg
      className={styles.icone}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const ATOUTS = [
  {
    titre: "Messages",
    texte: "Textes, photos, vidéos, messages vocaux et documents.",
    icone: "M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5.1A8 8 0 1 1 21 12Z",
  },
  {
    titre: "Appels audio et vidéo",
    texte: "À deux ou à plusieurs, même avec une connexion modeste.",
    icone:
      "M15.5 10.5 20 8v8l-4.5-2.5M4 7h9.5a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z",
  },
  {
    titre: "Groupes et réunions",
    texte: "Rassemblez une équipe, une classe ou une famille au même endroit.",
    icone:
      "M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 19v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3 3 0 0 1 0 5.8",
  },
  {
    titre: "Statuts",
    texte: "Partagez une photo, une vidéo ou un texte pendant 24 heures.",
    icone: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2",
  },
];

export default function Accueil() {
  return (
    <div className={styles.page}>
      <main className={styles.principal}>
        <section className={styles.entete}>
          <Image src="/logo-alanya.png" alt="" width={96} height={96} priority />
          <p className={styles.marque}>Alanya Work</p>
          <h1 className={styles.titre}>
            Discutez, appelez et travaillez ensemble.
          </h1>
          <p className={styles.sousTitre}>
            Messagerie, appels audio et vidéo, groupes et réunions, sur votre
            téléphone comme sur votre ordinateur.
          </p>
          <a className={styles.bouton} href={`${ORIGINE}/`}>
            Ouvrir Alanya Work sur le web
          </a>
          <p className={styles.note}>
            Vous avez déjà un compte sur votre téléphone ? Connectez-vous avec
            les mêmes identifiants.
          </p>
        </section>

        <ul className={styles.atouts}>
          {ATOUTS.map((a) => (
            <li key={a.titre} className={styles.atout}>
              <span className={styles.pastille}>
                <Icone d={a.icone} />
              </span>
              <div>
                <h2 className={styles.atoutTitre}>{a.titre}</h2>
                <p className={styles.atoutTexte}>{a.texte}</p>
              </div>
            </li>
          ))}
        </ul>
      </main>

      <footer className={styles.pied}>
        <nav className={styles.liens} aria-label="Informations légales">
          <a href={`${ORIGINE}/confidentialite`}>Politique de confidentialité</a>
          <a href={`${ORIGINE}/conditions`}>Conditions d&apos;utilisation</a>
          <a href={`${ORIGINE}/suppression-compte`}>Supprimer mon compte</a>
        </nav>
        <p>© Alanya Work</p>
      </footer>
    </div>
  );
}
