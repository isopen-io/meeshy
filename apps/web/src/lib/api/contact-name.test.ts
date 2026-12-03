import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { CONTACT_NAME_MAX, cleanContactName } from './contact-name';
import { performRenameContact, type FriendActionDeps } from './friend-actions';
import { friendRequestsQueryKey, type FriendRequestBucket, type FriendRequestRecord, type FriendRequestsData, type PersonSummary } from './friend-requests';
import { createHttpTransport } from './http';
import { publicProfileQueryKey, type PublicProfileView } from './public-profile';

const ada: PersonSummary = { id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null, contactName: null };
const grace: PersonSummary = { id: 'u-grace', username: 'grace', displayName: 'Grace Hopper', avatar: null, contactName: 'Mamie Grace' };
const viewer: PersonSummary = { id: 'u-me', username: 'moi', displayName: 'Moi', avatar: null, contactName: null };

const request = (id: string, other: PersonSummary, incoming = true): FriendRequestRecord => ({
  id,
  senderId: incoming ? other.id : viewer.id,
  receiverId: incoming ? viewer.id : other.id,
  status: 'accepted',
  message: null,
  createdAt: '2026-09-13T09:00:00.000Z',
  sender: incoming ? other : viewer,
  receiver: incoming ? viewer : other,
});

const pages = (...requests: FriendRequestRecord[]): FriendRequestsData => ({ pages: [{ requests, nextCursor: null }], pageParams: [null] });

type Reply = { readonly status: number; readonly body: unknown };

const harness = (reply: Reply, options: { readonly online?: boolean } = {}) => {
  const calls: { readonly method: string; readonly url: string; readonly body: unknown }[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ method: init?.method ?? 'GET', url: String(input), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    await held;
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const deps: FriendActionDeps = {
    source: 'gateway',
    transport: createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 }),
    queryClient,
    isOnline: () => options.online ?? true,
    viewerId: () => viewer.id,
  };
  const namesIn = (bucket: FriendRequestBucket) =>
    queryClient
      .getQueryData<FriendRequestsData>(friendRequestsQueryKey(bucket))
      ?.pages.flatMap((page) => page.requests.flatMap((row) => [row.sender, row.receiver]))
      .flatMap((person) => (person === null || person.id === viewer.id ? [] : [[person.id, person.contactName]])) ?? null;
  return { calls, deps, queryClient, namesIn, release: () => release() };
};

const ok = (data: unknown): Reply => ({ status: 200, body: { success: true, data } });
const refused: Reply = { status: 500, body: { success: false, error: 'panne' } };
const URL_ADA = 'https://gate.test/api/v1/directory/people/u-ada/contact-name';

describe('le nom saisi', () => {
  test('rogné ; vide ou blanc = aucun ; au plus quatre-vingts caractères', () => {
    expect(cleanContactName('  Tata Ada  ')).toBe('Tata Ada');
    expect(cleanContactName('   ')).toBeNull();
    expect(cleanContactName('')).toBeNull();
    expect(cleanContactName(null)).toBeNull();
    expect(cleanContactName('x'.repeat(200))).toHaveLength(CONTACT_NAME_MAX);
    expect(CONTACT_NAME_MAX).toBe(80);
  });
});

describe('renommer un ami', () => {
  test('le nom change AU GESTE dans chaque panier qui porte la personne, avant la réponse ; le corps porte `{ name }`', async () => {
    const h = harness(ok({ userId: 'u-ada', contactName: 'Tata Ada' }));
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-ada', ada), request('a-grace', grace)));
    h.queryClient.setQueryData(friendRequestsQueryKey('sent'), pages(request('s-ada', ada, false)));

    const outcome = performRenameContact({ userId: 'u-ada', name: '  Tata Ada ', deps: h.deps });
    expect(h.namesIn('accepted')).toEqual([
      ['u-ada', 'Tata Ada'],
      ['u-grace', 'Mamie Grace'],
    ]);
    expect(h.namesIn('sent')).toEqual([['u-ada', 'Tata Ada']]);

    h.release();
    expect(await outcome).toBe('done');
    expect(h.calls).toEqual([{ method: 'PUT', url: URL_ADA, body: { name: 'Tata Ada' } }]);
    expect(h.namesIn('accepted')?.[0]).toEqual(['u-ada', 'Tata Ada']);
  });

  test('valider vide VIDE le nom : le corps porte `{ name: null }` et le nom de profil revient', async () => {
    const h = harness(ok({ userId: 'u-grace', contactName: null }));
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-grace', grace)));

    const outcome = performRenameContact({ userId: 'u-grace', name: '   ', deps: h.deps });
    expect(h.namesIn('accepted')).toEqual([['u-grace', null]]);
    h.release();
    expect(await outcome).toBe('done');
    expect(h.calls).toEqual([{ method: 'PUT', url: 'https://gate.test/api/v1/directory/people/u-grace/contact-name', body: { name: null } }]);
  });

  test('un refus de la passerelle REND le nom d’avant', async () => {
    const h = harness(refused);
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-grace', grace)));

    const outcome = performRenameContact({ userId: 'u-grace', name: 'Grace H.', deps: h.deps });
    expect(h.namesIn('accepted')).toEqual([['u-grace', 'Grace H.']]);
    h.release();
    expect(await outcome).toBe('failed');
    expect(h.namesIn('accepted')).toEqual([['u-grace', 'Mamie Grace']]);
  });

  test('un panier jamais lu n’est pas fabriqué par le geste', async () => {
    const h = harness(ok({ userId: 'u-ada', contactName: 'Tata Ada' }));
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-ada', ada)));
    const outcome = performRenameContact({ userId: 'u-ada', name: 'Tata Ada', deps: h.deps });
    h.release();
    await outcome;
    expect(h.namesIn('received')).toBeNull();
    expect(h.namesIn('sent')).toBeNull();
  });

  test('hors ligne, rien ne part et rien ne bouge', async () => {
    const h = harness(ok(null), { online: false });
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-ada', ada)));
    expect(await performRenameContact({ userId: 'u-ada', name: 'Tata Ada', deps: h.deps })).toBe('offline');
    expect(h.namesIn('accepted')).toEqual([['u-ada', null]]);
    expect(h.calls).toHaveLength(0);
  });

  test('double validation : UNE requête', async () => {
    const h = harness(ok({ userId: 'u-ada', contactName: 'Tata Ada' }));
    h.queryClient.setQueryData(friendRequestsQueryKey('accepted'), pages(request('a-ada', ada)));
    const first = performRenameContact({ userId: 'u-ada', name: 'Tata Ada', deps: h.deps });
    const second = performRenameContact({ userId: 'u-ada', name: 'Tata Ada', deps: h.deps });
    h.release();
    expect(await Promise.all([first, second])).toEqual(['done', 'done']);
    expect(h.calls).toHaveLength(1);
  });
});

describe('renommer depuis la fiche', () => {
  const fiche = (contactName: string | null): PublicProfileView => ({
    profile: { id: 'u-grace', username: 'grace', displayName: 'Grace Hopper', avatar: null, banner: null, bio: null, createdAt: null },
    stats: null,
    relation: 'friend',
    isSelf: false,
    blockedByViewer: false,
    relationRequestId: null,
    presence: null,
    contactName,
  });
  const ficheName = (h: ReturnType<typeof harness>, handle: string) => h.queryClient.getQueryData<PublicProfileView>(publicProfileQueryKey(handle))?.contactName;

  test('chaque fiche en cache de la personne porte le nom AU GESTE — par pseudo comme par identifiant — et pas celle d’un autre', async () => {
    const h = harness(ok({ userId: 'u-grace', contactName: 'Amiral' }));
    h.queryClient.setQueryData(publicProfileQueryKey('grace'), fiche('Mamie Grace'));
    h.queryClient.setQueryData(publicProfileQueryKey('u-grace'), fiche('Mamie Grace'));
    h.queryClient.setQueryData(publicProfileQueryKey('ada'), { ...fiche(null), profile: { ...fiche(null).profile, id: 'u-ada', username: 'ada' } });

    const outcome = performRenameContact({ userId: 'u-grace', name: 'Amiral', deps: h.deps });
    expect(ficheName(h, 'grace')).toBe('Amiral');
    expect(ficheName(h, 'u-grace')).toBe('Amiral');
    expect(ficheName(h, 'ada')).toBeNull();
    h.release();
    expect(await outcome).toBe('done');
    expect(ficheName(h, 'grace')).toBe('Amiral');
  });

  test('un refus REND à la fiche le nom d’avant', async () => {
    const h = harness(refused);
    h.queryClient.setQueryData(publicProfileQueryKey('grace'), fiche('Mamie Grace'));
    const outcome = performRenameContact({ userId: 'u-grace', name: null, deps: h.deps });
    expect(ficheName(h, 'grace')).toBeNull();
    h.release();
    expect(await outcome).toBe('failed');
    expect(ficheName(h, 'grace')).toBe('Mamie Grace');
  });
});

