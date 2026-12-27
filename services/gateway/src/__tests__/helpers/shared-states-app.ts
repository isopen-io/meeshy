/**
 * L'application de TÉMOIN des lectures groupées (#26659, #26646) : `/relations` et les modules `/me` des
 * états partagés, montés ensemble, avec une personne qui partage VRAIMENT les siens — chaque état est
 * déposé par la route de son émetteur, jamais écrit à la main dans le cache.
 */
import { jest } from '@jest/globals';
import { ACTIVITY_CONSENT_VERSION } from '@meeshy/shared/types/activity';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';
import meRoutesOfDeviceActivity from '../../routes/me/device-activity';
import meRoutesOfDeviceBattery from '../../routes/me/device-battery';
import meRoutesOfDeviceCall from '../../routes/me/device-call';
import meRoutesOfDeviceMotion from '../../routes/me/device-motion';
import meRoutesOfDeviceReachability from '../../routes/me/device-reachability';
import meRoutesOfDeviceSleep from '../../routes/me/device-sleep';
import meRoutesOfDeviceTimeZone from '../../routes/me/device-time-zone';
import meRoutesOfCallAvailability from '../../routes/me/call-availability';
import meRoutesOfLocationSettings from '../../routes/me/location-settings-read';
import meRoutesOfFall from '../../routes/me/health-fall';
import meRoutesOfUnwell from '../../routes/me/health-unwell';
import meRoutesOfSos from '../../routes/me/sos';
import meRoutesOfWellness from '../../routes/me/wellness';
import { relationsRoutes } from '../../routes/relations';
import { relationsLevelRoutes } from '../../routes/relations/level';
import { AUTRE, MOI, NOW, buildBringApp, type BringAppOptions, type BringTestApp } from './bring-app';

export const RELATIONS = '/api/v1/relations';
export const ME = '/api/v1/me';

const ME_MODULES = [
  meRoutesOfDeviceActivity,
  meRoutesOfDeviceBattery,
  meRoutesOfDeviceCall,
  meRoutesOfDeviceMotion,
  meRoutesOfDeviceReachability,
  meRoutesOfDeviceSleep,
  meRoutesOfDeviceTimeZone,
  meRoutesOfCallAvailability,
  meRoutesOfFall,
  meRoutesOfLocationSettings,
  meRoutesOfUnwell,
  meRoutesOfSos,
  meRoutesOfWellness,
];

const CONSENTED = new Date('2026-10-01T00:00:00.000Z');
const CONSENTS = {
  activitySharingConsentedAt: CONSENTED,
  activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION,
  fallAlertConsentedAt: CONSENTED,
  fallAlertConsentVersion: FALL_CONSENT_VERSION,
  sleepSharingConsentedAt: CONSENTED,
  sleepSharingConsentVersion: SLEEP_CONSENT_VERSION,
  unwellAlertConsentedAt: CONSENTED,
  unwellAlertConsentVersion: UNWELL_CONSENT_VERSION,
};

/** Ce que MOI accorde à AUTRE, personne par personne. */
export const EVERY_SHARE = { ownerId: MOI, otherId: AUTRE, bringBlockedAt: null, sleepShared: true, motionShared: true, batteryShared: true };

export type SharedStatesOptions = BringAppOptions & {
  /** MOI a-t-il donné ses accords globaux (activité, chute, sommeil, malaise) ? Oui par défaut. */
  readonly consented?: boolean;
  /** Des routes de plus, montées à côté. */
  readonly extra?: Parameters<typeof buildBringApp>[0];
};

export async function buildSharedStatesApp(options: SharedStatesOptions = {}): Promise<BringTestApp> {
  const app = await buildBringApp(async (fastify) => {
    await fastify.register(relationsRoutes, { prefix: RELATIONS });
    await fastify.register(relationsLevelRoutes, { prefix: RELATIONS });
    for (const module of ME_MODULES) await fastify.register(module, { prefix: ME });
    await options.extra?.(fastify);
  }, options);
  const matches = (value: unknown, condition: unknown): boolean =>
    condition !== null && typeof condition === 'object' && 'in' in condition ? (condition as { in: unknown[] }).in.includes(value) : value === condition;
  app.prisma.userSession = { findMany: jest.fn(async () => []) };
  app.prisma.pairInteractionDay = { findMany: jest.fn(async () => []) };
  app.prisma.conversation = { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) };
  app.prisma.relationFeatureSetting.findMany = jest.fn(async (args: { where: Record<string, unknown> }) =>
    [...app.reglages.values()].filter((row) => Object.entries(args.where).every(([column, condition]) => matches(row[column], condition))));
  app.prisma.relationFeatureSetting.findFirst = jest.fn(async (args: { where: { ownerId: string; otherId: string } }) =>
    app.reglages.get(`${args.where.ownerId}:${args.where.otherId}`) ?? null);
  app.prisma.user.update = jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
    const user = app.users.get(args.where.id)!;
    Object.assign(user, args.data);
    return user;
  });
  if (options.consented !== false) Object.assign(app.users.get(MOI)!, CONSENTS);
  return app;
}

const ago = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** MOI partage ses états, chacun par la route de son émetteur ; ce que la loi refuse se refuse ici aussi. */
export async function shareEveryState(app: BringTestApp): Promise<void> {
  await app.call('POST', `${ME}/device/sleep`, { state: 'asleep', since: ago(43), source: 'manual' }, MOI);
  await app.call('POST', `${ME}/device/activity`, { day: NOW.toISOString().slice(0, 10), steps: 6_432, distanceMeters: 4_249, timezone: 'UTC' }, MOI);
  await app.call('POST', `${ME}/device/battery`, { level: 7, charging: false, lowPower: false, measuredAt: NOW.toISOString(), deviceLabel: 'iPhone' }, MOI);
  await app.call('PUT', `${ME}/device/time-zone`, { timeZone: 'Europe/Paris' }, MOI);
  await app.call('PUT', `${ME}/call-availability`, { until: 'hour', timezone: 'Europe/Paris' }, MOI);
  await app.call('POST', `${ME}/health/fall`, { detectedAt: ago(3) }, MOI);
  await app.call('POST', `${ME}/health/unwell`, { state: 'unwell' }, MOI);
  await app.call('POST', `${ME}/sos`, { battery: { level: 18, charging: false } }, MOI);
}
