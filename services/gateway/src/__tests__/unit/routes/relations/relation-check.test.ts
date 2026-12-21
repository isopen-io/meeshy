/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » par REST (#25268) — la demande et la réponse, à
 * travers le VRAI sérialiseur : l'accusé ne sert que ce qu'il déclare, un corps hors contrat est
 * refusé, la loi de la paire décide, une réponse ne vaut qu'une fois.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const logger = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return { enhancedLogger: { ...logger, child: () => logger } };
});
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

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

const created: Array<Record<string, unknown>> = [];
jest.mock('../../../../services/notifications/notification-service-registry', () => ({
  getSharedNotificationService: () => ({ createNotification: async (input: Record<string, unknown>) => { created.push(input); return null; } }),
}));

import { relationsRoutes } from '../../../../routes/relations';
import { freezeClock, thawClock } from '../../../helpers/relation-app';
import { AUTRE, MOI, NOW, TIERS, buildBringApp, lien, type BringAppOptions, type BringTestApp } from '../../../helpers/bring-app';

const appli = (options: BringAppOptions = { liens: [lien('FRIEND', 'FRIEND')] }): Promise<BringTestApp> =>
  buildBringApp(async (a) => {
    await a.register(relationsRoutes, { prefix: '/api/v1/relations' });
  }, options);

const livrer = () => new Promise((resolve) => setImmediate(resolve));
const ask = (app: BringTestApp, kind: unknown, as = MOI, target = AUTRE) => app.call('POST', `/api/v1/relations/${target}/check/ask`, { kind }, as);
const answer = (app: BringTestApp, askId: string, value: unknown, as = AUTRE) => app.call('POST', `/api/v1/relations/checks/${askId}/answer`, { answer: value }, as);

beforeEach(() => { cache.clear(); created.length = 0; freezeClock(NOW); });
afterEach(() => thawClock());

describe('la demande', () => {
  it('un ami : 200, l’accusé ne sert que askId, kind et askedAt, et la notification part ensuite', async () => {
    const app = await appli();
    const res = await ask(app, 'wellbeing');
    await livrer();
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { askId: expect.stringMatching(/^[0-9a-f]{32}$/), kind: 'wellbeing', askedAt: NOW.toISOString() } });
    expect(created).toEqual([expect.objectContaining({ userId: AUTRE, type: 'wellbeing_ask', metadata: expect.objectContaining({ userId: MOI, askId: res.body.data.askId }) })]);
  });

  it('un corps hors contrat : 400, rien ne part', async () => {
    const app = await appli();
    const statuts = await Promise.all([
      ask(app, 'battery'),
      app.call('POST', `/api/v1/relations/${AUTRE}/check/ask`, { kind: 'call', note: 'x' }, MOI),
      app.call('POST', `/api/v1/relations/${AUTRE}/check/ask`, {}, MOI),
      ask(app, 'call', MOI, MOI),
    ]);
    await livrer();
    await app.close();

    expect(statuts.map((s) => s.status)).toEqual([400, 400, 400, 400]);
    expect(created).toEqual([]);
  });

  it('sans lien : 403 RELATION_CHECK_FORBIDDEN', async () => {
    const app = await appli({ liens: [] });
    const res = await ask(app, 'call', MOI, TIERS);
    await app.close();

    expect(res.status).toBe(403);
    expect(res.body).toEqual(expect.objectContaining({ success: false, code: 'RELATION_CHECK_FORBIDDEN' }));
  });

  it('deux fois de suite : 429 RELATION_CHECK_TOO_SOON', async () => {
    const app = await appli();
    await ask(app, 'call');
    const res = await ask(app, 'call');
    await app.close();

    expect(res.status).toBe(429);
    expect(res.body).toEqual(expect.objectContaining({ code: 'RELATION_CHECK_TOO_SOON' }));
  });
});

describe('la réponse', () => {
  it('« Oui, dispo » : 200, la réponse revient au demandeur ; une seconde fois : 410', async () => {
    const app = await appli();
    const asked = await ask(app, 'call');
    await livrer();
    const first = await answer(app, asked.body.data.askId, 'available');
    const second = await answer(app, asked.body.data.askId, 'available');
    await app.close();

    expect(first.status).toBe(200);
    expect(first.body).toEqual({ success: true, data: { kind: 'call', answer: 'available', answeredAt: NOW.toISOString() } });
    expect(created.at(-1)).toEqual(expect.objectContaining({ userId: MOI, type: 'call_ask_answered', priority: 'high' }));
    expect(second.status).toBe(410);
  });

  it('le demandeur ne répond pas à sa propre demande : 410', async () => {
    const app = await appli();
    const asked = await ask(app, 'wellbeing');
    await livrer();
    const res = await answer(app, asked.body.data.askId, 'fine', MOI);
    await app.close();

    expect(res.status).toBe(410);
  });

  it('un identifiant mal formé ou une réponse inconnue : 400', async () => {
    const app = await appli();
    const statuts = await Promise.all([answer(app, 'nope', 'fine'), answer(app, 'c'.repeat(32), 'maybe')]);
    await app.close();

    expect(statuts.map((s) => s.status)).toEqual([400, 400]);
  });
});
