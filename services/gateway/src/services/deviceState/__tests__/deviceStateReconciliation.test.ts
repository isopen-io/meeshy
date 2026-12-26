/**
 * Un compte qui perd ses accès solde TOUS ses états de téléphone : à la fin de l'accord d'équipe (`revokeTeamSharesOf`)
 * comme à la sortie du compte (`prepareAccountExit`), chacun par SON relais, dans l'ordre de `deviceStateRelaysOf`,
 * sans que l'échec de l'un prive les suivants.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

type Call = { readonly step: string; readonly relay: unknown; readonly userId: string; readonly formerEmitters: unknown };

const mockCalls: Call[] = [];
const mockFailing = new Set<string>();
const mockRunning = { now: 0, most: 0 };

const mockStep = (step: string) => async (relay: unknown, userId: string, options?: { readonly formerEmitters?: unknown }): Promise<void> => {
  mockCalls.push({ step, relay, userId, formerEmitters: options?.formerEmitters });
  mockRunning.now += 1;
  mockRunning.most = Math.max(mockRunning.most, mockRunning.now);
  await new Promise((resolve) => setImmediate(resolve));
  mockRunning.now -= 1;
  if (mockFailing.has(step)) throw new Error(step);
};

const recording = (module: string, steps: Readonly<Record<string, string>>) => ({
  ...jest.requireActual<Record<string, unknown>>(module),
  ...Object.fromEntries(Object.entries(steps).map(([name, step]) => [name, mockStep(step)])),
});

jest.mock('../../battery/batteryRelay', () => recording('../../battery/batteryRelay', { reconcileBatteryOfAccount: 'battery', forgetBatteryOf: 'forget:battery' }));
jest.mock('../../phoneReachability/phoneReachabilityRelay', () => recording('../../phoneReachability/phoneReachabilityRelay', { reconcilePhoneReachabilityOfAccount: 'phoneReachability', forgetPhoneReachabilityOf: 'forget:phoneReachability' }));
jest.mock('../../inactivityCheck/inactivityRelay', () => recording('../../inactivityCheck/inactivityRelay', { reconcileInactivityOfAccount: 'inactivity' }));
jest.mock('../../phoneCall/phoneCallRelay', () => recording('../../phoneCall/phoneCallRelay', { reconcilePhoneCallOfAccount: 'phoneCall' }));
jest.mock('../../fallDetection/fallRelay', () => recording('../../fallDetection/fallRelay', { reconcileFallOfAccount: 'fall' }));
jest.mock('../../localTime/localTimeRelay', () => recording('../../localTime/localTimeRelay', { reconcileLocalTimeOfAccount: 'localTime' }));
jest.mock('../../sleep/sleepRelay', () => recording('../../sleep/sleepRelay', { reconcileSleepOfAccount: 'sleep' }));
jest.mock('../../motion/motionRelay', () => recording('../../motion/motionRelay', { reconcileMotionOfAccount: 'motion' }));
jest.mock('../../bloodDistance/bloodDistanceRelay', () => recording('../../bloodDistance/bloodDistanceRelay', { reconcileBloodDistancesOfAccount: 'bloodDistance' }));
jest.mock('../../unwell/unwellRelay', () => recording('../../unwell/unwellRelay', { reconcileUnwellOfAccount: 'unwell' }));
jest.mock('../../activity/activityRelay', () => recording('../../activity/activityRelay', { reconcileActivityOfAccount: 'activity' }));
jest.mock('../../callAvailability/callAvailabilityRelay', () => recording('../../callAvailability/callAvailabilityRelay', { reconcileCallAvailabilityOfAccount: 'callAvailability', forgetCallAvailabilityOf: 'forget:callAvailability' }));
jest.mock('../../locationAsk/locationKnownStore', () => recording('../../locationAsk/locationKnownStore', { forgetKnownPositionsOf: 'forget:locationKnown' }));
jest.mock('../../nowPlaying/nowPlayingRelay', () => recording('../../nowPlaying/nowPlayingRelay', { hasNowPlaying: 'listening', captureNowPlayingAudience: 'audience', clearNowPlayingFor: 'nowPlaying' }));
jest.mock('../../relations/ritualShareWithdrawal', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../relations/ritualShareWithdrawal'),
  withdrawSharesTheLinkDoesNotOpen: async () => [],
}));

import { deviceStateRelaysOf } from '../deviceStateRelays';
import { prepareAccountExit, type AccountExitDeps } from '../../relations/accountExitLive';
import { revokeTeamSharesOf } from '../../relations/teamShareGrant';

const USER = '507f1f77bcf86cd799439011';
const NOW = new Date('2026-12-26T00:00:00.000Z');
/** Les états dont le volet lecteur lit l'énumération partagée des émetteurs possibles (#20973). */
const READING_FORMER_EMITTERS = ['battery', 'phoneReachability', 'inactivity', 'phoneCall', 'fall', 'unwell', 'activity'];
const REQUIRED_AT_EXIT = ['battery', 'phoneReachability', 'inactivity', 'phoneCall', 'fall'];

const prisma = { user: { findUnique: async () => null } } as never;
const STATES = Object.keys(deviceStateRelaysOf({ prisma, io: undefined }));
const relaysFor = (states: readonly string[]) => Object.fromEntries(states.map((state) => [state, { relayOf: state, prisma }]));
const formerEmitters = async () => [];

const expected = (states: readonly string[]): readonly Call[] =>
  states.map((state) => ({
    step: state,
    relay: { relayOf: state, prisma },
    userId: USER,
    formerEmitters: READING_FORMER_EMITTERS.includes(state) ? formerEmitters : undefined,
  }));

const revoke = (states: readonly string[]) =>
  revokeTeamSharesOf(prisma, { userId: USER, now: NOW, formerEmitters, ...relaysFor(states) } as Parameters<typeof revokeTeamSharesOf>[1]);

async function leave(states: readonly string[], forget: boolean): Promise<readonly string[]> {
  const reported: string[] = [];
  const deps = {
    ...relaysFor(states),
    nowPlaying: {},
    locationKnown: {},
    report: (error: unknown) => reported.push((error as Error).message),
  } as unknown as AccountExitDeps;
  const finish = await prepareAccountExit(deps, USER);
  mockCalls.length = 0;
  await finish({ forget, formerEmitters });
  return reported;
}

const steps = (): readonly string[] => mockCalls.map((call) => call.step);

beforeEach(() => {
  mockCalls.length = 0;
  mockFailing.clear();
  mockRunning.now = 0;
  mockRunning.most = 0;
});

describe('la fin de l’accord d’équipe', () => {
  it('chaque état se solde par son relais, dans l’ordre, avec la même énumération d’émetteurs', async () => {
    await revoke(STATES);
    expect(mockCalls).toEqual(expected(STATES));
  });

  it('un état sans relais ne se solde pas', async () => {
    await revoke(['sleep']);
    expect(mockCalls).toEqual(expected(['sleep']));
  });

  it('un échec n’en prive aucun, et le premier dans l’ordre remonte', async () => {
    mockFailing.add('callAvailability').add('inactivity');
    await expect(revoke(STATES)).rejects.toThrow('inactivity');
    expect(steps()).toEqual(STATES);
  });
});

describe('la sortie d’un compte', () => {
  it('chaque état se solde par son relais, l’un après l’autre, après l’écoute', async () => {
    expect(await leave(STATES, false)).toEqual([]);
    expect(steps()[0]).toBe('nowPlaying');
    expect(mockCalls.slice(1)).toEqual(expected(STATES));
    expect(mockRunning.most).toBe(1);
  });

  it('seuls les états dont le relais est remis se soldent', async () => {
    await leave(REQUIRED_AT_EXIT, false);
    expect(mockCalls.slice(1)).toEqual(expected(REQUIRED_AT_EXIT));
  });

  it('chaque échec se rapporte, et aucun n’arrête les suivants', async () => {
    STATES.forEach((state) => mockFailing.add(state));
    expect(await leave(STATES, false)).toEqual(STATES);
    expect(steps().slice(1)).toEqual(STATES);
  });

  it('un départ définitif oublie ensuite ce qui reste rangé', async () => {
    await leave(STATES, true);
    expect(steps().slice(1 + STATES.length)).toEqual(['forget:battery', 'forget:callAvailability', 'forget:locationKnown', 'forget:phoneReachability']);
  });

  it('l’injoignabilité mal soldée garde son registre, pour le balayage', async () => {
    mockFailing.add('phoneReachability');
    expect(await leave(STATES, true)).toEqual(['phoneReachability']);
    expect(steps().slice(1 + STATES.length)).toEqual(['forget:battery', 'forget:callAvailability', 'forget:locationKnown']);
  });
});
