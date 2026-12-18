/**
 * LE NUMÉRO DE SÉCURITÉ D'UN APPAREIL DE CONTACT, v1 (#12520), banc du WEB
 * (#24452) : le vecteur partagé `packages/shared/fixtures/e2ee-safety-number/`,
 * que le SDK iOS rejoue déjà, se rejoue ici avec le pont WASM de libsignal, le
 * même que charge le navigateur. Référence : X3DH § 4.1, PQXDH § 4.2
 * (« Authentication ») ; `NumericFingerprintGenerator` de libsignal, sans rien
 * recomposer. Modèle de menace : serveur compromis ACTIF qui présente sa propre
 * clé d'identité sous l'adresse d'un appareil du contact.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBSIGNAL_WASM_FILE } from '@/lib/licences/libsignal-engine';

import { LibsignalBridgeError, openLibsignalBridge, type LibsignalBridge } from './libsignal-bridge';
import {
  SAFETY_NUMBER_FINGERPRINT_VERSION,
  SAFETY_NUMBER_ITERATIONS,
  SAFETY_NUMBER_VERDICTS,
  readSafetyNumberPayload,
  safetyNumberGroups,
  safetyNumberIdentifier,
  safetyNumberOf,
  safetyNumberVerdict,
  strongestSafetyNumberVerdict,
  type SafetyNumberDevice,
  type SafetyNumberVerdict,
} from './safety-number';

const HERE = dirname(fileURLToPath(import.meta.url));
const VECTORS_FILE = join(HERE, '..', '..', '..', '..', '..', 'packages', 'shared', 'fixtures', 'e2ee-safety-number', 'safety-number-v1.vectors.json');

type VectorDevice = { readonly userId: string; readonly deviceId: number; readonly identityKey: string };
type VectorSide = { readonly identifier: string; readonly scannableBase64: string; readonly qrPayload: string };
type VectorPair = { readonly name: string; readonly local: string; readonly remote: string; readonly displayable: string; readonly localSide: VectorSide; readonly remoteSide: VectorSide };
type Vectors = {
  readonly parameters: { readonly fingerprintVersion: number; readonly iterations: number };
  readonly officialLibsignalVector: {
    readonly localIdentifier: string;
    readonly localKeyHex: string;
    readonly remoteIdentifier: string;
    readonly remoteKeyHex: string;
    readonly displayable: string;
    readonly scannableHex: string;
  };
  readonly devices: Readonly<Record<string, VectorDevice>>;
  readonly pairs: readonly VectorPair[];
  readonly properties: { readonly sameNumber: readonly (readonly string[])[]; readonly distinctNumbers: readonly string[] };
  readonly verdicts: readonly string[];
  readonly scans: readonly { readonly name: string; readonly scanner: string; readonly contactDevice: string; readonly scanned: string; readonly expected: SafetyNumberVerdict }[];
};

const vectors = JSON.parse(readFileSync(VECTORS_FILE, 'utf8')) as Vectors;
const bridge: LibsignalBridge = await openLibsignalBridge(readFileSync(join(HERE, '..', '..', '..', LIBSIGNAL_WASM_FILE)));

const base64 = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'base64'));
const hex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'hex'));
const toBase64 = (value: Uint8Array): string => Buffer.from(value).toString('base64');
const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

const deviceOf = (name: string): SafetyNumberDevice => {
  const device = vectors.devices[name];
  if (device === undefined) throw new Error(`appareil de test inconnu : ${name}`);
  return { userId: device.userId, deviceId: device.deviceId, identityKey: base64(device.identityKey) };
};
const pairOf = (name: string): VectorPair => {
  const pair = vectors.pairs.find((candidate) => candidate.name === name);
  if (pair === undefined) throw new Error(`paire inconnue : ${name}`);
  return pair;
};
const numberOf = (local: string, remote: string) => safetyNumberOf(bridge, { local: deviceOf(local), remote: deviceOf(remote) });

describe('le vecteur officiel de libsignal, AVANT le reste', () => {
  test('PublicAPITests.testFingerprint, version 2 : les 60 chiffres et l’encodage scannable', async () => {
    const official = vectors.officialLibsignalVector;
    const fingerprint = await bridge.numericFingerprint({
      version: 2,
      iterations: 5200,
      local: { identifier: utf8(official.localIdentifier), identityKey: hex(official.localKeyHex) },
      remote: { identifier: utf8(official.remoteIdentifier), identityKey: hex(official.remoteKeyHex) },
    });
    expect(fingerprint.displayable).toBe(official.displayable);
    expect(Buffer.from(fingerprint.scannable).toString('hex')).toBe(official.scannableHex);
  });
});

describe('les paramètres du numéro de sécurité v1', () => {
  test('la version d’empreinte et les itérations sont celles du fichier (celles de Signal)', () => {
    expect(SAFETY_NUMBER_FINGERPRINT_VERSION).toBe(vectors.parameters.fingerprintVersion);
    expect(SAFETY_NUMBER_ITERATIONS).toBe(vectors.parameters.iterations);
    expect([SAFETY_NUMBER_FINGERPRINT_VERSION, SAFETY_NUMBER_ITERATIONS]).toEqual([2, 5200]);
  });

  test('l’identifiant stable : préfixe de domaine, compte en minuscules, appareil en décimal, UTF-8', () => {
    vectors.pairs.forEach((pair) => {
      expect(new TextDecoder().decode(safetyNumberIdentifier(deviceOf(pair.local)))).toBe(pair.localSide.identifier);
      expect(new TextDecoder().decode(safetyNumberIdentifier(deviceOf(pair.remote)))).toBe(pair.remoteSide.identifier);
    });
  });

  test('l’ordre des verdicts est celui du fichier', () => {
    expect([...SAFETY_NUMBER_VERDICTS]).toEqual([...vectors.verdicts]);
  });
});

describe('chaque paire, DANS LES DEUX SENS', () => {
  test('le fichier porte six paires', () => {
    expect(vectors.pairs).toHaveLength(6);
  });

  vectors.pairs.forEach((pair) => {
    test(`${pair.name} : mêmes 60 chiffres des deux côtés, les QR du fichier`, async () => {
      const mine = await numberOf(pair.local, pair.remote);
      const theirs = await numberOf(pair.remote, pair.local);
      expect(mine.displayable).toBe(pair.displayable);
      expect(theirs.displayable).toBe(pair.displayable);
      expect(mine.displayable).toMatch(/^[0-9]{60}$/);
      expect(toBase64(mine.scannable)).toBe(pair.localSide.scannableBase64);
      expect(toBase64(theirs.scannable)).toBe(pair.remoteSide.scannableBase64);
      expect(mine.qrPayload).toBe(pair.localSide.qrPayload);
      expect(theirs.qrPayload).toBe(pair.remoteSide.qrPayload);
      expect(await safetyNumberVerdict(bridge, { scanned: theirs.qrPayload, mine: mine.scannable })).toBe('match');
      expect(await safetyNumberVerdict(bridge, { scanned: mine.qrPayload, mine: theirs.scannable })).toBe('match');
    });
  });
});

describe('les propriétés', () => {
  test('sameNumber : la casse du compte ne change aucun octet', async () => {
    expect(vectors.properties.sameNumber.length).toBeGreaterThan(0);
    for (const group of vectors.properties.sameNumber) {
      const numbers = await Promise.all(group.map((name) => numberOf(pairOf(name).local, pairOf(name).remote)));
      expect(new Set(numbers.map((number) => toBase64(number.scannable))).size).toBe(1);
      expect(new Set(numbers.map((number) => number.displayable)).size).toBe(1);
    }
  });

  test('distinctNumbers : autre appareil, clé remplacée, autre contact donnent des numéros deux à deux différents', async () => {
    const names = vectors.properties.distinctNumbers;
    const numbers = await Promise.all(names.map((name) => numberOf(pairOf(name).local, pairOf(name).remote)));
    expect(names.length).toBeGreaterThanOrEqual(5);
    expect(new Set(numbers.map((number) => number.displayable)).size).toBe(names.length);
    expect(new Set(numbers.map((number) => toBase64(number.scannable))).size).toBe(names.length);
  });
});

describe('les 17 codes lus', () => {
  test('le fichier porte dix-sept scans, et les quatre verdicts', () => {
    expect(vectors.scans).toHaveLength(17);
    expect(new Set(vectors.scans.map((scan) => scan.expected))).toEqual(new Set(SAFETY_NUMBER_VERDICTS));
  });

  vectors.scans.forEach((scan) => {
    test(`${scan.name} ⇒ ${scan.expected}`, async () => {
      const mine = await numberOf(scan.scanner, scan.contactDevice);
      expect(await safetyNumberVerdict(bridge, { scanned: scan.scanned, mine: mine.scannable })).toBe(scan.expected);
    });
  });
});

describe('le rouge du banc : un octet de clé altéré', () => {
  test('une clé de contact altérée d’un bit change les 60 chiffres, et son QR ne correspond plus', async () => {
    const pair = pairOf('alice.1-bob.1');
    const bob = deviceOf(pair.remote);
    const forged = { ...bob, identityKey: bob.identityKey.map((byte, index) => (index === 17 ? byte ^ 0x01 : byte)) };
    const mine = await safetyNumberOf(bridge, { local: deviceOf(pair.local), remote: forged });
    expect(mine.displayable).not.toBe(pair.displayable);
    expect(await safetyNumberVerdict(bridge, { scanned: pair.remoteSide.qrPayload, mine: mine.scannable })).toBe('mismatch');
  });

  test('une clé qui ne se décode pas est une erreur typée, jamais un numéro', async () => {
    const pair = pairOf('alice.1-bob.1');
    const broken = { ...deviceOf(pair.remote), identityKey: new Uint8Array([0x05, 0x01]) };
    const outcome = await safetyNumberOf(bridge, { local: deviceOf(pair.local), remote: broken }).then(
      () => 'numéro',
      (error: unknown) => (error instanceof LibsignalBridgeError ? error.code : 'autre erreur'),
    );
    expect(outcome).toBe('INVALID_KEY');
  });
});

describe('le texte du QR, lu à l’octet près', () => {
  test('famille, puis version, puis corps base64url sans remplissage', () => {
    const payload = pairOf('alice.1-bob.1').remoteSide.qrPayload;
    expect(readSafetyNumberPayload(payload).kind).toBe('scannable');
    expect(readSafetyNumberPayload('meeshy-safety-number:v2:AAAA').kind).toBe('unsupported-version');
    expect(readSafetyNumberPayload('meeshy-safety-number:').kind).toBe('unsupported-version');
    expect(readSafetyNumberPayload('meeshy-safety-number:v1:').kind).toBe('unreadable');
    expect(readSafetyNumberPayload(`${payload}=`).kind).toBe('unreadable');
    expect(readSafetyNumberPayload(` ${payload}`).kind).toBe('unreadable');
    expect(readSafetyNumberPayload(`${payload}\n`).kind).toBe('unreadable');
    expect(readSafetyNumberPayload('Meeshy-Safety-Number:v1:AAAA').kind).toBe('unreadable');
  });
});

describe('ce que l’écran montre', () => {
  test('12 groupes de 5 chiffres', () => {
    const groups = safetyNumberGroups(pairOf('alice.1-bob.1').displayable);
    expect(groups).toHaveLength(12);
    expect(groups.every((group) => /^[0-9]{5}$/.test(group))).toBe(true);
    expect(groups.join('')).toBe(pairOf('alice.1-bob.1').displayable);
  });

  test('devant plusieurs appareils du contact, un seul match suffit ; sans appareil, rien n’est identique', () => {
    expect(strongestSafetyNumberVerdict(['unreadable', 'mismatch', 'match'])).toBe('match');
    expect(strongestSafetyNumberVerdict(['unreadable', 'unsupported-version', 'mismatch'])).toBe('mismatch');
    expect(strongestSafetyNumberVerdict(['unreadable', 'unsupported-version'])).toBe('unsupported-version');
    expect(strongestSafetyNumberVerdict(['unreadable'])).toBe('unreadable');
    expect(strongestSafetyNumberVerdict([])).toBe('mismatch');
  });
});
