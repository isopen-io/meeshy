import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { MY_PROFILE_QUERY_KEY, loadMyProfile, myProfileQueryOptions, type MyProfile } from '@/lib/api/profile';

import { loadLaunchActivation, loadPhonePresence } from './launch-me';

/**
 * **`GET /me` UNE FOIS PAR LANCEMENT** (#26652) — le profil, l'invitation à valider son compte et la proposition du
 * numéro lisaient chacun le compte. Ils lisent la même requête ; l'adresse en clair ne se lit que quand l'invitation est
 * due, et n'entre dans aucun cache.
 */

const SOON = new Date(Date.now() + 5 * 86_400_000).toISOString();
const DAY = 86_400_000;

const account = (over: Readonly<Record<string, unknown>> = {}) => ({
  user: { id: 'a'.repeat(24), username: 'amina', email: 'amina@example.test', phoneNumber: '+33612345678', systemLanguage: 'fr', activation: { phase: 'quiet', deadline: null, missing: ['email'] }, ...over },
});

function serving(data: unknown) {
  const paths: string[] = [];
  const transport = { request: async ({ path }: HttpRequest) => (paths.push(path), { ok: true, data }) } as unknown as HttpTransport;
  return { paths, client: new QueryClient(), deps: { source: 'gateway' as const, transport } };
}

const invited = account({ activation: { phase: 'invite', deadline: SOON, missing: ['email'] } });

describe('une lecture du compte pour trois besoins', () => {
  test('le profil, l’invitation et le numéro : un seul GET /me', async () => {
    const { client, deps, paths } = serving(account());
    await client.fetchQuery(myProfileQueryOptions(deps));
    expect(await loadLaunchActivation({ client, deps, openedAt: Date.now() - 1_000 })).toEqual({ ok: true, data: { activation: { phase: 'quiet', deadline: null, missing: ['email'] }, email: null } });
    expect(await loadPhonePresence({ client, deps })).toEqual({ ok: true, data: true });
    expect(paths).toEqual(['/api/v1/me']);
  });

  test('l’invitation due lit l’adresse en clair, et elle n’entre pas dans le cache', async () => {
    const { client, deps, paths } = serving(invited);
    const served = await loadLaunchActivation({ client, deps });
    expect(served.ok && served.data.email).toBe('amina@example.test');
    expect(paths).toHaveLength(2);
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain('amina@example.test');
  });

  test('la copie d’hier ne décide pas de l’invitation : le compte est relu par ce lancement', async () => {
    const { client, deps, paths } = serving(invited);
    const quiet = await loadMyProfile({ ...serving(account()).deps });
    client.setQueryData<MyProfile>(MY_PROFILE_QUERY_KEY, quiet.ok ? quiet.data : undefined, { updatedAt: Date.now() - 10 * 60_000 });
    const served = await loadLaunchActivation({ client, deps, openedAt: Date.now() - 1_000 });
    expect(served.ok && served.data.activation?.phase).toBe('invite');
    expect(paths).toHaveLength(2);
  });

  test('un compte illisible n’invite pas et ne propose rien', async () => {
    const { client, deps } = serving({ user: null });
    expect((await loadLaunchActivation({ client, deps })).ok).toBe(false);
    expect((await loadPhonePresence({ client, deps })).ok).toBe(false);
  });
});

describe('le profil a-t-il un numéro ? (#8843)', () => {
  test('aucun numéro, ou un numéro vide ⇒ faux', async () => {
    for (const phoneNumber of [undefined, null, '', '   ']) {
      expect(await loadPhonePresence(serving(account({ phoneNumber })))).toEqual({ ok: true, data: false });
    }
  });

  test('un échec réseau remonte tel quel — l’hôte ne propose rien sur un doute', async () => {
    const transport = { request: async () => ({ ok: false, status: 503, error: 'down' }) } as unknown as HttpTransport;
    expect((await loadPhonePresence({ client: new QueryClient(), deps: { source: 'gateway', transport } })).ok).toBe(false);
  });

  test('un profil sans numéro, et un profil gardé de moins de trente minutes : Découvrir ne relit rien', async () => {
    const { client, deps, paths } = serving(account({ phoneNumber: null }));
    await client.fetchQuery(myProfileQueryOptions(deps));
    expect(await loadPhonePresence({ client, deps })).toEqual({ ok: true, data: false });
    expect(await loadPhonePresence({ client, deps })).toEqual({ ok: true, data: false });
    expect(paths).toHaveLength(1);
  });

  test('un profil d’hier est relu avant de proposer', async () => {
    const { client, deps, paths } = serving(account());
    const none = await loadMyProfile(serving(account({ phoneNumber: null })).deps);
    client.setQueryData<MyProfile>(MY_PROFILE_QUERY_KEY, none.ok ? none.data : undefined, { updatedAt: Date.now() - DAY });
    expect(await loadPhonePresence({ client, deps })).toEqual({ ok: true, data: true });
    expect(paths).toHaveLength(1);
  });
});
