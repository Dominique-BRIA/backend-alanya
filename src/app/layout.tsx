import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Titre et description par défaut des pages publiques (accueil, liens /u/,
// /i/, /g/) : le gabarit d'origine disait « Create Next App » (04/12/2026).
export const metadata: Metadata = {
  title: "Alanya Work",
  description: "Messagerie, appels audio et vidéo, groupes et réunions.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
