import { describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '@/lib/api/http';
import { createIdentityResolver, type PersonIdentitiesLoad } from '@/lib/api/person-identities';

import { IDENTITY_REF_HEADER_VALUE, readWithIdentityRefs, type IdentityRefPort } from './identity-ref-read';
import { createKnownPeopleStore, type ObservedPerson } from './known-people-store';

const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';

type Row = { readonly id: string; readonly participants: readonly unknown[] };
type Page = { readonly conversations: readonly Row[] };

const reducedPage: Page = { conversations: [{ id: 'c1', participants: [{ userId: ADA, user: { id: ADA, identityVersion: 'v1' } }] }] };
const wholePage: Page = {
  conversations: [{ id: 'c1', participants: [{ userId: ADA, displayName: 'Ada', avatar: null, user: { id: ADA, username: 'ada', displayName: 'Ada', avatar: null, identityVersion: 'v1' } }] }],
};
const adaIdentity: ObservedPerson = { id: ADA, username: 'ada', displayName: 'Ada', avatar: null, ring: null, identityVersion: 'v1' };

function harness(options: { readonly enabled?: boolean; readonly identities?: () => ApiResult<readonly ObservedPerson[]> } = {}) {
  const store = createKnownPeopleStore();
  const identityCalls: (readonly string[])[] = [];
  const load: PersonIdentitiesLoad = async (ids) => {
    identityCalls.push(ids);
    return options.identities?.() ?? { ok: true, data: [adaIdentity] };
  };
  const port: IdentityRefPort = { enabled: options.enabled ?? true, store, resolver: createIdentityResolver({ store, load }) };
  const reads: boolean[] = [];
  const read = async (announce: boolean): Promise<ApiResult<Page>> => {
    reads.push(announce);
    return { ok: true, data: announce ? reducedPage : wholePage };
  };
  const run = () =>
    readWithIdentityRefs(port, read, { of: (page: Page) => page.conversations, with: (page: Page, conversations) => ({ ...page, conversations }) });
  return { store, port, reads, identityCalls, run };
}

const nameOf = (result: ApiResult<Page>) =>
  result.ok ? (result.data.conversations[0]?.participants[0] as { user: { displayName?: string } }).user.displayName : undefined;

describe('la liste lue avec la capacité identity-ref (#23274)', () => {
  test('drapeau éteint : la capacité n’est pas annoncée, la page part entière', async () => {
    const h = harness({ enabled: false });
    expect(nameOf(await h.run())).toBe('Ada');
    expect(h.reads).toEqual([false]);
    expect(h.identityCalls).toEqual([]);
  });

  test('drapeau éteint : la page fraîche apprend quand même le nouveau nom de qui était déjà connu (#26651)', async () => {
    const h = harness({ enabled: false });
    h.store.remember([{ ...adaIdentity, displayName: 'Ancien nom', identityVersion: 'v0' }]);
    await h.run();
    expect(h.store.person(ADA)).toMatchObject({ displayName: 'Ada', identityVersion: 'v1' });
  });

  test('l’en-tête annonce identity-ref en plus des capacités déjà déclarées', () => {
    expect(IDENTITY_REF_HEADER_VALUE.split(',')).toContain('identity-ref');
    expect(IDENTITY_REF_HEADER_VALUE.split(',')).toContain('onboarding-age');
  });

  test('une personne que le cache connaît dans sa version se dessine sans aucune requête d’identité', async () => {
    const h = harness();
    h.store.remember([adaIdentity]);
    expect(nameOf(await h.run())).toBe('Ada');
    expect(h.reads).toEqual([true]);
    expect(h.identityCalls).toEqual([]);
  });

  test('les personnes gardées sur l’appareil sont attendues avant d’en demander', async () => {
    const h = harness();
    const restored = async (): Promise<void> => {
      await Promise.resolve();
      h.store.remember([adaIdentity]);
    };
    const result = await readWithIdentityRefs({ ...h.port, restored }, async () => ({ ok: true, data: reducedPage }) as const, {
      of: (page: Page) => page.conversations,
      with: (page: Page, conversations) => ({ ...page, conversations }),
    });
    expect(nameOf(result)).toBe('Ada');
    expect(h.identityCalls).toEqual([]);
  });

  test('une personne inconnue est demandée par lot, puis la page se dessine entière', async () => {
    const h = harness();
    expect(nameOf(await h.run())).toBe('Ada');
    expect(h.identityCalls).toEqual([[ADA]]);
    expect(h.store.person(ADA)?.identityVersion).toBe('v1');
  });

  for (const refusal of [
    { status: 429, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' },
    { status: 503, code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' },
  ]) {
    test(`un ${refusal.status} d’identités n’est jamais rejoué : la page est relue sans la capacité (#23296)`, async () => {
      const h = harness({ identities: (): ApiFailure => ({ ok: false, error: 'refus', ...refusal }) });
      expect(nameOf(await h.run())).toBe('Ada');
      expect(h.reads).toEqual([true, false]);
      expect(h.identityCalls).toHaveLength(1);
    });
  }

  test('une personne que la route d’identités tait n’est jamais dessinée sans nom : la page est relue entière', async () => {
    const h = harness({ identities: () => ({ ok: true, data: [] }) });
    expect(nameOf(await h.run())).toBe('Ada');
    expect(h.reads).toEqual([true, false]);
  });

  test('une relecture servie réduite (cache du service worker, hors ligne) se résout encore, ou échoue sans rien écrire', async () => {
    const h = harness({ identities: (): ApiFailure => ({ ok: false, status: 0, error: 'hors ligne' }) });
    const offline = (port: IdentityRefPort) =>
      readWithIdentityRefs(port, async () => ({ ok: true, data: reducedPage }), { of: (page: Page) => page.conversations, with: (page: Page, conversations) => ({ ...page, conversations }) });
    expect((await offline(h.port)).ok).toBe(false);
    h.store.remember([adaIdentity]);
    expect(nameOf(await offline(h.port))).toBe('Ada');
  });

  test('une page entière nourrit le cache même sous la capacité', async () => {
    const h = harness();
    const port = { ...h.port };
    const result = await readWithIdentityRefs(port, async () => ({ ok: true, data: wholePage }), { of: (page: Page) => page.conversations, with: (page: Page, conversations) => ({ ...page, conversations }) });
    expect(result.ok).toBe(true);
    expect(h.store.person(ADA)?.username).toBe('ada');
  });
});
