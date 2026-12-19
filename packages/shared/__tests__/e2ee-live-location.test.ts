/**
 * LA POSITION EN DIRECT CHIFFRÉE (#24660, lot 1) — deux signaux (`live-location-point`,
 * `live-location-stop`) et une carte scellée dans le contenu (`liveLocation`).
 *
 * Les vecteurs sont écrits à la main (`scripts/generate-e2ee-live-location-vectors.mjs`)
 * et vivent à part : `signal.vectors.json` et `content.vectors.json` restent identiques
 * à l'octet tant que les trois clients ne lisent pas ces genres.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  E2EE_SIGNAL_KINDS,
  e2eeContentV1Schema,
  encodeE2EEContent,
  openE2EEPlaintext,
  padE2EEPlaintext,
  readE2EESignal,
  type E2EEContentV1,
  type E2EEEnvelopeOrigin,
} from '../types/e2ee-content.js';
import { E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS, E2EE_LIVE_LOCATION_SHARE_ID_PATTERN } from '../types/e2ee-live-location-card.js';
import {
  E2EE_LIVE_LOCATION_BATTERY_STEP,
  E2EE_LIVE_LOCATION_KINDS,
  E2EE_LIVE_LOCATION_MAX_WINDOW_MS,
  encodeE2EELiveLocationSignal,
  openE2EELiveLocationSignal,
  type E2EELiveLocationSignal,
} from '../types/e2ee-live-location.js';

type Padded = { readonly recipients: number; readonly length: number; readonly base64: string };

type SignalCase = {
  readonly name: string;
  readonly object: E2EELiveLocationSignal;
  readonly canonicalJson: string;
  readonly canonicalBase64: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly padded: Padded;
  readonly legacy: { readonly verdict: string; readonly header: Record<string, unknown> };
};

type Reading = {
  readonly name: string;
  readonly plaintextBase64: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly expected: Record<string, unknown>;
};

type SignalVectors = {
  readonly contract: string;
  readonly kinds: readonly string[];
  readonly shareIdPattern: string;
  readonly clockToleranceMs: number;
  readonly maxWindowMs: number;
  readonly batteryStep: number;
  readonly cases: readonly SignalCase[];
  readonly readings: readonly Reading[];
};

type CardCase = {
  readonly name: string;
  readonly object: E2EEContentV1;
  readonly canonicalJson: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly padded: Padded;
  readonly legacyExpected: Record<string, unknown>;
};

type CardVectors = {
  readonly contract: string;
  readonly clockToleranceMs: number;
  readonly cases: readonly CardCase[];
  readonly readings: readonly Reading[];
  readonly refusals: readonly { readonly name: string; readonly object: unknown }[];
};

const load = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const signals = load<SignalVectors>('../fixtures/e2ee-signal/live-location.vectors.json');
const cards = load<CardVectors>('../fixtures/e2ee-content/live-location-card.vectors.json');

const bytesOf = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));
const named = <T extends { readonly name: string }>(items: readonly T[]) => items.map((item) => [item.name, item] as const);

const COORDINATE_KEYS = ['latitude', 'longitude', 'accuracy', 'altitude', 'speed', 'heading', 'device'];

describe('le contrat de la position en direct est celui des vecteurs', () => {
  it('les genres, la forme de l’identifiant, la fenêtre et le palier de batterie sont ceux du fichier', () => {
    expect(signals.contract).toBe('meeshy-e2ee-live-location');
    expect([...E2EE_LIVE_LOCATION_KINDS]).toEqual(signals.kinds);
    expect(E2EE_LIVE_LOCATION_SHARE_ID_PATTERN.source).toBe(signals.shareIdPattern);
    expect(E2EE_LIVE_LOCATION_MAX_WINDOW_MS).toBe(signals.maxWindowMs);
    expect(E2EE_LIVE_LOCATION_BATTERY_STEP).toBe(signals.batteryStep);
    expect(E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS).toBe(signals.clockToleranceMs);
    expect(E2EE_LIVE_LOCATION_CLOCK_TOLERANCE_MS).toBe(cards.clockToleranceMs);
  });

  it('l’identifiant d’un partage est la forme CANONIQUE de seize octets : le relire puis le réécrire le rend identique', () => {
    const ids = [...signals.cases.map((c) => c.object.shareId), ...cards.cases.map((c) => c.object.liveLocation?.shareId ?? '')];
    ids.forEach((id) => {
      const bytes = Buffer.from(id, 'base64url');
      expect(bytes.length).toBe(16);
      expect(bytes.toString('base64url')).toBe(id);
      expect(E2EE_LIVE_LOCATION_SHARE_ID_PATTERN.test(id)).toBe(true);
    });
  });

  it('chaque suffixe que l’expression admet est canonique, chaque autre est refusé', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    [...alphabet].forEach((last) => {
      const id = `q1w2e3r4t5y6u7i8o9p0A${last}`;
      expect(E2EE_LIVE_LOCATION_SHARE_ID_PATTERN.test(id)).toBe(Buffer.from(id, 'base64url').toString('base64url') === id);
    });
  });

  it('ces genres restent HORS de l’union des signaux : un client qui ne les lit pas les règle sans les afficher', () => {
    expect(E2EE_SIGNAL_KINDS.filter((kind) => (E2EE_LIVE_LOCATION_KINDS as readonly string[]).includes(kind))).toEqual([]);
  });
});

describe('l’encodeur écrit le signal en JSON canonique', () => {
  it.each(named(signals.cases))('%s', (_name, vector) => {
    expect(encodeE2EELiveLocationSignal(vector.object)).toBe(vector.canonicalJson);
    expect(Buffer.from(vector.canonicalJson, 'utf8').toString('base64')).toBe(vector.canonicalBase64);
  });

  it.each(named(signals.cases))('%s : rempli au palier de ses destinataires', (_name, vector) => {
    const padded = padE2EEPlaintext(vector.canonicalJson, vector.padded.recipients);
    expect(padded.length).toBe(vector.padded.length);
    expect(Buffer.from(padded).toString('base64')).toBe(vector.padded.base64);
  });

  it('une clé étrangère n’est jamais écrite', () => {
    const [full] = signals.cases;
    const withForeign = { ...full.object, address: '5 rue de Rivoli' } as unknown as E2EELiveLocationSignal;
    expect(encodeE2EELiveLocationSignal(withForeign)).toBe(full.canonicalJson);
  });

  it('un état du téléphone hors contrat est refusé à l’écriture, même s’il tombe seul à la lecture', () => {
    const [, minimal] = signals.cases;
    const offStep = { ...minimal.object, device: { battery: 57 } } as unknown as E2EELiveLocationSignal;
    const later = { ...minimal.object, device: { network: 'ethernet' } } as unknown as E2EELiveLocationSignal;
    expect(() => encodeE2EELiveLocationSignal(offStep)).toThrow();
    expect(() => encodeE2EELiveLocationSignal(later)).toThrow();
  });

  it.each(named(signals.readings.filter((r) => r.expected.verdict === 'invalid-fields')))('%s : l’encodeur le refuse', (_name, reading) => {
    const object = JSON.parse(Buffer.from(reading.plaintextBase64, 'base64').toString('utf8')) as E2EELiveLocationSignal;
    expect(() => encodeE2EELiveLocationSignal(object)).toThrow();
  });
});

describe('le destinataire relit le signal rempli, sous son enveloppe', () => {
  it.each(named(signals.cases))('%s : aller-retour identique', (_name, vector) => {
    expect(openE2EELiveLocationSignal(bytesOf(vector.padded.base64), vector.envelope)).toEqual({ verdict: 'admitted', signal: vector.object });
  });

  it.each(named(signals.cases))('%s : un lecteur ANTÉRIEUR le règle en genre inconnu, sans aucune coordonnée', (_name, vector) => {
    const opening = openE2EEPlaintext(bytesOf(vector.padded.base64), vector.envelope);
    expect(opening).toEqual({ payload: 'signal', verdict: vector.legacy.verdict, header: vector.legacy.header });
    const reading = readE2EESignal(bytesOf(vector.padded.base64));
    expect(reading.verdict).toBe('unknown-kind');
    const header = reading.verdict === 'unknown-kind' ? reading.header : {};
    expect(Object.keys(header).filter((key) => COORDINATE_KEYS.includes(key))).toEqual([]);
  });
});

describe('un point hors contrat est refusé ENTIER, un point mal placé est jugé par l’ouverture ordinaire', () => {
  it.each(named(signals.readings))('%s', (_name, reading) => {
    expect(openE2EELiveLocationSignal(bytesOf(reading.plaintextBase64), reading.envelope)).toEqual(reading.expected);
  });

  it.each(named(signals.readings.filter((r) => r.expected.verdict === 'admitted')))('%s : ce qui est admis se réécrit à l’identique', (_name, reading) => {
    const signal = reading.expected.signal as E2EELiveLocationSignal;
    expect(openE2EELiveLocationSignal(encodeE2EELiveLocationSignal(signal), reading.envelope)).toEqual(reading.expected);
  });

  it('un message ordinaire passe à l’ouverture ordinaire', () => {
    const [card] = cards.cases;
    const opening = openE2EELiveLocationSignal(bytesOf(card.padded.base64), card.envelope);
    expect(opening).toEqual({ verdict: 'other', opening: { payload: 'message', verdict: 'admitted', content: card.object } });
  });
});

describe('la carte du fil voyage dans le contenu scellé, sans coordonnée', () => {
  it('le contrat de la carte est celui du fichier', () => {
    expect(cards.contract).toBe('meeshy-e2ee-content-live-location');
  });

  it.each(named(cards.cases))('%s : JSON canonique', (_name, vector) => {
    expect(encodeE2EEContent(vector.object)).toBe(vector.canonicalJson);
  });

  it.each(named(cards.cases))('%s : aller-retour identique, rempli', (_name, vector) => {
    expect(Buffer.from(padE2EEPlaintext(vector.canonicalJson, vector.padded.recipients)).toString('base64')).toBe(vector.padded.base64);
    expect(openE2EEPlaintext(bytesOf(vector.padded.base64), vector.envelope)).toEqual({ payload: 'message', verdict: 'admitted', content: vector.object });
  });

  it.each(named(cards.cases))('%s : un lecteur ANTÉRIEUR lit le texte de repli et ignore la carte', (_name, vector) => {
    const older = e2eeContentV1Schema.safeParse(JSON.parse(vector.canonicalJson));
    expect(older.success && older.data).toEqual(vector.legacyExpected);
    expect(vector.legacyExpected.text).toEqual(expect.any(String));
  });

  it.each(named(cards.readings))('%s : lecture tolérante', (_name, reading) => {
    expect(openE2EEPlaintext(bytesOf(reading.plaintextBase64), reading.envelope)).toEqual({ payload: 'message', verdict: 'admitted', content: reading.expected });
  });

  it.each(named(cards.refusals))('%s : l’encodeur le refuse', (_name, refusal) => {
    expect(() => encodeE2EEContent(refusal.object as E2EEContentV1)).toThrow();
  });

  it('les clés de la carte trient pareil par point de code et sous .sortedKeys de Swift', () => {
    const keys = [...new Set(cards.cases.flatMap((c) => [...Object.keys(c.object), ...Object.keys(c.object.liveLocation ?? {})]))];
    const swiftOrder = [...keys].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
    expect([...keys].sort()).toEqual(swiftOrder);
  });

  it('les clés d’un point trient pareil par point de code et sous .sortedKeys de Swift', () => {
    const keys = [...new Set(signals.cases.flatMap((c) => [...Object.keys(c.object), ...Object.keys((c.object as { readonly device?: object }).device ?? {})]))];
    const swiftOrder = [...keys].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
    expect([...keys].sort()).toEqual(swiftOrder);
  });
});
