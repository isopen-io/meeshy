/**
 * #26024 — `DELETE /bring/:bringId` accepte `{ "reply": "ok" }`, optionnel. Un ancien client n'envoie
 * aucun corps et arrête comme avant ; une valeur inconnue est refusée en 400, quel que soit l'état du
 * Bring, qui reste arrêtable.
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

    expect(res).toMatchObject({ status: 200, body: { success: true, data: { bringId, stopped: true } } });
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

  it.each([['later'], [''], [null], [1], [{ value: 'ok' }]])('réponse inconnue (%j) : 400, rien n’est annoncé, et l’arrêt simple marche encore', async (reply) => {
    const { stop, stops, close } = await ringing();
    const refused = await stop({ reply });
    const announced = stops().length;
    const plain = await stop();
    await close();

    expect(refused.status).toBe(400);
    expect(announced).toBe(0);
    expect(plain.status).toBe(200);
    expect(stops()).toHaveLength(2);
  });

  it('une réponse inconnue est refusée de même sur un Bring qui n’existe pas : le refus ne dit rien de l’état', async () => {
    const { stop, close } = await ringing();
    const known = await stop({ reply: 'later' });
    const unknown = await stop({ reply: 'later' }, AUTRE, 'f'.repeat(24));
    await close();

    expect(unknown).toEqual(known);
  });

  it('`reply` de l’expéditeur : une annulation ordinaire', async () => {
    const { stop, stops, close } = await ringing();
    const res = await stop({ reply: 'ok' }, MOI);
    await close();

    expect(res.status).toBe(200);
    stops().forEach((payload) => { expect(payload.reason).toBe('sender'); expect(payload).not.toHaveProperty('reply'); });
  });
});
