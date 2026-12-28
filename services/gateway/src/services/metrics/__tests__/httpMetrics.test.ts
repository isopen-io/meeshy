/**
 * La latence et les erreurs HTTP se lisent par ROUTE, jamais par adresse :
 * aucun identifiant n'entre dans une série (#26468).
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { Registry } from 'prom-client';
import { registerRequestTimingHooks } from '../../../plugins/request-timing.plugin';
import { httpMetrics, httpObserverFromEnv, processHttpMetrics } from '../httpMetrics';

const CONVERSATION = '507f1f77bcf86cd799439011';

describe('httpMetrics', () => {
  let app: FastifyInstance;
  afterEach(() => app?.close());

  const served = async (durationMs = 300) => {
    const metrics = httpMetrics({ registry: new Registry() });
    let time = 0;
    app = Fastify();
    registerRequestTimingHooks(app, { logger: { info: jest.fn(), warn: jest.fn() }, now: () => (time += durationMs), observe: metrics.observe });
    app.get('/conversations/:id', async () => ({ ok: true }));
    app.post('/conversations/:id', async () => { throw new Error('panne'); });
    return metrics.registry;
  };

  it('porte le modèle de route, pas l’identifiant ni la requête', async () => {
    const registry = await served();

    await app.inject({ method: 'GET', url: `/conversations/${CONVERSATION}?token=secret` });

    const text = await registry.metrics();
    expect(text).toContain('http_request_seconds_count{method="GET",route="/conversations/:id",status_class="2xx"} 1');
    expect(text).not.toContain(CONVERSATION);
    expect(text).not.toContain('secret');
  });

  it('compte les erreurs à part, et toutes les adresses inconnues dans une seule série', async () => {
    const registry = await served();

    await app.inject({ method: 'POST', url: `/conversations/${CONVERSATION}` });
    await app.inject({ method: 'GET', url: '/wp-admin/1' });
    await app.inject({ method: 'GET', url: '/wp-admin/2' });

    const text = await registry.metrics();
    expect(text).toContain('http_request_seconds_count{method="POST",route="/conversations/:id",status_class="5xx"} 1');
    expect(text).toContain('http_request_seconds_count{method="GET",route="unmatched",status_class="4xx"} 2');
  });

  it('mesure en secondes', async () => {
    const registry = await served(300);

    await app.inject({ method: 'GET', url: `/conversations/${CONVERSATION}` });

    const text = await registry.metrics();
    expect(text).toContain('http_request_seconds_sum{method="GET",route="/conversations/:id",status_class="2xx"} 0.3');
    expect(text).toContain('http_request_seconds_bucket{le="0.25",method="GET",route="/conversations/:id",status_class="2xx"} 0');
    expect(text).toContain('http_request_seconds_bucket{le="0.5",method="GET",route="/conversations/:id",status_class="2xx"} 1');
  });

  it('ne coûte rien tant qu’aucun port de mesures n’est ouvert', () => {
    expect(httpObserverFromEnv({})).toBeUndefined();
    expect(httpObserverFromEnv({ METRICS_PORT: '9464' })).toBe(processHttpMetrics.observe);
  });
});
