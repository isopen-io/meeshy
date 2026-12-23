/**
 * #26024 — `DELETE /bring/:bringId` accepte `{ "reply": "ok" }`, optionnel. Un ancien client n'envoie
 * aucun corps et arrête comme avant ; #26042 : une valeur inconnue arrête aussi, sans réponse. L'envoi suit la même
 * règle avec `{ "message": id }`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

const mockCache: { current: unknown } = { current: null };
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => mockCache.current }));
jest.mock('../../../../services/PushNotificationService', () => ({
  getPushNotificationService: () => ({ sendToUser: async () => [] }),
}));

import { bringRoutes } from '../../../../routes/bring';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { memCache } from '../../../helpers/bring-world';
import { AUTRE, MOI, NOW, buildBringApp, lien } from '../../../helpers/bring-app';

beforeEach(() => { mockCache.current = memCache(); freezeClock(NOW); process.env.BRING_ENABLED = 'true'; });
afterEach(() => { thawClock(); delete process.env.BRING_ENABLED; });

async function ringing() {
  const app = await buildBringApp(async (a) => { await a.register(bringRoutes, { prefix: '/api/v1/bring' }); }, { liens: [lien('CLOSE', 'CLOSE')] });
  const sent = await app.call('POST', `/api/v1/bring/${AUTRE}`);
  const bringId: string = sent.body.data.bringId;
  return {
    bringId,
    stop: (body?: unknown, as = AUTRE, id = bringId) => app.call('DELETE', `/api/v1/bring/${id}`, body, as),
    stops: () => app.emissions.filter((e) => e.event === 'bring:stopped').map((e) => e.payload),
    close: app.close,
  };
}

describe('#26024 — le corps de l’arrêt', () => {
  it('`{ reply: "ok" }` du destinataire : 200, et bring:stopped porte la réponse', async () => {
    const { bringId, stop, stops, close } = await ringing();
    const res = await stop({ reply: 'ok' });
    await close();

    expect(res).toMatchObject({ status: 200, body: { success: true, data: { bringId, stopped: true, reply: 'ok' } } });
    expect(stops()).toHaveLength(2);
    stops().forEach((payload) => expect(payload).toMatchObject({ reason: 'recipient', reply: 'ok' }));
  });

  it.each([['aucun corps', undefined], ['un corps vide', {}], ['un champ inconnu seul', { futur: 1 }]])(
    '%s : l’arrêt d’avant, sans réponse',
    async (_label, body) => {
      const { stop, stops, close } = await ringing();
      const res = await stop(body);
      await close();

      expect(res.status).toBe(200);
      expect(stops()).toHaveLength(2);
      stops().forEach((payload) => { expect(payload.reason).toBe('recipient'); expect(payload).not.toHaveProperty('reply'); });
    },
  );

  it.each([[{ reply: 'later' }], [{ reply: '' }], [{ reply: null }], [{ reply: 1 }], [{ reply: { value: 'ok' } }], [{ reply: ['ok'] }], ['ok'], [[]], [null], [7]])(
    '#26042 — %j : l’arrêt aboutit, sans réponse',
    async (body) => {
      const { stop, stops, close } = await ringing();
      const res = await stop(body);
      await close();

      expect(res).toMatchObject({ status: 200, body: { data: { stopped: true } } });
      expect(res.body.data).not.toHaveProperty('reply');
      expect(stops()).toHaveLength(2);
      stops().forEach((payload) => expect(payload).not.toHaveProperty('reply'));
    },
  );

  it('`reply` de l’expéditeur : une annulation ordinaire', async () => {
    const { stop, stops, close } = await ringing();
    const res = await stop({ reply: 'ok' }, MOI);
    await close();

    expect(res.status).toBe(200);
    stops().forEach((payload) => { expect(payload.reason).toBe('sender'); expect(payload).not.toHaveProperty('reply'); });
  });
});

describe('#26042 — le corps de l’envoi', () => {
  const send = async (body?: unknown) => {
    const app = await buildBringApp(async (a) => { await a.register(bringRoutes, { prefix: '/api/v1/bring' }); }, { liens: [lien('CLOSE', 'CLOSE')] });
    const res = await app.call('POST', `/api/v1/bring/${AUTRE}`, body);
    const again = await app.call('POST', `/api/v1/bring/${AUTRE}`, { message: 'where_are_you' });
    await app.close();
    return { res, again, rings: app.emissions.filter((e) => e.event === 'bring:ring').map((e) => e.payload) };
  };

  it('un message connu sonne, est rendu, et un second appui rend le même Bring avec le message d’origine', async () => {
    const { res, again, rings } = await send({ message: 'need_help' });
    expect(res).toMatchObject({ status: 201, body: { data: { message: 'need_help' } } });
    expect(again).toMatchObject({ status: 200, body: { data: { bringId: res.body.data.bringId, message: 'need_help' } } });
    expect(rings).toHaveLength(1);
    expect(rings[0]).toMatchObject({ message: 'need_help' });
  });

  it.each([[undefined], [{}], [null], [{ message: 'dance' }], [{ message: 4 }], [{ message: ['need_help'] }], ['need_help'], [[]]])('%j sonne sans message', async (body) => {
    const { res, rings } = await send(body);
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('message');
    expect(rings).toHaveLength(1);
    expect(rings[0]).not.toHaveProperty('message');
  });
});
