import { execFileSync } from 'node:child_process';
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrivateKey } from '@signalapp/libsignal-client';
import { describe, expect, it } from 'vitest';

import {
  KERNEL_DEPOSIT_INFO,
  KERNEL_DEPOSIT_SETTING_AAD,
  kernelConvertedWrapAad,
  kernelDepositSealAad,
  kernelDepositSecretKeyAad,
  kernelDepositSettingText,
  type KernelDepositItemScope,
  type KernelDepositKeyScope,
  type KernelDepositSettingValue,
} from '../types/kernel-deposit';

type Sealed = { readonly sealed: string };
type Vectors = {
  readonly info: string;
  readonly settingAad: string;
  readonly keyId: readonly { readonly publicKeyHex: string; readonly publicKey: string; readonly keyId: string }[];
  readonly aad: {
    readonly sealedPrivateKey: readonly (KernelDepositKeyScope & { readonly text: string })[];
    readonly depositSeal: readonly (KernelDepositItemScope & { readonly text: string })[];
    readonly convertedWrap: readonly { readonly clientItemId: string; readonly text: string }[];
    readonly setting: readonly (KernelDepositSettingValue & { readonly text: string })[];
  };
  readonly malformed: { readonly vaultId: readonly string[]; readonly epoch: readonly number[]; readonly clientItemId: readonly string[]; readonly keyId: readonly string[] };
  readonly sealedPrivateKey: KernelDepositKeyScope & Sealed & { readonly categoryKeyHex: string; readonly privateKeyHex: string; readonly publicKey: string };
  readonly depositSeal: readonly (KernelDepositItemScope & Sealed & { readonly sealedBy: string; readonly privateKeyHex: string; readonly info: string; readonly aad: string; readonly dekHex: string })[];
  readonly convertedWrap: Sealed & { readonly clientItemId: string; readonly categoryKeyHex: string; readonly dekHex: string };
  readonly settingSeal: KernelDepositSettingValue & Sealed & { readonly masterKeyHex: string; readonly text: string };
  readonly refused: {
    readonly depositSeal: readonly (Sealed & { readonly why: string; readonly privateKeyHex: string; readonly info: string; readonly aad: string })[];
    readonly aesGcm: readonly (Sealed & { readonly why: string; readonly keyHex: string; readonly aad: string })[];
  };
  readonly cfrg: {
    readonly privateKeyHex: string; readonly infoHex: string; readonly encHex: string;
    readonly first: { readonly aadHex: string; readonly ctHex: string; readonly ptHex: string };
    readonly secondIsRefused: { readonly aadHex: string; readonly ctHex: string };
  };
};

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const vectors: Vectors = JSON.parse(readFileSync(path('../fixtures/kernel-deposit.vectors.json'), 'utf8'));

const unhex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const bytesOf = (sealed: string) => Uint8Array.from(Buffer.from(sealed, 'base64url'));
const utf8 = (text: string) => Uint8Array.from(Buffer.from(text));

const openHpke = (privateKeyHex: string, sealed: Uint8Array, info: Uint8Array, aad: Uint8Array) =>
  hex(PrivateKey.deserialize(unhex(privateKeyHex)).open(sealed, info, aad));

const openAes = (keyHex: string, sealed: string, aad: string) => {
  const bytes = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', unhex(keyHex), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
};

describe('les vecteurs du dépôt sans code', () => {
  it('sont ceux du générateur', () => {
    expect(() => execFileSync('node', [path('../scripts/generate-kernel-deposit-vectors.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });

  it('l’empreinte est le SHA-256 entier de la clé publique', () => {
    for (const { publicKeyHex, publicKey, keyId } of vectors.keyId) {
      expect(publicKeyHex.slice(0, 2)).toBe('05');
      expect(Buffer.from(publicKeyHex, 'hex').toString('base64url')).toBe(publicKey);
      expect(createHash('sha256').update(unhex(publicKeyHex)).digest('base64url')).toBe(keyId);
      expect([publicKey.length, keyId.length]).toEqual([44, 43]);
    }
  });

  it('les constructeurs rendent les chaînes exactes', () => {
    expect([KERNEL_DEPOSIT_INFO, KERNEL_DEPOSIT_SETTING_AAD]).toEqual([vectors.info, vectors.settingAad]);
    for (const entry of vectors.aad.sealedPrivateKey) expect(kernelDepositSecretKeyAad(entry)).toBe(entry.text);
    for (const entry of vectors.aad.depositSeal) expect(kernelDepositSealAad(entry)).toBe(entry.text);
    for (const entry of vectors.aad.convertedWrap) expect(kernelConvertedWrapAad(entry.clientItemId)).toBe(entry.text);
    for (const entry of vectors.aad.setting) expect(kernelDepositSettingText(entry)).toBe(entry.text);
  });

  it('un champ mal formé lève', () => {
    const scope = vectors.aad.depositSeal[0]!;
    const changes = (['vaultId', 'epoch', 'clientItemId', 'keyId'] as const).flatMap((field) => vectors.malformed[field].map((value) => ({ [field]: value })));
    expect(changes.length).toBeGreaterThanOrEqual(10);
    for (const change of changes) expect(() => kernelDepositSealAad({ ...scope, ...change }), JSON.stringify(change).slice(0, 60)).toThrow(TypeError);
  });

  it('la clé privée s’ouvre sous la clé du dossier et rend la clé publique servie', () => {
    const { sealed, categoryKeyHex, privateKeyHex, publicKey, ...scope } = vectors.sealedPrivateKey;
    const secret = openAes(categoryKeyHex, sealed, kernelDepositSecretKeyAad(scope));
    expect(hex(secret)).toBe(privateKeyHex);
    expect(Buffer.from(PrivateKey.deserialize(Uint8Array.from(secret)).getPublicKey().serialize()).toString('base64url')).toBe(publicKey);
    expect(sealed).toHaveLength(80);
  });

  it('chaque sceau s’ouvre, quelle que soit la plateforme qui l’a posé', () => {
    expect(vectors.depositSeal.map(({ sealedBy }) => sealedBy)).toEqual(expect.arrayContaining(['node', 'hpke-js', 'ios', 'android']));
    for (const { sealedBy, privateKeyHex, sealed, dekHex, info, aad, ...scope } of vectors.depositSeal) {
      expect([kernelDepositSealAad(scope), KERNEL_DEPOSIT_INFO]).toEqual([aad, info]);
      expect(openHpke(privateKeyHex, bytesOf(sealed), utf8(info), utf8(aad)), sealedBy).toBe(dekHex);
      expect([sealed.length, bytesOf(sealed)[0]]).toEqual([108, 1]);
    }
  });

  it('un dépôt converti et le réglage s’ouvrent sous leurs clés', () => {
    const { convertedWrap, settingSeal } = vectors;
    expect(hex(openAes(convertedWrap.categoryKeyHex, convertedWrap.sealed, kernelConvertedWrapAad(convertedWrap.clientItemId)))).toBe(convertedWrap.dekHex);
    expect(openAes(settingSeal.masterKeyHex, settingSeal.sealed, KERNEL_DEPOSIT_SETTING_AAD).toString()).toBe(kernelDepositSettingText(settingSeal));
    expect(convertedWrap.sealed).toHaveLength(80);
    expect(settingSeal.sealed.length).toBeLessThanOrEqual(256);
  });

  it.each(vectors.refused.depositSeal)('HPKE refuse : $why', ({ privateKeyHex, sealed, info, aad }) => {
    expect(() => openHpke(privateKeyHex, bytesOf(sealed), utf8(info), utf8(aad))).toThrow();
  });

  it.each(vectors.refused.aesGcm)('AES-GCM refuse : $why', ({ keyHex, sealed, aad }) => {
    expect(() => openAes(keyHex, sealed, aad)).toThrow();
  });

  it('le vecteur officiel du CFRG s’ouvre ; sa deuxième encryption se refuse, l’API est à un coup', () => {
    const { privateKeyHex, infoHex, encHex, first, secondIsRefused } = vectors.cfrg;
    const compose = (ctHex: string) => unhex(`01${encHex}${ctHex}`);
    expect(openHpke(privateKeyHex, compose(first.ctHex), unhex(infoHex), unhex(first.aadHex))).toBe(first.ptHex);
    expect(() => openHpke(privateKeyHex, compose(secondIsRefused.ctHex), unhex(infoHex), unhex(secondIsRefused.aadHex))).toThrow();
  });
});
