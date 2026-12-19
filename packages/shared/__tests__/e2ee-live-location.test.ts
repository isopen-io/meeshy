/**
 * LA POSITION EN DIRECT CHIFFRÉE (#24660, lots 1 et 3a) — trois signaux (`live-location-point`,
 * `live-location-stop`, `live-location-key`), une carte scellée dans le contenu (`liveLocation`),
 * et le clair d'un point rempli au palier unique de 512 octets avant son scellement par Sender Key.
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
  E2EE_LIVE_LOCATION_COORDINATE_DECIMALS,
  E2EE_LIVE_LOCATION_DISTRIBUTION_ID_PATTERN,
  E2EE_LIVE_LOCATION_EPOCH_MAX,
  E2EE_LIVE_LOCATION_KEY_DISTRIBUTION_BYTES,
  E2EE_LIVE_LOCATION_KINDS,
  E2EE_LIVE_LOCATION_MAX_WINDOW_MS,
  E2EE_LIVE_LOCATION_MEASURE_DECIMALS,
  E2EE_LIVE_LOCATION_MEASURE_MAGNITUDE_MAX,
  encodeE2EELiveLocationSignal,
  openE2EELiveLocationSignal,
  openPairwiseE2EELiveLocationSignal,
  openSealedE2EELiveLocationPoint,
  padE2EELiveLocationPoint,
  prepareE2EELiveLocationPoint,
  quantizeE2EELiveLocationPoint,
  type E2EELiveLocationPoint,
  type E2EELiveLocationSignal,
} from '../types/e2ee-live-location.js';
import { E2EE_LIVE_LOCATION_POINT_PADDED_BYTES, E2EE_LIVE_LOCATION_POINT_VERSION_BYTE } from '../types/e2ee-live-location-relay.js';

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

type PaddedPoint = {
  readonly name: string;
  readonly object: E2EELiveLocationPoint;
  readonly canonicalLength: number;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly padded: { readonly length: number; readonly base64: string };
};

type PointPadding = {
  readonly paddedBytes: number;
  readonly quantization: {
    readonly coordinateDecimals: number;
    readonly measureDecimals: number;
    readonly measureMagnitudeMax: number;
    readonly rounding: string;
    readonly cases: readonly { readonly name: string; readonly input: E2EELiveLocationPoint; readonly output: E2EELiveLocationPoint }[];
  };
  readonly cases: readonly PaddedPoint[];
  readonly prepared: readonly {
    readonly name: string;
    readonly object: E2EELiveLocationPoint;
    readonly padded: { readonly length: number; readonly base64: string } | null;
  }[];
  readonly refusals: readonly { readonly name: string; readonly object: E2EELiveLocationPoint; readonly canonicalLength: number }[];
};

type SignalVectors = {
  readonly contract: string;
  readonly kinds: readonly string[];
  readonly shareIdPattern: string;
  readonly distributionIdPattern: string;
  readonly distributionBytes: { readonly min: number; readonly max: number };
  readonly distributionVersionByte: number;
  readonly epochMax: number;
  readonly clockToleranceMs: number;
  readonly maxWindowMs: number;
  readonly batteryStep: number;
  readonly cases: readonly SignalCase[];
  readonly readings: readonly Reading[];
  readonly pairwiseReadings: readonly {
    readonly name: string;
    readonly canonicalBase64: string;
    readonly envelope: E2EEEnvelopeOrigin;
    readonly expected: Record<string, unknown>;
  }[];
  readonly pointPadding: PointPadding;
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

/** Ce qu'un lecteur antérieur ne doit jamais garder : une coordonnée, l'état du téléphone, une clé d'époque. */
const SECRET_KEYS = ['latitude', 'longitude', 'accuracy', 'altitude', 'speed', 'heading', 'device', 'distribution', 'distributionId', 'epoch'];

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

  it('la clé d’époque : forme de l’identifiant de distribution, taille de la distribution, octet de tête et époque sont ceux du fichier', () => {
    expect(E2EE_LIVE_LOCATION_DISTRIBUTION_ID_PATTERN.source).toBe(signals.distributionIdPattern);
    expect(E2EE_LIVE_LOCATION_KEY_DISTRIBUTION_BYTES).toEqual(signals.distributionBytes);
    expect(E2EE_LIVE_LOCATION_POINT_VERSION_BYTE).toBe(signals.distributionVersionByte);
    expect(E2EE_LIVE_LOCATION_EPOCH_MAX).toBe(signals.epochMax);
  });

  it('le palier d’un point et sa quantification sont ceux du fichier, et le palier est celui que le relais admet', () => {
    const { pointPadding } = signals;
    expect(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES).toBe(pointPadding.paddedBytes);
    expect(E2EE_LIVE_LOCATION_COORDINATE_DECIMALS).toBe(pointPadding.quantization.coordinateDecimals);
    expect(E2EE_LIVE_LOCATION_MEASURE_DECIMALS).toBe(pointPadding.quantization.measureDecimals);
    expect(E2EE_LIVE_LOCATION_MEASURE_MAGNITUDE_MAX).toBe(pointPadding.quantization.measureMagnitudeMax);
    expect(pointPadding.quantization.rounding).toBe('half-away-from-zero');
  });

  it('la distribution du vecteur est un SenderKeyDistributionMessage libsignal qui porte SON identifiant de distribution', () => {
    const key = signals.cases.find((c) => c.object.kind === 'live-location-key')?.object;
    const distribution = key?.kind === 'live-location-key' ? Buffer.from(key.distribution, 'base64') : Buffer.alloc(0);
    expect(distribution.length).toBeGreaterThanOrEqual(signals.distributionBytes.min);
    expect(distribution.length).toBeLessThanOrEqual(signals.distributionBytes.max);
    expect(distribution[0]).toBe(signals.distributionVersionByte);
    expect([...distribution.subarray(1, 3)]).toEqual([0x0a, 0x10]);
    expect(distribution.subarray(3, 19).toString('hex')).toBe(key?.kind === 'live-location-key' ? key.distributionId.split('-').join('') : 'absent');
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

  it.each(named(signals.cases))('%s : une clé étrangère n’est jamais écrite', (_name, vector) => {
    const withForeign = { ...vector.object, address: '5 rue de Rivoli', chainKey: 'AAAA' } as unknown as E2EELiveLocationSignal;
    expect(encodeE2EELiveLocationSignal(withForeign)).toBe(vector.canonicalJson);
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
    expect(Object.keys(header).filter((key) => SECRET_KEYS.includes(key))).toEqual([]);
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

const padding = signals.pointPadding;
const FROM_ALICE: E2EEEnvelopeOrigin = { conversationId: '64f0c0ffee00000000000c01', senderUserId: '64f0c0ffee0000000000aaaa', senderDeviceId: 3 };
const sealed = (bytes: Uint8Array) => openSealedE2EELiveLocationPoint(bytes, FROM_ALICE);
const paddedNamed = (name: string): PaddedPoint => {
  const found = padding.cases.find((c) => c.name === name);
  if (found === undefined) throw new Error(`vecteur absent : ${name}`);
  return found;
};
const spacesAfter = (text: string, total: number): Uint8Array => {
  const json = new TextEncoder().encode(text);
  const bytes = new Uint8Array(total).fill(0x20);
  bytes.set(json);
  return bytes;
};

describe('le clair d’un point est rempli au palier UNIQUE avant son scellement par Sender Key', () => {
  it.each(named(padding.cases))('%s : exactement 512 octets, le JSON canonique puis des espaces', (_name, vector) => {
    const padded = padE2EELiveLocationPoint(vector.object);
    expect(padded.length).toBe(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES);
    expect(Buffer.from(padded).toString('base64')).toBe(vector.padded.base64);
    expect(new TextEncoder().encode(encodeE2EELiveLocationSignal(vector.object)).length).toBe(vector.canonicalLength);
  });

  it.each(named(padding.cases))('%s : le destinataire le relit sans dépouillement, et le canal des points l’admet', (_name, vector) => {
    const bytes = bytesOf(vector.padded.base64);
    expect(openE2EELiveLocationSignal(bytes, vector.envelope)).toEqual({ verdict: 'admitted', signal: vector.object });
    expect(openSealedE2EELiveLocationPoint(bytes, vector.envelope)).toEqual({ verdict: 'admitted', point: vector.object });
  });

  it('le plus long point quantifié tient dans le palier, et il est bien quantifié', () => {
    const longest = padding.cases.find((c) => c.name === 'point-longest');
    expect(longest?.canonicalLength).toBeLessThanOrEqual(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES);
    expect(longest && encodeE2EELiveLocationSignal(quantizeE2EELiveLocationPoint(longest.object))).toBe(longest && encodeE2EELiveLocationSignal(longest.object));
  });

  it.each(named(padding.refusals))('%s : au-delà du palier, le remplissage LÈVE ; une fois quantifié, le point part', (_name, refusal) => {
    expect(refusal.canonicalLength).toBeGreaterThan(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES);
    expect(() => padE2EELiveLocationPoint(refusal.object)).toThrow(RangeError);
    expect(padE2EELiveLocationPoint(quantizeE2EELiveLocationPoint(refusal.object)).length).toBe(E2EE_LIVE_LOCATION_POINT_PADDED_BYTES);
  });

  it('un arrêt ou une clé ne se remplit pas au palier des points : ils partent par paire', () => {
    signals.cases
      .filter((c) => c.object.kind !== 'live-location-point')
      .forEach((c) => expect(() => padE2EELiveLocationPoint(c.object as unknown as E2EELiveLocationPoint)).toThrow());
  });

  it('un point hors contrat ne se remplit pas', () => {
    expect(() => padE2EELiveLocationPoint({ ...paddedNamed('point-minimal').object, latitude: 91 })).toThrow();
  });
});

describe('l’émetteur n’a qu’UNE entrée : quantifier puis remplir, ou sauter le point', () => {
  it.each(named(padding.prepared))('%s', (_name, vector) => {
    const prepared = prepareE2EELiveLocationPoint(vector.object);
    expect(prepared === null ? null : Buffer.from(prepared).toString('base64')).toBe(vector.padded?.base64 ?? null);
  });

  it('un point dont la position elle-même est hors contrat est sauté, jamais levé', () => {
    expect(prepareE2EELiveLocationPoint({ ...paddedNamed('point-minimal').object, latitude: Number.NaN })).toBeNull();
    expect(prepareE2EELiveLocationPoint({ ...paddedNamed('point-minimal').object, longitude: 181 })).toBeNull();
  });
});

describe('un point ne voyage que par la Sender Key : arrivé par paire, il est refusé', () => {
  it.each(named(signals.pairwiseReadings))('%s', (_name, reading) => {
    expect(openPairwiseE2EELiveLocationSignal(bytesOf(reading.canonicalBase64), reading.envelope)).toEqual(reading.expected);
  });

  it('un message ordinaire passe à l’ouverture ordinaire', () => {
    const opening = openPairwiseE2EELiveLocationSignal(new TextEncoder().encode('{"v":1}'), FROM_ALICE);
    expect(opening.verdict).toBe('other');
  });
});

describe('le canal des points n’admet qu’un point, rempli au palier', () => {
  it.each([511, 513])('un clair de %i octets est refusé : il n’a pas été rempli au palier', (total) => {
    expect(sealed(spacesAfter(encodeE2EELiveLocationSignal(paddedNamed('point-full').object), total))).toEqual({ verdict: 'refused', reason: 'not-padded' });
  });

  it.each(named(signals.cases.filter((c) => c.object.kind !== 'live-location-point')))('%s : rempli à 512, il est refusé, car ce genre voyage par paire', (_name, vector) => {
    expect(sealed(spacesAfter(vector.canonicalJson, E2EE_LIVE_LOCATION_POINT_PADDED_BYTES))).toEqual({ verdict: 'refused', reason: 'not-a-point' });
  });

  it('un point hors contrat, rempli à 512, est refusé entier', () => {
    const reading = signals.readings.find((r) => r.name === 'latitude-out-of-range');
    const json = Buffer.from(reading?.plaintextBase64 ?? '', 'base64').toString('utf8');
    expect(sealed(spacesAfter(json, E2EE_LIVE_LOCATION_POINT_PADDED_BYTES))).toEqual({ verdict: 'refused', reason: 'invalid-fields' });
  });

  it('un point écrit pour un autre auteur est jugé par l’ouverture ordinaire', () => {
    const reading = signals.readings.find((r) => r.name === 'foreign-author');
    const json = Buffer.from(reading?.plaintextBase64 ?? '', 'base64').toString('utf8');
    expect(sealed(spacesAfter(json, E2EE_LIVE_LOCATION_POINT_PADDED_BYTES))).toEqual({
      verdict: 'refused',
      reason: 'other',
      opening: { payload: 'signal', verdict: 'misattributed-author' },
    });
  });
});

describe('la quantification d’un point, côté émetteur, avant le remplissage', () => {
  it.each(named(padding.quantization.cases))('%s', (_name, vector) => {
    const quantized = quantizeE2EELiveLocationPoint(vector.input);
    expect(quantized).toEqual(vector.output);
    expect(encodeE2EELiveLocationSignal(quantized)).toBe(encodeE2EELiveLocationSignal(vector.output));
  });

  it('un arrondi à zéro n’est jamais -0', () => {
    const vector = padding.quantization.cases.find((c) => c.name === 'negative-zero-is-zero');
    const quantized = vector ? quantizeE2EELiveLocationPoint(vector.input) : undefined;
    expect(Object.is(quantized?.latitude, 0)).toBe(true);
    expect(Object.is(quantized?.altitude, 0)).toBe(true);
  });

  it.each([
    ['NaN', Number.NaN],
    ['+Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('une mesure %s tombe seule, la position reste', (_name, value) => {
    const minimal = paddedNamed('point-minimal').object;
    const quantized = quantizeE2EELiveLocationPoint({ ...minimal, accuracy: value, altitude: value, speed: value, heading: value });
    expect(quantized).toEqual(minimal);
  });

  it('une position hors contrat n’est jamais publiée : la quantification lève, et ne recopie aucune clé étrangère', () => {
    const minimal = paddedNamed('point-minimal').object;
    expect(() => quantizeE2EELiveLocationPoint({ ...minimal, latitude: 91 })).toThrow();
    expect(quantizeE2EELiveLocationPoint({ ...minimal, note: 'x' } as E2EELiveLocationPoint)).toEqual(minimal);
  });

  it('elle est idempotente', () => {
    padding.quantization.cases.forEach((vector) => {
      expect(quantizeE2EELiveLocationPoint(quantizeE2EELiveLocationPoint(vector.input))).toEqual(vector.output);
    });
  });
});
