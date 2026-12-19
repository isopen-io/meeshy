import { describe, expect, test } from 'bun:test';

import { armHalfOpen, HALF_OPEN_GRACE_MS, RTP_REQUIRED_PACKETS, stepHalfOpen } from './call-half-open';

const armed = armHalfOpen({ at: 0, inbound: 100, outbound: 100 });

describe('la loi du lien muet (iOS evaluateHalfOpen)', () => {
  test('assez de paquets entrants : sain, même avant la grâce', () => {
    expect(stepHalfOpen(armed, { at: 1_000, inbound: 100 + RTP_REQUIRED_PACKETS, outbound: 150 }).outcome).toBe('healthy');
  });
  test('zéro entrant dans la grâce : on attend', () => {
    expect(stepHalfOpen(armed, { at: HALF_OPEN_GRACE_MS - 1, inbound: 100, outbound: 150 }).outcome).toBe('waiting');
  });
  test('zéro entrant après la grâce, j\'envoie : une relance, pas deux', () => {
    const first = stepHalfOpen(armed, { at: HALF_OPEN_GRACE_MS, inbound: 100, outbound: 150 });
    expect(first.outcome).toBe('heal');
    expect(stepHalfOpen(first.state, { at: HALF_OPEN_GRACE_MS + 2_000, inbound: 100, outbound: 200 }).outcome).toBe('waiting');
  });
  test('je n\'envoie rien non plus : condition métier, pas une panne', () => {
    expect(stepHalfOpen(armed, { at: 10_000, inbound: 100, outbound: 100 }).outcome).toBe('waiting');
  });
  test('l\'époque compte les deltas : le trafic d\'avant ne prouve rien', () => {
    expect(stepHalfOpen(armed, { at: 10_000, inbound: 102, outbound: 150 }).outcome).toBe('heal');
  });
  test('nouvelle époque : réarmé', () => {
    const spent = stepHalfOpen(armed, { at: 5_000, inbound: 100, outbound: 150 }).state;
    const next = armHalfOpen({ at: 20_000, inbound: 100, outbound: 150 });
    expect(spent.settled).toBe(true);
    expect(stepHalfOpen(next, { at: 25_000, inbound: 100, outbound: 200 }).outcome).toBe('heal');
  });
});
