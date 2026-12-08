/**
 * La configuration des services tiers qu'un CLIENT emploie lui-même (#22989).
 *
 * KLIPY veut la recherche de GIF partie de l'appareil : la clé est donc
 * publique par nature, mais elle ne s'embarque dans aucune livraison. La
 * passerelle la DISTRIBUE, une par plateforme, ce qui la change pour tous les
 * clients livrés d'une seule modification du `.env`. La table
 * `CLIENT_INTEGRATIONS` est l'unique endroit où un service s'ajoute.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterAll } from '@jest/globals';
import Fastify from 'fastify';

import { CLIENT_INTEGRATIONS, clientIntegrationRoutes } from '../../../routes/integrations';

const KEYS = {
  ios: 'IosKey0123456789IosKey0123456789IosKey0123456789IosKey0123456789',
  web: 'WebKey0123456789WebKey0123456789WebKey0123456789WebKey0123456789',
  android: 'AndKey0123456789AndKey0123456789AndKey0123456789AndKey0123456789',
} as const;

const ENV_NAMES = Object.values(CLIENT_INTEGRATIONS).flatMap((perPlatform) => Object.values(perPlatform));

const buildApp = async (authenticated = true) => {
  const app = Fastify();
  app.decorate('authenticate', async (_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => void } }) => {
    if (!authenticated) reply.status(401).send({ success: false, error: 'Unauthorized' });
  });
  await app.register(clientIntegrationRoutes);
  await app.ready();
  return app;
};

const integrationsFor = async (headers: Record<string, string>, authenticated = true) => {
  const app = await buildApp(authenticated);
  const res = await app.inject({ method: 'GET', url: '/integrations', headers });
  await app.close();
  return res;
};

describe('GET /integrations', () => {
  const saved = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    for (const name of ENV_NAMES) delete process.env[name];
    process.env.KLIPY_IOS_API_KEY = KEYS.ios;
    process.env.KLIPY_WEB_API_KEY = KEYS.web;
    process.env.KLIPY_ANDROID_API_KEY = KEYS.android;
  });

  afterAll(() => {
    for (const name of ENV_NAMES) {
      const value = saved[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('rend à chaque plateforme SA clé KLIPY, jamais celle d’une autre', async () => {
    for (const platform of ['ios', 'web', 'android'] as const) {
      const res = await integrationsFor({ 'x-meeshy-platform': platform });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.klipy).toEqual({ key: KEYS[platform] });
    }
  });

  it('chaque service de la table figure dans la réponse sérialisée, configuré ou non', async () => {
    for (const name of ENV_NAMES) delete process.env[name];
    const res = await integrationsFor({ 'x-meeshy-platform': 'ios' });
    expect(res.json()).toEqual({
      success: true,
      data: Object.fromEntries(Object.keys(CLIENT_INTEGRATIONS).map((name) => [name, null])),
    });
  });

  it('lit aussi `X-App-Platform`, que posent les binaires natifs', async () => {
    const res = await integrationsFor({ 'x-app-platform': 'android' });
    expect(res.json().data.klipy).toEqual({ key: KEYS.android });
  });

  it('une plateforme absente ou inconnue ne reçoit aucune clé', async () => {
    for (const headers of [{}, { 'x-meeshy-platform': 'desktop' }, { 'x-meeshy-platform': 'KLIPY_IOS_API_KEY' }]) {
      const res = await integrationsFor(headers);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.klipy).toBeNull();
    }
  });

  it('une clé absente ou mal formée vaut « service absent » : la fonction disparaît du client', async () => {
    delete process.env.KLIPY_IOS_API_KEY;
    expect((await integrationsFor({ 'x-meeshy-platform': 'ios' })).json().data.klipy).toBeNull();

    process.env.KLIPY_WEB_API_KEY = `${KEYS.web}/../admin`;
    expect((await integrationsFor({ 'x-meeshy-platform': 'web' })).json().data.klipy).toBeNull();
  });

  it('une rotation dans le `.env` est servie à la requête suivante, sans livraison', async () => {
    const rotated = 'Rotated0123456789Rotated0123456789Rotated0123456789Rotated012345';
    process.env.KLIPY_IOS_API_KEY = rotated;
    expect((await integrationsFor({ 'x-meeshy-platform': 'ios' })).json().data.klipy).toEqual({ key: rotated });
  });

  it('se réserve aux sessions authentifiées', async () => {
    const res = await integrationsFor({ 'x-meeshy-platform': 'ios' }, false);
    expect(res.statusCode).toBe(401);
    expect(res.body).not.toContain(KEYS.ios);
  });

  it('ne se garde dans aucun cache partagé', async () => {
    const res = await integrationsFor({ 'x-meeshy-platform': 'web' });
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(String(res.headers.vary)).toMatch(/x-meeshy-platform/i);
  });
});
