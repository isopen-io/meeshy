import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { ADMIN_PERMISSIONS_QUERY_KEY } from '@/lib/api/admin';
import type { ApiResult, HttpTransport } from '@/lib/api/http';
import { createSessionStore } from '@/lib/api/session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { AdminAccessOptions } from './use-admin-access';
import { useServedGlobalRole } from './use-served-global-role';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const memory = () => {
  const rows = new Map<string, string>();
  return { getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => void rows.set(key, value), removeItem: (key: string) => void rows.delete(key) };
};

function world(answer: ApiResult<unknown>, signedIn = true) {
  const session = createSessionStore({ storage: memory() });
  if (signedIn) session.getState().establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 3_600 });
  const calls: string[] = [];
  const transport = { request: async ({ path }: { readonly path: string }) => (calls.push(path), answer) } as unknown as HttpTransport;
  const options: AdminAccessOptions = { deps: { source: 'gateway', transport }, client: new QueryClient(), session };
  return { calls, options };
}

function Probe({ options }: { readonly options: AdminAccessOptions }) {
  return <output>{useServedGlobalRole(options) ?? 'aucun'}</output>;
}

const roleShown = async (options: AdminAccessOptions): Promise<string | null | undefined> => {
  const host = await mounter.mount(<Probe options={options} />);
  for (let i = 0; i < 20 && host.textContent === 'aucun'; i += 1) await mounter.settle();
  return host.textContent;
};

test('le rôle servi se lit une fois, et la réponse sert aussi au barreau d’administration', async () => {
  const w = world({ ok: true, data: { role: 'MODERATOR', permissions: { canModerateContent: true } } });
  expect(await roleShown(w.options)).toBe('MODERATOR');
  expect(w.calls).toHaveLength(1);
  expect(w.options.client?.getQueryData(ADMIN_PERMISSIONS_QUERY_KEY)).toMatchObject({ role: 'MODERATOR', permissions: { canModerateContent: true, canAccessAdmin: false } });
});

test('un refus ne donne aucun rôle ; sans session, rien ne se demande', async () => {
  expect(await roleShown(world({ ok: false, status: 403, error: 'refus' }).options)).toBe('aucun');
  const visitor = world({ ok: true, data: { role: 'BIGBOSS' } }, false);
  expect(await roleShown(visitor.options)).toBe('aucun');
  expect(visitor.calls).toEqual([]);
});
