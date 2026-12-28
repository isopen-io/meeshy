import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { depositBox } from '@/test-support/kernel-deposit-bench';

import vectors from '../../../../../packages/shared/fixtures/kernel-deposit.vectors.json';

import { bytesOf, concatBytes, decodeBase64Url, encodeBase64Url, utf8, type Bytes } from './bytes';
import { randomKey } from './kernel-crypto';
import {
  depositKeyIdOf,
  depositVaultOf,
  generateDepositPair,
  openConvertedKey,
  openDepositSetting,
  openSealedDek,
  proveDepositPair,
  sealConvertedKey,
  sealDek,
  sealDepositSetting,
  type KernelProvenDepositKey,
} from './kernel-deposit-crypto';
import type { KernelCategory } from './kernel-wire';

const fromHex = (hex: string): Bytes => bytesOf(hex.match(/../g)?.map((byte) => Number.parseInt(byte, 16)) ?? []);
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const decoded = (text: string): Bytes => decodeBase64Url(text) ?? bytesOf([]);
const failed = (work: Promise<unknown>): Promise<boolean> => work.then(() => false, () => true);

/** Une clé prouvée posée à la main : les vecteurs scellent pour elle sans passer par une ouverture. */
const provenOf = async (privateKeyHex: string, scope: { readonly vaultId: string; readonly epoch: number; readonly folder: string }): Promise<KernelProvenDepositKey> => {
  const box = await depositBox();
  const publicKey = box.publicKeyOf(fromHex(privateKeyHex));
  return { vault: { vaultId: scope.vaultId, epoch: scope.epoch }, folder: scope.folder as KernelCategory, keyId: await depositKeyIdOf(publicKey), publicKey: encodeBase64Url(publicKey), privateKey: fromHex(privateKeyHex) };
};

describe('l’ajout sans code — les octets des autres clients', () => {
  test('l’empreinte d’une clé publique est celle des autres clients', async () => {
    for (const v of vectors.keyId) expect(await depositKeyIdOf(decoded(v.publicKey))).toBe(v.keyId);
  });

  test('une DEK scellée ailleurs s’ouvre ici, quel que soit qui l’a scellée', async () => {
    const box = await depositBox();
    expect(vectors.depositSeal.length).toBeGreaterThan(1);
    for (const v of vectors.depositSeal) {
      const key = await provenOf(v.privateKeyHex, v);
      expect(key.publicKey).toBe(v.publicKey);
      expect(toHex(await openSealedDek(box, key, { sealed: v.sealed, keyId: v.keyId, clientItemId: v.clientItemId }))).toBe(v.dekHex);
    }
  });

  test('chaque sceau altéré ou sous une autre AAD est refusé', async () => {
    const box = await depositBox();
    for (const v of vectors.refused.depositSeal) expect({ why: v.why, refused: await failed((async () => box.open(fromHex(v.privateKeyHex), utf8(v.info), utf8(v.aad), decoded(v.sealed)))()) }).toEqual({ why: v.why, refused: true });
  });

  test('le vecteur officiel du CFRG (RFC 9180, A.1) s’ouvre, et sa seconde charge est refusée au premier rang', async () => {
    const box = await depositBox();
    const { privateKeyHex, infoHex, encHex, first, secondIsRefused } = vectors.cfrg;
    const sealed = (ctHex: string): Bytes => concatBytes(bytesOf([1]), fromHex(encHex), fromHex(ctHex));
    expect(toHex(box.open(fromHex(privateKeyHex), fromHex(infoHex), fromHex(first.aadHex), sealed(first.ctHex)))).toBe(first.ptHex);
    expect(() => box.open(fromHex(privateKeyHex), fromHex(infoHex), fromHex(secondIsRefused.aadHex), sealed(secondIsRefused.ctHex))).toThrow();
  });

  test('l’enveloppe convertie s’ouvre, et son AAD la distingue d’un ajout fait avec le code', async () => {
    const v = vectors.convertedWrap;
    expect(toHex(await openConvertedKey(v.sealed, fromHex(v.categoryKeyHex), v.clientItemId))).toBe(v.dekHex);
    expect(await failed(openConvertedKey(v.sealed, fromHex(v.categoryKeyHex), `${v.clientItemId}x`))).toBe(true);
  });

  test('la clé privée scellée ailleurs se prouve ici', async () => {
    const box = await depositBox();
    const v = vectors.sealedPrivateKey;
    const pair = { folder: v.folder as KernelCategory, keyId: v.keyId, publicKey: v.publicKey, sealedPrivateKey: v.sealed };
    const proven = await proveDepositPair(box, pair, { vaultId: v.vaultId, epoch: v.epoch }, fromHex(v.categoryKeyHex));
    expect(toHex(proven.privateKey)).toBe(v.privateKeyHex);
  });

  test('le réglage scellé sous la clé maîtresse se lit, et rien d’autre n’en tient lieu', async () => {
    const v = vectors.settingSeal;
    const key = fromHex(v.masterKeyHex);
    const setting = await openDepositSetting(v.sealed, key);
    expect(await openDepositSetting(await sealDepositSetting(setting, key), key)).toEqual(setting);
    expect(`deposit-setting:v1|${setting.vaultId}|${setting.epoch}|${setting.version}|${setting.mode}`).toBe(v.text);
    expect(await failed(openDepositSetting(v.sealed, randomKey()))).toBe(true);
  });
});

describe('la preuve d’une clé de dépôt', () => {
  const vault = { vaultId: 'a'.repeat(24), epoch: 1 };

  test('une paire neuve se prouve ; une clé publique substituée, un autre coffre, une autre époque ou un autre dossier non', async () => {
    const box = await depositBox();
    const folderKey = randomKey();
    const { pair } = await generateDepositPair(box, 'IMAGE', vault, folderKey);
    const other = await generateDepositPair(box, 'IMAGE', vault, folderKey);
    const proves = (changed: object, inVault = vault, key = folderKey) => failed(proveDepositPair(box, { ...pair, ...changed }, inVault, key)).then((refused) => !refused);
    expect(await proves({})).toBe(true);
    expect(await proves({ publicKey: other.pair.publicKey })).toBe(false);
    expect(await proves({ publicKey: other.pair.publicKey, keyId: other.pair.keyId })).toBe(false);
    expect(await proves({ sealedPrivateKey: other.pair.sealedPrivateKey })).toBe(false);
    expect(await proves({ folder: 'VIDEO' })).toBe(false);
    expect(await proves({}, { ...vault, epoch: 2 })).toBe(false);
    expect(await proves({}, { ...vault, vaultId: 'b'.repeat(24) })).toBe(false);
    expect(await proves({}, vault, randomKey())).toBe(false);
  });

  test('ce qui se scelle ici se rouvre avec la clé prouvée, et sous elle seule', async () => {
    const box = await depositBox();
    const folderKey = randomKey();
    const { pair, key } = await generateDepositPair(box, 'DOCUMENT', vault, folderKey);
    const dek = randomKey();
    const seal = await sealDek(box, dek, { vault, folder: 'DOCUMENT', publicKey: pair.publicKey, clientItemId: 'ITEM-1' });
    expect(seal).toMatchObject({ ...vault, folder: 'DOCUMENT', keyId: pair.keyId });
    expect(decoded(seal.value)).toHaveLength(81);
    expect(toHex(await openSealedDek(box, key, { sealed: seal.value, keyId: seal.keyId, clientItemId: 'ITEM-1' }))).toBe(toHex(dek));
    expect(await failed(openSealedDek(box, key, { sealed: seal.value, keyId: seal.keyId, clientItemId: 'ITEM-2' }))).toBe(true);
    const other = await generateDepositPair(box, 'DOCUMENT', vault, folderKey);
    expect(await failed(openSealedDek(box, other.key, { sealed: seal.value, keyId: seal.keyId, clientItemId: 'ITEM-1' }))).toBe(true);
    const wrapped = await sealConvertedKey(dek, folderKey, 'ITEM-1');
    expect(toHex(await openConvertedKey(wrapped, folderKey, 'ITEM-1'))).toBe(toHex(dek));
  });

  test('une clé publique qui n’est pas un point X25519 sérialisé ne scelle rien', async () => {
    const box = await depositBox();
    for (const publicKey of ['', encodeBase64Url(bytesOf(Array.from({ length: 33 }, () => 0))), encodeBase64Url(bytesOf([5, ...Array.from({ length: 32 }, () => 0)])), 'pas du base64 !']) {
      expect(await failed(sealDek(box, randomKey(), { vault, folder: 'IMAGE', publicKey, clientItemId: 'ITEM-1' }))).toBe(true);
    }
  });

  test('un coffre mal nommé, ou qui se contredit sur son époque, n’en est pas un', () => {
    const deposit = { vaultId: vault.vaultId, epoch: 1, requiresCode: false, settingSeal: null, settingVersion: 1, keys: [] };
    expect(depositVaultOf({ epoch: 1, deposit })).toEqual(vault);
    expect(depositVaultOf({ epoch: 2, deposit })).toBeNull();
    expect(depositVaultOf({ epoch: 1, deposit: { ...deposit, vaultId: 'VAULT' } })).toBeNull();
    expect(depositVaultOf({ epoch: 1, deposit: null })).toBeNull();
  });
});

describe('le module livré est celui que la construction a consigné', () => {
  const directory = fileURLToPath(new URL('./libsignal-hpke', import.meta.url));
  const sha = (file: string): string => createHash('sha256').update(readFileSync(join(directory, file))).digest('hex');
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')) as { readonly wasmSha256: string; readonly glueSha256: string };

  test('le binaire et la colle, qui fournit l’aléa, portent les condensats du manifeste', () => {
    expect({ wasm: sha('libsignal_hpke_bg.wasm'), glue: sha('libsignal_hpke.js') }).toEqual({ wasm: manifest.wasmSha256, glue: manifest.glueSha256 });
  });
});
