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
    expect(qualityLevel({ packetLoss: 0, rtt: 500 })).toBe('poor');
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
  });

  test('un premier relevé n’a pas de débit ; un compteur remis à zéro ne rend jamais un taux négatif', () => {
    const first = peerRate(readStats(stats(), 0), null);
    expect(first.audioKbps).toBe(0);
    const reset = peerRate(readStats(stats({ lost: 0, received: 10, audioBytes: 10 }), 2_000), readStats(stats({ lost: 50, received: 5000, audioBytes: 90_000 }), 0));
    expect(reset.packetLoss).toBe(0);
    expect(reset.audioKbps).toBe(0);
  });

  test('un appel de groupe : le pire lien fait le niveau, les débits s’additionnent', () => {
    const peer = (overrides: Partial<PeerQuality>): PeerQuality => ({ level: 'excellent', packetLoss: 0, rtt: 40, jitter: 5, audioKbps: 30, videoKbps: 400, bytesSent: 10, bytesReceived: 20, ...overrides });
    const total = aggregateQuality([peer({}), peer({ level: 'poor', packetLoss: 9, rtt: 420, jitter: 40 })]);
    expect(total?.level).toBe('poor');
    expect(total?.packetLoss).toBe(9);
    expect(total?.rtt).toBe(420);
    expect(total?.jitter).toBe(40);
    expect(total?.videoKbps).toBe(800);
    expect(total?.bytesReceived).toBe(40);
    expect(aggregateQuality([])).toBeNull();
  });
});

describe('les paliers d’encodage vidéo, par pair (#8047)', () => {
  test('chaque pair suit SON lien ; la survie impose son plancher à tous', () => {
    expect(appliedTier('excellent', 'sending')).toBe('high');
    expect(appliedTier('fair', 'sending')).toBe('medium');
    expect(appliedTier('poor', 'sending')).toBe('low');
    expect(appliedTier('excellent', 'frozen')).toBe('frozen');
    expect(appliedTier('excellent', 'suspended')).toBe('suspended');
  });

  test('le gel tient l’image à 2 i/s au plancher de débit ; la suspension n’émet plus rien', () => {
    expect(TIER_ENCODING.frozen.maxFramerate).toBe(2);
    expect(TIER_ENCODING.frozen.maxBitrate).toBeLessThan(TIER_ENCODING.low.maxBitrate);
    expect(TIER_ENCODING.suspended.active).toBe(false);
    expect(TIER_ENCODING.high.active).toBe(true);
  });

  test('un palier réécrit chaque couche d’encodage sans toucher au reste des paramètres', () => {
    const next = encodingFor({ rid: 'q', maxBitrate: 9, active: true }, 'medium');
    expect(next).toEqual({ rid: 'q', ...TIER_ENCODING.medium });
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

  test('une latence de 400 ms sur un lien large garde la haute définition', () => {
    expect(linkTier({ level: 'fair', availableOutgoingBitrate: 3_000_000, uplinkLoss: 0 })).toBe('high');
  });

  test('le débit estimé choisit le palier : 2 Mb/s, 1 Mb/s, en dessous', () => {
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 2_000_000, uplinkLoss: null })).toBe('high');
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 1_400_000, uplinkLoss: null })).toBe('medium');
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 600_000, uplinkLoss: null })).toBe('low');
  });

  test('une perte montante de 10 % fait descendre d’un palier', () => {
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 3_000_000, uplinkLoss: 10 })).toBe('medium');
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 1_400_000, uplinkLoss: 15 })).toBe('low');
    expect(linkTier({ level: 'excellent', availableOutgoingBitrate: 600_000, uplinkLoss: 30 })).toBe('low');
  });

  test('sans estimation (Firefox), le niveau du lien décide comme avant', () => {
    expect(linkTier({ level: 'good', availableOutgoingBitrate: null, uplinkLoss: null })).toBe('high');
    expect(linkTier({ level: 'fair', availableOutgoingBitrate: null, uplinkLoss: null })).toBe('medium');
    expect(linkTier({ level: 'poor', availableOutgoingBitrate: null, uplinkLoss: null })).toBe('low');
  });

  test('l’image descend après deux relevés concordants, et remonte après trois : un relevé isolé ne fait pas clignoter la netteté', () => {
    const once = stepTier(initialTierState(), 'low');
    expect(once.tier).toBe('high');
    const twice = stepTier(once, 'low');
    expect(twice.tier).toBe('low');
    const up1 = stepTier(twice, 'high');
    const up2 = stepTier(up1, 'high');
    expect(up2.tier).toBe('low');
    expect(stepTier(up2, 'high').tier).toBe('high');
  });

  test('un relevé contraire remet le compte à zéro', () => {
    const one = stepTier(initialTierState(), 'medium');
    const back = stepTier(one, 'high');
    expect(stepTier(back, 'medium').tier).toBe('high');
  });

  test('la haute définition va jusqu’à 2,5 Mb/s en 720p30, sans réduction de taille hors des paliers bas', () => {
    expect(TIER_ENCODING.high).toEqual({ active: true, maxBitrate: 2_500_000, scaleResolutionDownBy: 1, maxFramerate: 30 });
    expect(TIER_ENCODING.medium.scaleResolutionDownBy).toBe(1);
  });
});

describe('la route est relayée dès qu’un des deux candidats de la paire élue l’est, comme iOS (#20273)', () => {
  const pair: Entry = { type: 'candidate-pair', id: 'p', nominated: true, state: 'succeeded', localCandidateId: 'l', remoteCandidateId: 'r', currentRoundTripTime: 0.05 };
  const local = (candidateType: string): Entry => ({ type: 'local-candidate', id: 'l', candidateType });
  const remote = (candidateType: string): Entry => ({ type: 'remote-candidate', id: 'r', candidateType });
  const pathOf = (entries: readonly Entry[]) => readStats(report([pair, ...entries]), 0).path;

  test('le candidat DISTANT relayé suffit, même quand le local est un hôte', () => {
    expect(pathOf([local('host'), remote('relay')])).toBe('relay');
  });

  test('le candidat local relayé suffit, même quand le distant est un hôte', () => {
    expect(pathOf([local('relay'), remote('host')])).toBe('relay');
  });

  test('deux hôtes font une route directe', () => {
    expect(pathOf([local('host'), remote('host')])).toBe('direct');
  });

  test('le seul candidat distant résolu tranche la route', () => {
    expect(pathOf([remote('relay')])).toBe('relay');
    expect(pathOf([remote('srflx')])).toBe('direct');
  });

  test('un candidat trouvé SANS type ne compte pas, comme le compactMap d’iOS et d’Android', () => {
    expect(pathOf([{ type: 'local-candidate', id: 'l' }])).toBeNull();
    expect(pathOf([{ type: 'local-candidate', id: 'l' }, remote('srflx')])).toBe('direct');
  });

  test('aucun candidat résolu : la route est inconnue', () => {
    expect(pathOf([])).toBeNull();
    expect(pathOf([{ type: 'remote-candidate', id: 'autre', candidateType: 'relay' }])).toBeNull();
  });
});

describe('une estimation hors bornes et un RTT absent de la paire se lisent comme sur iOS et Android (#20348)', () => {
  const read = (entries: readonly Entry[]) => readStats(report(entries), 0);
  const elected = (fields: Entry = {}): Entry => ({ type: 'candidate-pair', id: 'CP1', nominated: true, state: 'succeeded', ...fields });

  test('une estimation au-delà de 2 147 483 647 b/s n’est pas une estimation', () => {
    expect(read([elected({ availableOutgoingBitrate: 2_147_483_648 })]).availableOutgoingBitrate).toBeNull();
  });

  test('une estimation à 2 147 483 647 b/s est gardée', () => {
    expect(read([elected({ availableOutgoingBitrate: 2_147_483_647 })]).availableOutgoingBitrate).toBe(2_147_483_647);
  });

  test('une estimation non finie, nulle ou négative n’est pas une estimation', () => {
    [Number.NaN, Number.POSITIVE_INFINITY, 0, -5].forEach((value) => expect(read([elected({ availableOutgoingBitrate: value })]).availableOutgoingBitrate).toBeNull());
  });

  test('sans RTT sur aucune paire, le RTT du pair (remote-inbound-rtp) se lit en ms', () => {
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: 0.12 }]).rtt).toBeCloseTo(120);
  });

  test('le RTT de la paire gagne sur celui du pair', () => {
    expect(read([elected({ currentRoundTripTime: 0.05 }), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: 0.4 }]).rtt).toBeCloseTo(50);
  });

  test('ni la paire ni le pair ne le disent : le RTT reste à 0', () => {
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio' }]).rtt).toBe(0);
  });

  test('le repli lit le premier remote-inbound-rtp de l’ordre des flux (audio d’abord, puis plus petit id), quel que soit l’ordre du relevé', () => {
    const video = { type: 'remote-inbound-rtp', id: 'RV', kind: 'video', roundTripTime: 0.3 };
    const audioB = { type: 'remote-inbound-rtp', id: 'RB', kind: 'audio', roundTripTime: 0.2 };
    const audioA = { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: 0.12 };
    expect(read([elected(), video, audioB, audioA]).rtt).toBeCloseTo(120);
    expect(read([audioA, audioB, video, elected()]).rtt).toBeCloseTo(120);
  });

  test('un RTT du pair non fini ou négatif est sauté au profit du suivant', () => {
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: Number.NaN }, { type: 'remote-inbound-rtp', id: 'RB', kind: 'audio', roundTripTime: 0.2 }]).rtt).toBeCloseTo(200);
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: -1 }, { type: 'remote-inbound-rtp', id: 'RB', kind: 'audio', roundTripTime: 0.2 }]).rtt).toBeCloseTo(200);
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: Number.POSITIVE_INFINITY }, { type: 'remote-inbound-rtp', id: 'RB', kind: 'audio', roundTripTime: 0.2 }]).rtt).toBeCloseTo(200);
  });

  test('un RTT du pair à 0 est une mesure : il arrête le repli, comme sur iOS et Android', () => {
    expect(read([elected(), { type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime: 0 }, { type: 'remote-inbound-rtp', id: 'RB', kind: 'audio', roundTripTime: 0.2 }]).rtt).toBe(0);
  });
});

describe('un RTT aberrant sur la paire élue cède au repli, comme sur iOS et Android (#20797)', () => {
  const read = (entries: readonly Entry[]) => readStats(report(entries), 0);
  const elected = (fields: Entry = {}): Entry => ({ type: 'candidate-pair', id: 'CP1', nominated: true, state: 'succeeded', ...fields });
  const other = (fields: Entry = {}): Entry => ({ type: 'candidate-pair', id: 'CP2', state: 'in-progress', ...fields });
  const peer = (roundTripTime: number): Entry => ({ type: 'remote-inbound-rtp', id: 'RA', kind: 'audio', roundTripTime });

  test('une paire élue à NaN cède à la paire suivante qui porte une valeur valide', () => {
    expect(read([elected({ currentRoundTripTime: Number.NaN }), other({ currentRoundTripTime: 0.09 }), peer(0.4)]).rtt).toBeCloseTo(90);
  });

  test('une paire élue négative, sans autre paire, cède au RTT du pair', () => {
    expect(read([elected({ currentRoundTripTime: -0.05 }), peer(0.12)]).rtt).toBeCloseTo(120);
  });

  test('une paire élue infinie cède au repli', () => {
    expect(read([elected({ currentRoundTripTime: Number.POSITIVE_INFINITY }), peer(0.12)]).rtt).toBeCloseTo(120);
    expect(read([elected({ currentRoundTripTime: Number.NEGATIVE_INFINITY }), other({ currentRoundTripTime: 0.07 })]).rtt).toBeCloseTo(70);
  });

  test('une paire suivante aberrante est sautée aussi, au profit du RTT du pair', () => {
    expect(read([elected({ currentRoundTripTime: Number.NaN }), other({ currentRoundTripTime: -1 }), peer(0.12)]).rtt).toBeCloseTo(120);
  });

  test('une paire élue à 0 est une mesure : le repli n’est pas consulté', () => {
    expect(read([elected({ currentRoundTripTime: 0 }), other({ currentRoundTripTime: 0.09 }), peer(0.4)]).rtt).toBe(0);
  });

  test('une valeur non numérique sur la paire élue reste ignorée', () => {
    expect(read([elected({ currentRoundTripTime: '0.05' }), peer(0.12)]).rtt).toBeCloseTo(120);
  });

  test('le repli parcourt TOUT electionOrder : une première paire aberrante cède à une paire valide plus loin, avant le pair', () => {
    const strong: Entry = { type: 'candidate-pair', id: 'CP3', state: 'in-progress', priority: 9, currentRoundTripTime: -1 };
    const weak: Entry = { type: 'candidate-pair', id: 'CP4', state: 'in-progress', priority: 1, currentRoundTripTime: 0.05 };
    expect(read([elected({ currentRoundTripTime: Number.NaN }), weak, strong, peer(0.4)]).rtt).toBeCloseTo(50);
  });

  test('un -0 sur la paire élue est une mesure nulle : le repli n’est pas consulté', () => {
    expect(read([elected({ currentRoundTripTime: -0 }), other({ currentRoundTripTime: 0.09 }), peer(0.4)]).rtt).toBe(0);
  });
});
