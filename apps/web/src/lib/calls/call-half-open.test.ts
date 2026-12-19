import { describe, expect, test } from 'bun:test';

import { HALF_OPEN_GRACE_MS, INITIAL_HALF_OPEN, RTP_REQUIRED_PACKETS, stepHalfOpen, type HalfOpenSample, type HalfOpenState } from './call-half-open';

const sample = (overrides: Partial<HalfOpenSample> = {}): HalfOpenSample => ({ at: 0, inbound: 100, outbound: 100, connected: true, peerSilent: false, ...overrides });

const armed: HalfOpenState = stepHalfOpen(INITIAL_HALF_OPEN, sample()).state;

const run = (from: HalfOpenState, samples: readonly HalfOpenSample[]) =>
  samples.reduce<{ readonly state: HalfOpenState; readonly outcomes: readonly string[] }>(
    (acc, next) => {
      const step = stepHalfOpen(acc.state, next);
      return { state: step.state, outcomes: [...acc.outcomes, step.outcome] };
    },
    { state: from, outcomes: [] },
  );

describe('la loi du lien muet (iOS HalfOpenMonitorState + evaluateHalfOpen)', () => {
  test('assez de paquets entrants : sain, même avant la grâce', () => {
    expect(stepHalfOpen(armed, sample({ at: 1_000, inbound: 100 + RTP_REQUIRED_PACKETS, outbound: 150 })).outcome).toBe('healthy');
  });

  test('zéro entrant dans la grâce : on attend', () => {
    expect(stepHalfOpen(armed, sample({ at: HALF_OPEN_GRACE_MS - 1, outbound: 150 })).outcome).toBe('waiting');
  });

  test('zéro entrant après la grâce, j\'envoie : une relance, pas deux', () => {
    const { outcomes } = run(armed, [sample({ at: HALF_OPEN_GRACE_MS, outbound: 150 }), sample({ at: HALF_OPEN_GRACE_MS + 2_000, outbound: 200 })]);
    expect(outcomes).toEqual(['heal', 'waiting']);
  });

  test('je n\'envoie rien non plus : condition métier, pas une panne', () => {
    expect(stepHalfOpen(armed, sample({ at: 10_000 })).outcome).toBe('waiting');
  });

  test('l\'époque compte les deltas : le trafic d\'avant ne prouve rien', () => {
    expect(stepHalfOpen(armed, sample({ at: 10_000, inbound: 102, outbound: 150 })).outcome).toBe('heal');
  });

  test('le pair a déclaré micro et caméra coupés : son silence n\'est pas une panne, la grâce repart quand il revient', () => {
    const silent = run(armed, [sample({ at: 6_000, outbound: 150, peerSilent: true }), sample({ at: 8_000, outbound: 200, peerSilent: true })]);
    expect(silent.outcomes).toEqual(['waiting', 'waiting']);
    const back = run(silent.state, [sample({ at: 10_000, outbound: 250 }), sample({ at: 8_000 + HALF_OPEN_GRACE_MS, outbound: 300 })]);
    expect(back.outcomes).toEqual(['waiting', 'heal']);
  });

  test('nouvelle époque : réarmé — un lien sain s\'y reconnaît sur les seuls paquets de l\'époque', () => {
    const { outcomes } = run(armed, [
      sample({ at: 2_000, inbound: 110, outbound: 150 }),
      sample({ at: 4_000, inbound: 110, outbound: 200, connected: false }),
      sample({ at: 6_000, inbound: 112, outbound: 250 }),
      sample({ at: 8_000, inbound: 112 + RTP_REQUIRED_PACKETS, outbound: 300 }),
    ]);
    expect(outcomes).toEqual(['healthy', 'waiting', 'waiting', 'healthy']);
  });

  test('nouvelle époque : la relance reste dépensée — un pair qui n\'émet jamais ne boucle pas relance → reprise → relance (iOS #8270)', () => {
    const { outcomes, state } = run(armed, [
      sample({ at: HALF_OPEN_GRACE_MS, outbound: 150 }),
      sample({ at: 6_000, outbound: 200, connected: false }),
      sample({ at: 8_000, outbound: 250 }),
      sample({ at: 8_000 + HALF_OPEN_GRACE_MS, outbound: 300 }),
      sample({ at: 20_000, outbound: 400 }),
    ]);
    expect(outcomes).toEqual(['heal', 'waiting', 'waiting', 'waiting', 'waiting']);
    expect(stepHalfOpen(state, sample({ at: 22_000, inbound: 100 + RTP_REQUIRED_PACKETS, outbound: 450 })).outcome).toBe('healthy');
  });
});
