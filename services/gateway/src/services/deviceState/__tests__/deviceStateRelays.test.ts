/**
 * Un geste rejoue TOUS les états du téléphone de la paire, et l'échec de l'un n'arrête ni le geste ni les suivants.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockCalls: { readonly state: string; readonly before: unknown }[] = [];

const failing = (module: string, name: string, state: string) => ({
  ...jest.requireActual<Record<string, unknown>>(module),
  [name]: async (_deps: unknown, params: { readonly before?: unknown }) => {
    mockCalls.push({ state, before: params.before });
    throw new Error(state);
  },
});

jest.mock('../../battery/batteryRelay', () => failing('../../battery/batteryRelay', 'refreshBatteryBetween', 'battery'));
jest.mock('../../phoneReachability/phoneReachabilityRelay', () => failing('../../phoneReachability/phoneReachabilityRelay', 'refreshPhoneReachabilityBetween', 'phoneReachability'));
jest.mock('../../inactivityCheck/inactivityRelay', () => failing('../../inactivityCheck/inactivityRelay', 'refreshInactivityBetween', 'inactivity'));
jest.mock('../../phoneCall/phoneCallRelay', () => failing('../../phoneCall/phoneCallRelay', 'refreshPhoneCallBetween', 'phoneCall'));
jest.mock('../../fallDetection/fallRelay', () => failing('../../fallDetection/fallRelay', 'refreshFallBetween', 'fall'));
jest.mock('../../localTime/localTimeRelay', () => failing('../../localTime/localTimeRelay', 'refreshLocalTimeBetween', 'localTime'));
jest.mock('../../sleep/sleepRelay', () => failing('../../sleep/sleepRelay', 'refreshSleepBetween', 'sleep'));
jest.mock('../../motion/motionRelay', () => failing('../../motion/motionRelay', 'refreshMotionBetween', 'motion'));
jest.mock('../../bloodDistance/bloodDistanceRelay', () => failing('../../bloodDistance/bloodDistanceRelay', 'refreshBloodDistanceBetween', 'bloodDistance'));
jest.mock('../../unwell/unwellRelay', () => failing('../../unwell/unwellRelay', 'refreshUnwellBetween', 'unwell'));
jest.mock('../../activity/activityRelay', () => failing('../../activity/activityRelay', 'refreshActivityBetween', 'activity'));
jest.mock('../../callAvailability/callAvailabilityRelay', () => failing('../../callAvailability/callAvailabilityRelay', 'refreshCallAvailabilityBetween', 'callAvailability'));

import { captureDeviceStateBefore, deviceStateRelaysOf, refreshDeviceStateAfter } from '../deviceStateRelays';

const PAIR = { userA: '507f1f77bcf86cd799439011', userB: '507f1f77bcf86cd799439012' };

const unreachable = new Proxy({}, {
  get: () => new Proxy({}, { get: () => async () => { throw new Error('base injoignable'); } }),
}) as never;

const paramsReporting = (reported: unknown[]) => ({ prisma: unreachable, io: undefined, report: (error: unknown) => { reported.push(error); } });

describe('l’état du téléphone d’une paire', () => {
  beforeEach(() => { mockCalls.length = 0; });

  it('chaque état se rejoue, même quand tous échouent, et chaque échec se rapporte', async () => {
    const reported: unknown[] = [];
    const params = paramsReporting(reported);
    await expect(refreshDeviceStateAfter(params, PAIR)).resolves.toBeUndefined();
    const states = Object.keys(deviceStateRelaysOf(params));
    expect(mockCalls.map((call) => call.state)).toEqual(states);
    expect(reported.map((error) => (error as Error).message)).toEqual(states);
  });

  it('chaque projection ne reçoit que ce que la paire voyait d’ELLE', async () => {
    await refreshDeviceStateAfter(paramsReporting([]), { ...PAIR, before: new Map([['a>b', true], ['phone:a>b', false]]) });
    expect(mockCalls.slice(0, 2)).toEqual([
      { state: 'battery', before: new Map([['a>b', true]]) },
      { state: 'phoneReachability', before: new Map([['a>b', false]]) },
    ]);
  });

  it('une capture ratée est vide et se rapporte : le geste continue sans l’avant', async () => {
    const reported: unknown[] = [];
    expect([...(await captureDeviceStateBefore(paramsReporting(reported), PAIR))]).toEqual([]);
    expect(reported).not.toHaveLength(0);
  });
});
