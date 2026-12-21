import { describe, expect, test } from 'bun:test';
import { CALL_HEARTBEAT_INTERVAL_MS, CALL_OFFER_TIMEOUT_MS, CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';

import {
  CONNECTING_FAIL_MS,
  CONNECTING_RESTART_MS,
  initialConnectWatch,
  RESUMING_CONNECTING_FAIL_MS,
  OFFER_TIMEOUT_MS,
  stepConnectWatch,
  type ConnectVerdict,
  type ConnectWatchPhase,
  type ConnectWatchState,
} from './call-connect-watch';

/** Rejoue le guet toutes les 2 s, de `from` à `to` (ms depuis l'entrée), et rend les verdicts non muets. */
const run = (options: { readonly phase?: ConnectWatchPhase; readonly awaitingOffer?: boolean; readonly failAfterMs?: number; readonly until: number; readonly state?: ConnectWatchState }) => {
  let state = options.state ?? initialConnectWatch();
  const verdicts: Array<{ at: number; verdict: ConnectVerdict }> = [];
  for (let at = 0; at <= options.until; at += 2_000) {
    const step = stepConnectWatch(state, { at, phase: options.phase ?? 'connecting', awaitingOffer: options.awaitingOffer ?? false, ...(options.failAfterMs === undefined ? {} : { failAfterMs: options.failAfterMs }) });
    state = step.state;
    if (step.verdict !== 'wait') verdicts.push({ at, verdict: step.verdict });
  }
  return { state, verdicts };
};

describe('le guet de « Connexion… » (#24459, CallReliabilityPolicy.evaluateConnecting)', () => {
  test('les seuils sont ceux d\'iOS', () => {
    expect([CONNECTING_RESTART_MS, CONNECTING_FAIL_MS, OFFER_TIMEOUT_MS]).toEqual([12_000, 25_000, 30_000]);
  });

  test('les littéraux du chunk à part sont les règles d\'appel partagées (`CallRules` iOS) : aucune valeur ne s\'importe du chunk du moteur', () => {
    expect(OFFER_TIMEOUT_MS).toBe(CALL_OFFER_TIMEOUT_MS);
    expect(RESUMING_CONNECTING_FAIL_MS).toBe(CALL_REJOIN_GRACE_MS + CALL_HEARTBEAT_INTERVAL_MS);
  });

  test('connexion à 8 s : rien ne bouge', () => {
    expect(run({ until: 8_000 }).verdicts).toEqual([]);
  });

  test('à 12 s : UNE relance ICE, pas deux', () => {
    expect(run({ until: 24_000 }).verdicts).toEqual([{ at: 12_000, verdict: 'restart-ice' }]);
  });

  test('à 25 s : l\'échec est dit (au premier tick qui l\'atteint, 26 s)', () => {
    expect(run({ until: 26_000 }).verdicts).toEqual([{ at: 12_000, verdict: 'restart-ice' }, { at: 26_000, verdict: 'fail-connect' }]);
  });

  test('le premier tick à 25 s ou plus rend l\'échec, sans relance préalable manquée', () => {
    const step = stepConnectWatch({ connectingSince: 0, offerSince: null, restarted: true }, { at: 25_000, phase: 'connecting', awaitingOffer: false });
    expect(step.verdict).toBe('fail-connect');
  });

  test('l\'échec prime la relance quand les deux seuils sont dépassés d\'un coup', () => {
    const step = stepConnectWatch({ connectingSince: 0, offerSince: null, restarted: false }, { at: 26_000, phase: 'connecting', awaitingOffer: false });
    expect(step.verdict).toBe('fail-connect');
  });

  test('une reprise attend la grâce du serveur plus un battement (iOS `connectingFailBudget`) : relance à 12 s, échec à 70 s', () => {
    expect(RESUMING_CONNECTING_FAIL_MS).toBe(70_000);
    expect(run({ failAfterMs: RESUMING_CONNECTING_FAIL_MS, until: 68_000 }).verdicts).toEqual([{ at: 12_000, verdict: 'restart-ice' }]);
    expect(run({ failAfterMs: RESUMING_CONNECTING_FAIL_MS, until: 70_000 }).verdicts.at(-1)).toEqual({ at: 70_000, verdict: 'fail-connect' });
  });

  test('offre jamais venue : fin à 30 s, l\'horloge ICE ne court pas', () => {
    const { verdicts, state } = run({ awaitingOffer: true, until: 30_000 });
    expect(verdicts).toEqual([{ at: 30_000, verdict: 'fail-offer' }]);
    expect(state.connectingSince).toBeNull();
  });

  test('offre attendue à 29 s : pas encore', () => {
    expect(run({ awaitingOffer: true, until: 28_000 }).verdicts).toEqual([]);
  });

  test('l\'offre arrive à 20 s : l\'horloge ICE repart de zéro à cet instant', () => {
    const waited = run({ awaitingOffer: true, until: 20_000 });
    const step = stepConnectWatch(waited.state, { at: 22_000, phase: 'connecting', awaitingOffer: false });
    expect(step.state).toEqual({ connectingSince: 22_000, offerSince: null, restarted: false });
    expect(step.verdict).toBe('wait');
  });

  test('l\'appelé qui sonne (idle) n\'est pas guetté', () => {
    expect(run({ phase: 'idle', awaitingOffer: true, until: 120_000 }).verdicts).toEqual([]);
  });

  test('connecté remet tout à zéro, relance dépensée comprise', () => {
    const spent = run({ until: 14_000 }).state;
    expect(spent.restarted).toBe(true);
    expect(stepConnectWatch(spent, { at: 16_000, phase: 'reset', awaitingOffer: false }).state).toEqual(initialConnectWatch());
  });

  test('une reprise (idle) abandonne les horloges mais la relance dépensée reste dépensée', () => {
    const spent = run({ until: 14_000 }).state;
    expect(stepConnectWatch(spent, { at: 16_000, phase: 'idle', awaitingOffer: false }).state).toEqual({ connectingSince: null, offerSince: null, restarted: true });
  });
});
