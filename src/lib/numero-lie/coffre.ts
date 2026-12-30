import { webcrypto } from "node:crypto";
import {
  KeyHelper,
  setWebCrypto,
  type KeyPairType,
  type StorageType,
} from "@privacyresearch/libsignal-protocol-typescript";
import { type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { desceller, sceller } from "@/lib/developer/scelle.mjs";

setWebCrypto(webcrypto as unknown as Crypto);

/**
 * LE COFFRE DE L'APPAREIL SERVEUR (30/12/2026).
 *
 * Mêmes clés qu'un téléphone ou un navigateur : une identité, des pré-clés, et
 * une session par appareil correspondant. Tout est scellé en base.
 *
 * 🔴 UN SEUL TRAVAIL À LA FOIS PAR COMPTE. L'API tourne en plusieurs processus.
 * Deux envois qui liraient la même session en même temps se serviraient de la
 * même clé de message, et le correspondant en perdrait un (essai du
 * 28/12/2026). `avecAppareil` verrouille donc la ligne du compte (`FOR UPDATE`)
 * jusqu'à ce que l'état avancé soit réécrit.
 */
export const enB64 = (o: ArrayBuffer | Uint8Array) => Buffer.from(o as ArrayBuffer).toString("base64");
export function deB64(b: string): ArrayBuffer {
  const o = Buffer.from(b, "base64");
  return o.buffer.slice(o.byteOffset, o.byteOffset + o.byteLength) as ArrayBuffer;
}

interface PaireB64 {
  pub: string;
  priv: string;
}
const versB64 = (k: KeyPairType): PaireB64 => ({ pub: enB64(k.pubKey), priv: enB64(k.privKey) });
const depuisB64 = (k: PaireB64): KeyPairType => ({ pubKey: deB64(k.pub), privKey: deB64(k.priv) });

export interface Noyau {
  identite: PaireB64;
  registrationId: number;
  pre: Record<string, PaireB64>;
  signees: Record<string, PaireB64>;
  /** Les pré-clés signées, de la plus ancienne à la plus récente. */
  generations: { id: number; le: number }[];
  /** Le prochain identifiant de pré-clé libre : jamais réutilisé. */
  suivant: number;
}

interface EtatSession {
  session?: string;
  /** L'identité connue de cet appareil correspondant. */
  cle?: string;
}

export const contexteNoyau = (userId: string) => `appareil:${userId}`;
const contexteSession = (userId: string, adresse: string) => `session:${userId}:${adresse}`;

export class CoffreServeur implements StorageType {
  private readonly sessions = new Map<string, EtatSession>();
  private readonly touchees = new Set<string>();
  private noyauTouche = false;

  constructor(
    private readonly tx: Prisma.TransactionClient,
    private readonly userId: string,
    readonly noyau: Noyau,
  ) {}

  private async session(adresse: string): Promise<EtatSession> {
    const connue = this.sessions.get(adresse);
    if (connue) return connue;
    const l = await this.tx.appareilServeurSession.findUnique({
      where: { userId_adresse: { userId: this.userId, adresse } },
      select: { etat: true },
    });
    const e: EtatSession = l ? JSON.parse(desceller(l.etat, contexteSession(this.userId, adresse))) : {};
    this.sessions.set(adresse, e);
    return e;
  }

  async getIdentityKeyPair() {
    return depuisB64(this.noyau.identite);
  }
  async getLocalRegistrationId() {
    return this.noyau.registrationId;
  }
  /** Une identité neuve est acceptée, comme sur les téléphones : la session se refait. */
  async isTrustedIdentity() {
    return true;
  }
  async saveIdentity(adresse: string, cle: ArrayBuffer) {
    const e = await this.session(adresse);
    const neuve = enB64(cle);
    const change = e.cle !== undefined && e.cle !== neuve;
    if (e.cle !== neuve) {
      e.cle = neuve;
      this.touchees.add(adresse);
    }
    return change;
  }
  async cleConnue(adresse: string) {
    return (await this.session(adresse)).cle;
  }
  async loadSession(adresse: string) {
    return (await this.session(adresse)).session;
  }
  async storeSession(adresse: string, record: string) {
    (await this.session(adresse)).session = record;
    this.touchees.add(adresse);
  }
  async loadPreKey(id: number | string) {
    const k = this.noyau.pre[String(id)];
    return k ? depuisB64(k) : undefined;
  }
  async storePreKey(id: number | string, k: KeyPairType) {
    this.noyau.pre[String(id)] = versB64(k);
    this.noyauTouche = true;
  }
  async removePreKey(id: number | string) {
    delete this.noyau.pre[String(id)];
    this.noyauTouche = true;
  }
  async loadSignedPreKey(id: number | string) {
    const k = this.noyau.signees[String(id)];
    return k ? depuisB64(k) : undefined;
  }
  async storeSignedPreKey(id: number | string, k: KeyPairType) {
    this.noyau.signees[String(id)] = versB64(k);
    this.noyauTouche = true;
  }
  async removeSignedPreKey(id: number | string) {
    delete this.noyau.signees[String(id)];
    this.noyauTouche = true;
  }

  /** Réécrit ce qui a bougé, dans la même transaction que la lecture. */
  async ecrire(): Promise<void> {
    if (this.noyauTouche) {
      await this.tx.appareilServeur.update({
        where: { userId: this.userId },
        data: { noyau: new Uint8Array(sceller(JSON.stringify(this.noyau), contexteNoyau(this.userId))) },
      });
    }
    for (const adresse of this.touchees) {
      const etat = new Uint8Array(
        sceller(JSON.stringify(this.sessions.get(adresse)), contexteSession(this.userId, adresse)),
      );
      await this.tx.appareilServeurSession.upsert({
        where: { userId_adresse: { userId: this.userId, adresse } },
        create: { userId: this.userId, adresse, etat },
        update: { etat },
      });
    }
  }
}

/** Travaille avec l'appareil serveur d'un compte, seul. `null` : il n'en a pas. */
export async function avecAppareil<T>(
  userId: string,
  travail: (coffre: CoffreServeur, tx: Prisma.TransactionClient, deviceId: number) => Promise<T>,
): Promise<T | null> {
  return prisma.$transaction(
    async (tx) => {
      const [l] = await tx.$queryRaw<{ deviceId: number; noyau: Uint8Array }[]>`
        SELECT "device_id" AS "deviceId", "noyau" FROM "appareil_serveur" WHERE "user_id" = ${userId}::uuid FOR UPDATE`;
      if (!l) return null;
      const coffre = new CoffreServeur(tx, userId, JSON.parse(desceller(l.noyau, contexteNoyau(userId))) as Noyau);
      const r = await travail(coffre, tx, l.deviceId);
      await coffre.ecrire();
      return r;
    },
    { maxWait: 15_000, timeout: 30_000 },
  );
}

export const LOT_PREKEYS = 50;
const SIGNEES_GARDEES = 3;

/** Tire une pré-clé signée et un lot de pré-clés, et rend ce qui se publie. */
export async function nouvellesPrekeys(coffre: CoffreServeur, avecLot: boolean) {
  const n = coffre.noyau;
  const identite = await coffre.getIdentityKeyPair();
  const idSignee = n.suivant++;
  const signee = await KeyHelper.generateSignedPreKey(identite, idSignee);
  await coffre.storeSignedPreKey(idSignee, signee.keyPair);
  n.generations.push({ id: idSignee, le: Date.now() });
  while (n.generations.length > SIGNEES_GARDEES) await coffre.removeSignedPreKey(n.generations.shift()!.id);

  const lot: { prekeyId: number; clePublique: string }[] = [];
  for (let i = 0; avecLot && i < LOT_PREKEYS; i++) {
    const id = n.suivant++;
    const k = await KeyHelper.generatePreKey(id);
    await coffre.storePreKey(id, k.keyPair);
    lot.push({ prekeyId: id, clePublique: enB64(k.keyPair.pubKey) });
  }
  return {
    signee: { prekeyId: idSignee, clePublique: enB64(signee.keyPair.pubKey), signature: enB64(signee.signature) },
    lot,
  };
}

/** Un noyau tout neuf : l'identité d'un nouvel appareil. */
export async function nouveauNoyau(): Promise<Noyau> {
  const identite = await KeyHelper.generateIdentityKeyPair();
  return {
    identite: versB64(identite),
    registrationId: KeyHelper.generateRegistrationId(),
    pre: {},
    signees: {},
    generations: [],
    suivant: 1,
  };
}
