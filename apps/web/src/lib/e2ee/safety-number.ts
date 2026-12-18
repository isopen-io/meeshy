import type { LibsignalBridge } from './libsignal-bridge';

/**
 * **LE NUMÉRO DE SÉCURITÉ D'UN APPAREIL DE CONTACT, v1** (#12520, banc web
 * #24452) — ce que deux personnes comparent pour savoir qu'aucun serveur ne
 * s'est glissé entre elles : X3DH § 4.1 et PQXDH § 4.2 (« Authentication »).
 * Modèle de menace : serveur compromis ACTIF qui présente sa propre clé
 * d'identité sous l'adresse d'un appareil du contact.
 *
 * Le calcul et la comparaison sont ceux de libsignal
 * (`NumericFingerprintGenerator`, `ScannableFingerprint.compare`), atteints par
 * le pont WASM ; ce module ne porte que les PARAMÈTRES de Meeshy et le texte
 * du QR, fixés pour iOS, Android et le web par
 * `packages/shared/fixtures/e2ee-safety-number/` (README et vecteurs). Miroir
 * iOS : `E2EESafetyNumbers.swift`.
 *
 * Une identité par appareil ⇒ un numéro par PAIRE d'appareils. La clé comparée
 * est celle que l'appareil UTILISE (celle de son coffre), jamais une clé relue
 * à l'annuaire au moment d'afficher : le web n'a pas encore ce coffre (#17293),
 * donc aucun écran n'appelle ce module tant qu'il n'existe pas.
 *
 * Ce module n'importe pas le WASM : le pont lui est remis
 * (`loadLibsignalBridge()`), il reste hors de la première peinture.
 */
export const SAFETY_NUMBER_FINGERPRINT_VERSION = 2;
export const SAFETY_NUMBER_ITERATIONS = 5200;

const FAMILY = 'meeshy-safety-number:';
const PREFIX = `${FAMILY}v1:`;
const BASE64URL_BODY = /^[A-Za-z0-9_-]+$/;
const GROUP_SIZE = 5;

/** Dans l'ordre de force : devant plusieurs appareils, le premier présent l'emporte. */
export const SAFETY_NUMBER_VERDICTS = ['match', 'mismatch', 'unsupported-version', 'unreadable'] as const;

/** Seul `match` vérifie. */
export type SafetyNumberVerdict = (typeof SAFETY_NUMBER_VERDICTS)[number];

export type SafetyNumberDevice = {
  readonly userId: string;
  readonly deviceId: number;
  /** La clé publique d'identité, telle que libsignal la sérialise (33 octets, préfixe `0x05`). */
  readonly identityKey: Uint8Array;
};

export type SafetyNumber = {
  /** Les 60 chiffres, les mêmes sur l'écran du contact. */
  readonly displayable: string;
  readonly scannable: Uint8Array;
  /** Le texte du QR que CET appareil montre. */
  readonly qrPayload: string;
};

export type SafetyNumberReading =
  | { readonly kind: 'scannable'; readonly scannable: Uint8Array }
  | { readonly kind: 'unsupported-version' }
  | { readonly kind: 'unreadable' };

type FingerprintPort = Pick<LibsignalBridge, 'numericFingerprint' | 'compareScannableFingerprint'>;

/** `meeshy-safety-number:v1:<userId en minuscules>.<deviceId décimal>`, en UTF-8. */
export const safetyNumberIdentifier = (device: Pick<SafetyNumberDevice, 'userId' | 'deviceId'>): Uint8Array =>
  new TextEncoder().encode(`${PREFIX}${device.userId.toLowerCase()}.${device.deviceId}`);

const binaryOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

export const encodeSafetyNumberPayload = (scannable: Uint8Array): string =>
  `${PREFIX}${btoa(binaryOf(scannable)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;

const decodeBase64Url = (body: string): Uint8Array | null => {
  const standard = body.replaceAll('-', '+').replaceAll('_', '/');
  try {
    const binary = atob(standard + '='.repeat((4 - (standard.length % 4)) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
};

/** Lu à l'octet près : la famille, puis la version, puis un corps écrit dans le seul alphabet base64url, sans remplissage. */
export function readSafetyNumberPayload(text: string): SafetyNumberReading {
  if (!text.startsWith(FAMILY)) return { kind: 'unreadable' };
  if (!text.startsWith(PREFIX)) return { kind: 'unsupported-version' };
  const body = text.slice(PREFIX.length);
  if (!BASE64URL_BODY.test(body)) return { kind: 'unreadable' };
  const scannable = decodeBase64Url(body);
  return scannable === null || scannable.length === 0 ? { kind: 'unreadable' } : { kind: 'scannable', scannable };
}

/** Chacun passe SON identifiant et SA clé en « local », ceux de l'autre en « remote ». */
export async function safetyNumberOf(
  bridge: FingerprintPort,
  devices: { readonly local: SafetyNumberDevice; readonly remote: SafetyNumberDevice },
): Promise<SafetyNumber> {
  const sideOf = (device: SafetyNumberDevice) => ({ identifier: safetyNumberIdentifier(device), identityKey: device.identityKey });
  const fingerprint = await bridge.numericFingerprint({
    version: SAFETY_NUMBER_FINGERPRINT_VERSION,
    iterations: SAFETY_NUMBER_ITERATIONS,
    local: sideOf(devices.local),
    remote: sideOf(devices.remote),
  });
  return { displayable: fingerprint.displayable, scannable: fingerprint.scannable, qrPayload: encodeSafetyNumberPayload(fingerprint.scannable) };
}

/**
 * Le verdict d'un code lu devant MON empreinte. Fermé : tout ce que libsignal
 * ne compare pas — panne du pont comprise — est `unreadable`, jamais `match`.
 */
export async function safetyNumberVerdict(
  bridge: FingerprintPort,
  input: { readonly scanned: string; readonly mine: Uint8Array },
): Promise<SafetyNumberVerdict> {
  const reading = readSafetyNumberPayload(input.scanned);
  if (reading.kind !== 'scannable') return reading.kind;
  try {
    return await bridge.compareScannableFingerprint({ mine: input.mine, scanned: reading.scannable });
  } catch {
    return 'unreadable';
  }
}

/** Devant PLUSIEURS appareils du contact, un seul `match` suffit. Sans aucun appareil, rien n'est identique. */
export const strongestSafetyNumberVerdict = (verdicts: readonly SafetyNumberVerdict[]): SafetyNumberVerdict =>
  SAFETY_NUMBER_VERDICTS.find((verdict) => verdicts.includes(verdict)) ?? 'mismatch';

/** Les 60 chiffres en 12 groupes de 5, comme Signal les montre. */
export const safetyNumberGroups = (displayable: string): readonly string[] => {
  const digits = displayable.replace(/[^0-9]/g, '');
  return Array.from({ length: Math.ceil(digits.length / GROUP_SIZE) }, (_unused, index) => digits.slice(index * GROUP_SIZE, (index + 1) * GROUP_SIZE));
};
