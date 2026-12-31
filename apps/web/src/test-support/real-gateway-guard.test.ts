import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';
import { isRealGateway, leaveReadsOffline, takeRefusedCalls } from './real-gateway-guard';

const callsProduction = async (): Promise<void> => {
  const [outcome] = await Promise.allSettled([fetch('https://gate.meeshy.me/api/v1/me/permissions')]);
  expect(outcome.status === 'rejected' && String(outcome.reason)).toContain('vraie passerelle');
  expect(takeRefusedCalls()).toEqual(['GET https://gate.meeshy.me/api/v1/me/permissions']);
};

test('sans page, un appel à la production est refusé et relevé', callsProduction);

describe('sous Happy DOM, qui pose son propre `fetch`', () => {
  beforeAll(() => ensureHappyDomRegistered());
  afterAll(() => releaseHappyDomIfRegistered());
  test('l’appel est refusé et relevé de même', callsProduction);
});

test('seules les adresses de Meeshy sont visées', () => {
  expect(['https://meeshy.me/x', 'https://gate.staging.meeshy.me/x', 'https://proxy.test/x', 'https://pas-meeshy.me/x', '/api/v1/x'].map(isRealGateway)).toEqual([true, true, false, false, false]);
});

describe('un fichier nomme les lectures qu’il laisse hors ligne', () => {
  leaveReadsOffline('/admin/reports');
  test('elles échouent sans faire tomber le témoin ; une autre adresse et une écriture restent relevées', async () => {
    const calls = [fetch('https://gate.meeshy.me/api/v1/admin/reports/1?x=1'), fetch('https://gate.meeshy.me/api/v1/admin/reports-autres'), fetch('https://gate.meeshy.me/api/v1/admin/reports', { method: 'POST' }), fetch('https://gate.meeshy.me/api/v1/social/events', { method: 'POST' })];
    expect((await Promise.allSettled(calls)).map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
    expect(takeRefusedCalls()).toEqual(['GET https://gate.meeshy.me/api/v1/admin/reports-autres', 'POST https://gate.meeshy.me/api/v1/admin/reports']);
  });
});
