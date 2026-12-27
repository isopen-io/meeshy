/**
 * LE BALAYAGE DES ALERTES DE SANTÉ (#26472) — une passe à la fois dans la flotte, et l'échec d'une famille (chute,
 * « je ne me sens pas bien ») ne retient jamais l'autre.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { runAlertResendSweep } from '../../../socketio/handlers/AlertResendHandler';
import { reportFall } from '../../../services/fallDetection/fallRelay';
import type { UnwellRelayDeps } from '../../../services/unwell/unwellRelay';
import { PERSONNE, SANG, monde } from '../services/fallDetection/fallWorld';

const unwellEnPanne = (deps: ReturnType<typeof monde>['deps']): UnwellRelayDeps => ({
  prisma: deps.prisma,
  cache: { ...deps.cache, members: () => Promise.reject(new Error('registre illisible')) },
  io: deps.io,
  now: deps.now,
  inConversation: async () => new Set<string>(),
  push: async () => true,
});

describe('le balayage des alertes de santé', () => {
  it('la chute repart même quand le registre de l’autre famille ne se lit pas ; l’erreur reste dite', async () => {
    const m = monde();
    m.nonLivreA(SANG);
    await reportFall(m.deps, { userId: PERSONNE, detectedAt: new Date(m.deps.now()).toISOString() });
    m.livreA(SANG);
    m.avancer(30_000);
    await expect(runAlertResendSweep({ fall: m.deps, unwell: unwellEnPanne(m.deps) })).rejects.toThrow('registre illisible');
    expect(m.poussesA(SANG)).toEqual(['detected', 'detected']);
  });

  it('une passe tenue par une autre passerelle ne fait rien', async () => {
    const m = monde();
    const relais = { fall: m.deps, unwell: { ...unwellEnPanne(m.deps), cache: m.deps.cache } };
    expect(await runAlertResendSweep(relais)).toBe(0);
    expect(await runAlertResendSweep(relais)).toBeNull();
  });
});
