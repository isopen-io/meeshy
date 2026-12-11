/**
 * « DISPO POUR UN APPEL » suit le MODE FANTÔME (#18743, #19203) : entrer ou sortir du fantôme global rejoue
 * toute l'audience du statut. Un échec se rapporte, jamais ne lève : le fantôme est déjà écrit.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

const rejeux: string[] = [];
const panne = { active: false };
jest.mock('../../../../services/callAvailability/callAvailabilityRelay', () => ({
  refreshCallAvailabilityAudience: async (_deps: unknown, userId: string) => {
    if (panne.active) throw new Error('cache down');
    rejeux.push(userId);
  },
}));
jest.mock('../../../../services/callAvailability/callAvailabilityDeps', () => ({
  ...(jest.requireActual('../../../../services/callAvailability/callAvailabilityDeps') as object),
  callAvailabilityRelayDepsOf: () => ({}),
}));
jest.mock('../../../../services/sharedLocation/locationGhost', () => ({ setLocationGhost: async (_p: unknown, _u: string, ghost: boolean) => ({ ghost, ghostAt: null }) }));
jest.mock('../../../../services/inactivityCheck/inactivityDeps', () => ({ refreshInactivityServedAfter: async () => undefined }));
jest.mock('../../../../services/motion/motionDeps', () => ({ refreshMotionAfterVeil: async () => undefined }));
jest.mock('../../../../services/bloodDistance/bloodDistanceDeps', () => ({ refreshBloodDistancesAroundOf: async () => undefined }));
jest.mock('../../../../services/bloodLocation/bloodProximityVeilRetraction', () => ({ retractProximityNoticesVeiledBy: async () => undefined }));

import { setLocationGhostAfter } from '../../../../services/sharedLocation/sharedLocationDeps';

const MOI = '6a00000000000000000000e1';

describe('le fantôme global rejoue « dispo pour un appel »', () => {
  it('à l’entrée comme à la sortie', async () => {
    rejeux.length = 0;
    const report = jest.fn();
    await setLocationGhostAfter({ prisma: {} as never, io: undefined, report }, MOI, true);
    await setLocationGhostAfter({ prisma: {} as never, io: undefined, report }, MOI, false);
    expect(rejeux).toEqual([MOI, MOI]);
    expect(report).not.toHaveBeenCalled();
  });

  it('un rejeu en panne se rapporte sans lever', async () => {
    panne.active = true;
    const report = jest.fn();
    await expect(setLocationGhostAfter({ prisma: {} as never, io: undefined, report }, MOI, true)).resolves.toEqual({ ghost: true, ghostAt: null });
    panne.active = false;
    expect(report).toHaveBeenCalledTimes(1);
  });
});
