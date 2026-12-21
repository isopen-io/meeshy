import { describe, expect, test } from 'bun:test';

import { aggregateQuality, appliedTier, encodingFor, initialTierState, linkTier, metricGrade, peerRate, qualityLevel, readStats, stepTier, TIER_ENCODING, type PeerQuality } from './call-quality';

type Entry = Readonly<Record<string, unknown>>;

const report = (entries: readonly Entry[]): { forEach: (fn: (entry: Entry) => void) => void } => ({ forEach: (fn) => entries.forEach(fn) });

const stats = (overrides: { readonly lost?: number; readonly received?: number; readonly audioBytes?: number; readonly videoBytes?: number; readonly rtt?: number; readonly jitter?: number } = {}) =>
  report([
    { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: (overrides.rtt ?? 80) / 1000 },
    { type: 'inbound-rtp', kind: 'audio', packetsLost: overrides.lost ?? 0, packetsReceived: overrides.received ?? 1000, bytesReceived: overrides.audioBytes ?? 40_000, jitter: (overrides.jitter ?? 12) / 1000, codecId: 'c-opus' },
    { type: 'inbound-rtp', kind: 'video', packetsLost: 0, packetsReceived: 0, bytesReceived: overrides.videoBytes ?? 500_000, jitter: 0.004, codecId: 'c-vp8' },
    { type: 'outbound-rtp', kind: 'video', bytesSent: 700_000, codecId: 'c-vp8' },
    { type: 'outbound-rtp', kind: 'audio', bytesSent: 50_000, codecId: 'c-opus' },
    { type: 'codec', id: 'c-vp8', mimeType: 'video/VP8' },
    { type: 'codec', id: 'c-opus', mimeType: 'audio/opus' },
  ]);

describe('la qualité d’un lien, lue dans getStats (#8047)', () => {
  test('les paliers de qualité d’iOS : la perte est le vrai signal, la latence est calibrée pour le mobile', () => {
    expect(qualityLevel({ packetLoss: 0, rtt: 50 })).toBe('excellent');
    expect(qualityLevel({ packetLoss: 2, rtt: 250 })).toBe('good');
    expect(qualityLevel({ packetLoss: 4, rtt: 100 })).toBe('fair');
    expect(qualityLevel({ packetLoss: 0, rtt: 400 })).toBe('fair');
    expect(qualityLevel({ packetLoss: 6, rtt: 50 })).toBe('poor');
    expect(qualityLevel({ packetLoss: 0, rtt: 500 })).toBe('fair');
    expect(qualityLevel({ packetLoss: 0, rtt: 501 })).toBe('poor');
  });

  test('critical est un niveau d’encodage : l’écran et le fil le rangent avec « poor », comme iOS (#24467)', () => {
    expect(qualityLevel({ packetLoss: 0, rtt: 801 })).toBe('poor');
    expect(qualityLevel({ packetLoss: 11, rtt: 20 })).toBe('poor');
  });

  test('un relevé donne la latence, la gigue audio, les compteurs et le codec REÇU, l’audio d’abord (#20256)', () => {
    const read = readStats(stats({ rtt: 120, jitter: 30 }), 1_000);
    expect(read.rtt).toBeCloseTo(120);
    expect(read.jitter).toBeCloseTo(30);
    expect(read.bytesSent).toBe(750_000);
    expect(read.codec).toBe('opus');
  });

  /**
   * LA GIGUE SE LIT COMME SUR iOS (#8209) — `CallStats.reduce` : la MOYENNE des
   * flux audio entrants qui la rapportent, en ms. La vidéo n'y entre pas ; un
   * flux sans `kind` compte comme audio (iOS range tout ce qui n'est pas
   * `video` côté audio) ; sans flux audio, 0.
   */
  test('la gigue est la moyenne des flux AUDIO entrants, la vidéo n’y entre pas — la règle d’iOS (#8209)', () => {
    const read = readStats(
      report([
        { type: 'inbound-rtp', kind: 'audio', jitter: 0.01 },
        { type: 'inbound-rtp', kind: 'audio', jitter: 0.03 },
        { type: 'inbound-rtp', jitter: 0.05 },
        { type: 'inbound-rtp', kind: 'audio' },
        { type: 'inbound-rtp', kind: 'video', jitter: 0.4 },
      ]),
      0,
    );
    expect(read.jitter).toBeCloseTo(30);
    expect(readStats(report([{ type: 'inbound-rtp', kind: 'video', jitter: 0.2 }]), 0).jitter).toBe(0);
  });

  test('chaque mesure a le niveau d’iOS : perte 3/5 %, latence 300/450 ms, gigue 30/50 ms (#8209)', () => {
    expect(metricGrade('jitter', 29.9)).toBe('good');
    expect(metricGrade('jitter', 30)).toBe('medium');
    expect(metricGrade('jitter', 49.9)).toBe('medium');
    expect(metricGrade('jitter', 50)).toBe('poor');
    expect(metricGrade('packetLoss', 2.9)).toBe('good');
    expect(metricGrade('packetLoss', 3)).toBe('medium');
    expect(metricGrade('packetLoss', 5)).toBe('poor');
    expect(metricGrade('rtt', 299)).toBe('good');
    expect(metricGrade('rtt', 300)).toBe('medium');
    expect(metricGrade('rtt', 450)).toBe('poor');
  });

  test('sans audio reçu, le codec est celui de la vidéo reçue, avant le codec émis (#20256)', () => {
    const read = readStats(report([{ type: 'outbound-rtp', kind: 'audio', bytesSent: 10, codecId: 'o' }, { type: 'inbound-rtp', kind: 'video', codecId: 'v' }, { type: 'codec', id: 'o', mimeType: 'audio/opus' }, { type: 'codec', id: 'v', mimeType: 'video/VP8' }]), 0);
    expect(read.codec).toBe('VP8');
  });

  test('le codec est le segment qui suit le premier « / », sinon aucun, comme iOS et Android (#20829)', () => {
    const codecOf = (mimeType: string): string | null => readStats(report([{ type: 'inbound-rtp', kind: 'audio', codecId: 'c' }, { type: 'codec', id: 'c', mimeType }]), 0).codec;
    expect(codecOf('audio/opus')).toBe('opus');
    expect(codecOf('video/VP8')).toBe('VP8');
    expect(codecOf('opus')).toBeNull();
    expect(codecOf('audio/')).toBeNull();
    expect(codecOf('audio//x')).toBeNull();
    expect(codecOf('video/VP8/extra')).toBe('VP8');
    expect(codecOf('')).toBeNull();
    expect(codecOf('/opus')).toBe('opus');
    expect(codecOf('audio/\u0301opus')).toBe('\u0301opus');
    expect(codecOf('audio/opus/\u0301')).toBe('opus');
    expect(codecOf('\u0600/opus')).toBe('opus');
  });

  test('la perte et les débits sont des TAUX sur l’intervalle, jamais le cumul de l’appel', () => {
    const before = readStats(stats({ lost: 0, received: 1000, audioBytes: 40_000, videoBytes: 500_000 }), 0);
    const after = readStats(stats({ lost: 100, received: 1900, audioBytes: 44_000, videoBytes: 625_000 }), 2_000);
    const rate = peerRate(after, before);
    expect(rate.packetLoss).toBeCloseTo(10);
    expect(rate.audioKbps).toBeCloseTo(16);
    expect(rate.videoKbps).toBeCloseTo(500);
    expect(rate.level).toBe('poor');
    expect(rate.ladder).toBe('poor');
  });

  test('un premier relevé n’a pas de débit ; un compteur remis à zéro ne rend jamais un taux négatif', () => {
    const first = peerRate(readStats(stats(), 0), null);
    expect(first.audioKbps).toBe(0);
    const reset = peerRate(readStats(stats({ lost: 0, received: 10, audioBytes: 10 }), 2_000), readStats(stats({ lost: 50, received: 5000, audioBytes: 90_000 }), 0));
    expect(reset.packetLoss).toBe(0);
    expect(reset.audioKbps).toBe(0);
  });

  test('un appel de groupe : le pire lien fait le niveau, les débits s’additionnent', () => {
    const peer = (overrides: Partial<PeerQuality>): PeerQuality => ({ level: 'excellent', ladder: 'excellent', packetLoss: 0, rtt: 40, jitter: 5, audioKbps: 30, videoKbps: 400, bytesSent: 10, bytesReceived: 20, ...overrides });
    const total = aggregateQuality([peer({}), peer({ level: 'poor', ladder: 'critical', packetLoss: 11, rtt: 420, jitter: 40 })]);
    expect(total?.level).toBe('poor');
    expect(total?.ladder).toBe('critical');
    expect(total?.packetLoss).toBe(11);
    expect(total?.rtt).toBe(420);
    expect(total?.jitter).toBe(40);
    expect(total?.videoKbps).toBe(800);
    expect(total?.bytesReceived).toBe(40);
    expect(aggregateQuality([])).toBeNull();
  });
});

describe('les paliers d’encodage vidéo, par pair (#8047)', () => {
  test('chaque pair suit SON lien ; la survie impose son plancher à tous', () => {
    expect(appliedTier('excellent', 'sending')).toBe('excellent');
    expect(appliedTier('fair', 'sending')).toBe('fair');
    expect(appliedTier('critical', 'sending')).toBe('critical');
    expect(appliedTier('excellent', 'frozen')).toBe('frozen');
    expect(appliedTier('excellent', 'suspended')).toBe('suspended');
  });

  test('le gel tient l’image à 2 i/s au plancher de débit ; la suspension n’émet plus rien', () => {
    expect(TIER_ENCODING.frozen.maxFramerate).toBe(2);
    expect(TIER_ENCODING.frozen.maxBitrate).toBeLessThanOrEqual(TIER_ENCODING.critical.maxBitrate);
    expect(TIER_ENCODING.suspended.active).toBe(false);
    expect(TIER_ENCODING.excellent.active).toBe(true);
  });

  test('un palier réécrit chaque couche d’encodage sans toucher au reste des paramètres', () => {
    const next = encodingFor({ rid: 'q', maxBitrate: 9, active: true }, 'fair');
    expect(next).toEqual({ rid: 'q', ...TIER_ENCODING.fair });
  });
});

/**
 * #19775 — LE PALIER SUIT CE QUE LE LIEN PEUT PORTER, PAS SA LATENCE. Le
 * navigateur estime ce qu'il peut envoyer (`availableOutgoingBitrate`, TWCC/GCC) :
 * c'est le débit réel, la latence n'en dit rien. La perte qui compte pour MA
 * vidéo est celle que le pair constate sur ce que j'envoie (`remote-inbound-rtp`),
 * pas celle des paquets que je reçois. Seuils d'iOS (`VideoQualityLevel.from`).
 */
describe('le palier d’un lien suit son débit estimé et sa perte montante (#19775)', () => {
  const read = (entries: readonly Entry[]) => readStats(report(entries), 0);

  test('un relevé donne l’estimation de débit sortant et la perte montante de la vidéo', () => {
    const r = read([
      { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.4, availableOutgoingBitrate: 2_300_000 },
      { type: 'remote-inbound-rtp', kind: 'video', roundTripTime: 0.4, fractionLost: 0.12 },
      { type: 'remote-inbound-rtp', kind: 'audio', roundTripTime: 0.4, fractionLost: 0.5 },
    ]);
    expect(r.availableOutgoingBitrate).toBe(2_300_000);
    expect(r.uplinkLoss).toBeCloseTo(12);
  });

  test('sans estimation ni rapport du pair, les deux restent inconnus', () => {
    const r = read([{ type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.05 }]);
    expect(r.availableOutgoingBitrate).toBeNull();
    expect(r.uplinkLoss).toBeNull();
  });

  test('le palier d\u2019un lien est son niveau effectif ; une perte montante de 10 % retire un cran', () => {
    expect(linkTier({ level: 'good', uplinkLoss: null })).toBe('good');
    expect(linkTier({ level: 'good', uplinkLoss: 9.9 })).toBe('good');
    expect(linkTier({ level: 'good', uplinkLoss: 10 })).toBe('fair');
    expect(linkTier({ level: 'fair', uplinkLoss: 30 })).toBe('poor');
    expect(linkTier({ level: 'poor', uplinkLoss: 30 })).toBe('critical');
    expect(linkTier({ level: 'critical', uplinkLoss: 30 })).toBe('critical');
  });

  test('l\u2019image descend après deux relevés concordants, et remonte après trois : un relevé isolé ne fait pas clignoter la netteté', () => {
    const once = stepTier(initialTierState(), 'poor');
    expect(once.tier).toBe('excellent');
    const twice = stepTier(once, 'poor');
    expect(twice.tier).toBe('poor');
    const up1 = stepTier(twice, 'good');
    const up2 = stepTier(up1, 'good');
    expect(up2.tier).toBe('poor');
    expect(stepTier(up2, 'good').tier).toBe('good');
  });

  test('un cran intermédiaire compte comme les autres : descendre de good à fair demande deux relevés, remonter de fair à good en demande trois', () => {
    const good = { tier: 'good', pending: null, streak: 0 } as const;
    expect(stepTier(good, 'fair').tier).toBe('good');
    const fair = stepTier(stepTier(good, 'fair'), 'fair');
    expect(fair.tier).toBe('fair');
    expect(stepTier(stepTier(fair, 'good'), 'good').tier).toBe('fair');
  });

  test('un relevé contraire remet le compte à zéro', () => {
    const one = stepTier(initialTierState(), 'fair');
    const back = stepTier(one, 'excellent');
    expect(stepTier(back, 'fair').tier).toBe('excellent');
  });

  test('cinq paliers comme iOS (VideoQualityLevel.target*), 720p30 au sommet, plancher critique à 100 kb/s', () => {
    expect(TIER_ENCODING.excellent).toEqual({ active: true, maxBitrate: 2_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 });
    expect(TIER_ENCODING.good).toEqual({ active: true, maxBitrate: 1_500_000, scaleResolutionDownBy: 1, maxFramerate: 24 });
    expect(TIER_ENCODING.fair).toEqual({ active: true, maxBitrate: 800_000, scaleResolutionDownBy: 1.5, maxFramerate: 20 });
    expect(TIER_ENCODING.poor).toEqual({ active: true, maxBitrate: 400_000, scaleResolutionDownBy: 2, maxFramerate: 15 });
    expect(TIER_ENCODING.critical).toEqual({ active: true, maxBitrate: 100_000, scaleResolutionDownBy: 2, maxFramerate: 15 });
  });
});
