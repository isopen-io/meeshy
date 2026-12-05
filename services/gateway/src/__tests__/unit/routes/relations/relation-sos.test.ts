/**
 * LE SOS par REST (#14148, #21115) — le déclenchement, la position en direct, l'accusé du Sang, la fin
 * protégée par le code d'annulation, les réglages et le rattrapage. Chaque réponse traverse le VRAI
 * sérialiseur : un champ servi est un champ déclaré, et rien d'autre ne sort (ni le haché du code, ni
 * l'identité des autres lecteurs).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../../../socketio/handlers/SosHandler', () => ({ ensureSosSweep: () => undefined }));

const cache = new Map<string, string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => { cache.set(key, value); },
    setnx: async (key: string, value: string) => {
      if (cache.has(key)) return false;
      cache.set(key, value);
      return true;
    },
    del: async (key: string) => { cache.delete(key); },
    keys: async () => [...cache.keys()],
  }),
}));

const pushes: Array<{ userId: string; payload: { title: string; body: string; data?: Record<string, string> } }> = [];
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({
    sendToUser: async (options: { userId: string; payload: { title: string; body: string } }) => {
      pushes.push(options);
      return [{ success: true }];
    },
  }),
}));

import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { relationsRoutes } from '../../../../routes/relations';
import sosMeRoutes from '../../../../routes/me/sos';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, TIERS, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('BLOOD', 'BLOOD')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
    await a.register(sosMeRoutes, { prefix: '/api/v1/me' });
  }, options);

function avecDoubles(app: BringTestApp) {
  app.prisma.user.update = jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
    const user = app.users.get(args.where.id)!;
    Object.assign(user, args.data);
    return user;
  });
  return app;
}

const POSITION = { latitude: 48.85, longitude: 2.35, accuracy: 10, recordedAt: NOW.toISOString() };

beforeEach(() => { cache.clear(); pushes.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('le déclenchement', () => {
  it('le Sang reçoit l’état champ par champ et l’alerte qui sonne ; le rattrapage le sert', async () => {
    const app = avecDoubles(await appli());
    const sos = await app.call('POST', '/api/v1/me/sos', { position: POSITION, battery: { level: 18, charging: false } }, MOI);
    const tous = await app.call('GET', '/api/v1/relations/sos', undefined, AUTRE);
    const mien = await app.call('GET', '/api/v1/me/sos', undefined, MOI);
    await app.close();
    const etat = {
      userId: MOI,
      startedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 60 * 60_000).toISOString(),
      discreet: false,
      via: 'blood',
      position: POSITION,
      battery: { level: 18, charging: false },
      seenCount: 0,
      comingCount: 0,
      myAck: null,
      escalated: false,
    };
    expect(sos.status).toBe(200);
    expect(sos.body.data.reached).toBe(1);
    expect(tous.body.data).toEqual({ items: [etat] });
    expect(mien.body.data.state).toMatchObject({ startedAt: NOW.toISOString(), acks: [], escalated: false });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.SOS_STARTED, payload: { userId: MOI, state: etat } });
    expect(pushes.map((p) => [p.userId, p.payload.data?.type])).toEqual([[AUTRE, 'sos_alert']]);
  });

  it('un champ inconnu dans le déclenchement : 400, rien ne part', async () => {
    const app = avecDoubles(await appli());
    const refus = await app.call('POST', '/api/v1/me/sos', { message: 'au secours' }, MOI);
    await app.close();
    expect(refus.status).toBe(400);
    expect(pushes).toEqual([]);
  });

  it('un Proche ne reçoit pas le SOS direct, ni ne peut l’accuser', async () => {
    const app = avecDoubles(await appli({ liens: [lien('CLOSE', 'CLOSE')] }));
    await app.call('POST', '/api/v1/me/sos', {}, MOI);
    const tous = await app.call('GET', '/api/v1/relations/sos', undefined, AUTRE);
    const accuse = await app.call('POST', `/api/v1/relations/${MOI}/sos/ack`, { kind: 'seen' }, AUTRE);
    await app.close();
    expect(tous.body.data).toEqual({ items: [] });
    expect(accuse.status).toBe(404);
    expect(pushes).toEqual([]);
  });
});

describe('l’accusé et la fin', () => {
  it('le Sang accuse ; la personne voit qui ; la fin sans code passe et prévient le Sang', async () => {
    const app = avecDoubles(await appli());
    await app.call('POST', '/api/v1/me/sos', {}, MOI);
    const accuse = await app.call('POST', `/api/v1/relations/${MOI}/sos/ack`, { kind: 'coming' }, AUTRE);
    const mien = await app.call('GET', '/api/v1/me/sos', undefined, MOI);
    const fin = await app.call('POST', '/api/v1/me/sos/end', {}, MOI);
    await app.close();
    expect(accuse.body).toEqual({ success: true, data: { recorded: true } });
    expect(mien.body.data.state.acks).toEqual([{ userId: AUTRE, kind: 'coming', at: NOW.toISOString() }]);
    expect(app.emissions).toContainEqual({ room: ROOMS.user(MOI), event: SERVER_EVENTS.SOS_ACK_RECEIVED, payload: { userId: AUTRE, kind: 'coming', at: NOW.toISOString() } });
    expect(fin.body).toEqual({ success: true, data: { ended: true } });
    expect(app.emissions).toContainEqual({ room: ROOMS.user(AUTRE), event: SERVER_EVENTS.SOS_ENDED, payload: { userId: MOI, reason: 'ended', startedAt: NOW.toISOString() } });
  });

  it('avec un code réglé : sans lui 403, faux 403, juste la fin passe ; le haché ne sort jamais', async () => {
    const app = avecDoubles(await appli());
    const regle = await app.call('PUT', '/api/v1/me/sos/settings', { cancelCode: '246824', escalationUserIds: [TIERS] }, MOI);
    await app.call('POST', '/api/v1/me/sos', {}, MOI);
    const sans = await app.call('POST', '/api/v1/me/sos/end', {}, MOI);
    const faux = await app.call('POST', '/api/v1/me/sos/end', { code: '135713' }, MOI);
    const juste = await app.call('POST', '/api/v1/me/sos/end', { code: '246824' }, MOI);
    const lu = await app.call('GET', '/api/v1/me/sos/settings', undefined, MOI);
    await app.close();
    expect(regle.body.data).toEqual({ escalationUserIds: [TIERS], hasCancelCode: true });
    expect([sans.status, sans.body.code]).toEqual([403, 'SOS_CODE_REQUIRED']);
    expect([faux.status, faux.body.code]).toEqual([403, 'SOS_CODE_INVALID']);
    expect(juste.body.data).toEqual({ ended: true });
    expect(lu.body.data).toEqual({ escalationUserIds: [TIERS], hasCancelCode: true });
    expect(JSON.stringify([regle.body, lu.body])).not.toContain('$2');
  });

  it('le code réglé ne se retire pas sans lui, ni du tout pendant un SOS : la fin reste protégée', async () => {
    const app = avecDoubles(await appli());
    await app.call('PUT', '/api/v1/me/sos/settings', { cancelCode: '246824' }, MOI);
    const retraitSansCode = await app.call('PUT', '/api/v1/me/sos/settings', { cancelCode: null }, MOI);
    await app.call('POST', '/api/v1/me/sos', {}, MOI);
    const retraitPendant = await app.call('PUT', '/api/v1/me/sos/settings', { cancelCode: null, currentCode: '246824' }, MOI);
    const fin = await app.call('POST', '/api/v1/me/sos/end', {}, MOI);
    await app.close();
    expect([retraitSansCode.status, retraitSansCode.body.code]).toEqual([403, 'SOS_CODE_REQUIRED']);
    expect([retraitPendant.status, retraitPendant.body.code]).toEqual([409, 'SOS_LIVE']);
    expect([fin.status, fin.body.code]).toEqual([403, 'SOS_CODE_REQUIRED']);
  });

  it('la position en direct part au Sang pendant le SOS, et n’est pas gardée sans SOS', async () => {
    const app = avecDoubles(await appli());
    const avant = await app.call('POST', '/api/v1/me/sos/position', { position: POSITION }, MOI);
    await app.call('POST', '/api/v1/me/sos', {}, MOI);
    const pendant = await app.call('POST', '/api/v1/me/sos/position', { position: POSITION }, MOI);
    await app.close();
    expect(avant.body.data).toEqual({ active: false });
    expect(pendant.body.data).toEqual({ active: true });
    expect(app.emissions.filter((e) => e.event === SERVER_EVENTS.SOS_UPDATED).map((e) => e.room)).toEqual([ROOMS.user(AUTRE)]);
  });
});
