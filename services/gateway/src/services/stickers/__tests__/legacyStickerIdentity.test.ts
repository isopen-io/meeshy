/**
 * LES IDENTITÉS HÉRITÉES D'UN STICKER, traduites en référence (#23142) : chaque famille, la propriété d'un
 * sticker de bibliothèque, et l'inconnu compté.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';
import type { StickerPackItem, StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerPackRevisionFile } from '../StickerPackRevisions';
import {
  LEGACY_IDENTITY_BATCH_MAX,
  LIBRARY_STICKER_FALLBACK_ALT,
  readLegacyIdentityKey,
  translateLegacyIdentityKeys,
  translateLegacyStickerIdentity,
  type LegacyStickerIdentityDeps,
} from '../legacyStickerIdentity';

const item = (key: string, alt: string): StickerPackItem => ({
  key,
  titles: { fr: key },
  alt,
  meaning: { keywords: {} },
  variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }],
  zones: [],
});

const manifest = (pack: string, rev: number, items: readonly StickerPackItem[]): StickerPackRevisionFile => ({
  manifest: {
    pack,
    rev,
    publisher: MEESHY_PUBLISHER,
    names: { fr: { name: pack, description: pack } },
    categories: [],
    items,
    combinations: [],
  } satisfies StickerPackRevision,
  bytes: Buffer.from('{}'),
  sha256: 'cd'.repeat(32),
});

const OWNER = 'a'.repeat(24);
const ROW = 'b'.repeat(24);
const PUBLIC_ID = 'c'.repeat(32);

const CURRENT: ReadonlyMap<string, StickerPackRevisionFile> = new Map([
  ['mee-et-meo', manifest('mee-et-meo', 4, [item('duo-a-bientot', '👋')])],
  ['animes', manifest('animes', 2, [item('aura', '✨')])],
  ['chats-de-lea', manifest('chats-de-lea', 7, [item('ronron', '😺')])],
]);

type Owned = { readonly publicId: string; readonly description: string | null };

const depsOf = (over: { readonly owned?: Owned | null; readonly reads?: string[]; readonly lookups?: (readonly string[])[] } = {}): LegacyStickerIdentityDeps => ({
  revisions: {
    current: async (slug) => {
      over.reads?.push(slug);
      return CURRENT.get(slug) ?? null;
    },
  },
  findOwnedStickers: async (ownerId, rowIds) => {
    over.lookups?.push(rowIds);
    const owned = over.owned === undefined ? { publicId: PUBLIC_ID, description: 'chat qui danse' } : over.owned;
    return new Map(ownerId === OWNER && owned !== null && rowIds.includes(ROW) ? [[ROW, owned]] : []);
  },
});

describe('translateLegacyIdentityKeys — chaque famille héritée devient une référence à la version courante', () => {
  it('traduit mee.<id>, cat.<dossier>.<nom> et pack.<slug>.<clé> par la table et le manifeste courant', async () => {
    const { refs, unknown } = await translateLegacyIdentityKeys(depsOf(), {
      ownerId: OWNER,
      keys: ['mee:duo-a-bientot', 'catalogue:cat.animes.aura', 'template:pack.chats-de-lea.ronron'],
    });
    expect(refs).toEqual([
      { kind: 'pack', pack: 'mee-et-meo', rev: 4, key: 'duo-a-bientot', alt: '👋' },
      { kind: 'pack', pack: 'animes', rev: 2, key: 'aura', alt: '✨' },
      { kind: 'pack', pack: 'chats-de-lea', rev: 7, key: 'ronron', alt: '😺' },
    ]);
    expect(unknown).toBe(0);
  });

  it('traduit pack.<ancien slug>.<clé> d’avant le découpage thématique par la table d’alias (#23999)', async () => {
    const { refs, unknown } = await translateLegacyIdentityKeys(depsOf(), {
      ownerId: OWNER,
      keys: ['template:pack.meeshy-animes.aura', 'template:pack.meeshy-animes.absent'],
    });
    expect(refs).toEqual([{ kind: 'pack', pack: 'animes', rev: 2, key: 'aura', alt: '✨' }, null]);
    expect(unknown).toBe(1);
  });

  it('traduit un glyphe en référence d’emoji', async () => {
    const { refs } = await translateLegacyIdentityKeys(depsOf(), { ownerId: OWNER, keys: ['emoji:👋'] });
    expect(refs).toEqual([{ kind: 'emoji', key: '1f44b' }]);
  });

  it('traduit un sticker de bibliothèque de son propriétaire vers son identifiant opaque', async () => {
    const { refs } = await translateLegacyIdentityKeys(depsOf(), { ownerId: OWNER, keys: [`library:${ROW}`] });
    expect(refs).toEqual([{ kind: 'user', id: PUBLIC_ID, alt: 'chat qui danse' }]);
  });

  it('un sticker de bibliothèque sans description publiable prend l’emoji de repli', async () => {
    const { refs } = await translateLegacyIdentityKeys(depsOf({ owned: { publicId: PUBLIC_ID, description: null } }), { ownerId: OWNER, keys: [`library:${ROW}`] });
    expect(refs).toEqual([{ kind: 'user', id: PUBLIC_ID, alt: LIBRARY_STICKER_FALLBACK_ALT }]);
  });

  it.each([
    ['d’un autre compte', 'f'.repeat(24)],
    ['d’un appelant sans compte', null],
  ])('le sticker de bibliothèque %s rend null, comme une ligne inconnue', async (_label, ownerId) => {
    const { refs, unknown } = await translateLegacyIdentityKeys(depsOf(), { ownerId, keys: [`library:${ROW}`] });
    expect(refs).toEqual([null]);
    expect(unknown).toBe(1);
  });

  it('lit les stickers de bibliothèque d’un lot en UNE fois', async () => {
    const lookups: (readonly string[])[] = [];
    await translateLegacyIdentityKeys(depsOf({ lookups }), { ownerId: OWNER, keys: [`library:${ROW}`, 'emoji:👋', `library:${'d'.repeat(24)}`] });
    expect(lookups).toEqual([[ROW, 'd'.repeat(24)]]);
  });

  it.each(['__proto__:x', 'constructor:x', 'toString:x', 'hasOwnProperty:x', 'valueOf:x'])(
    'une clé nommée comme une propriété du prototype (%s) rend null, sans faire tomber le lot',
    async (key) => {
      const { refs, unknown } = await translateLegacyIdentityKeys(depsOf(), { ownerId: OWNER, keys: [key, 'emoji:👋'] });
      expect(refs).toEqual([null, { kind: 'emoji', key: '1f44b' }]);
      expect(unknown).toBe(1);
    },
  );

  it('une identité inconnue rend null, à sa place, et elle est comptée', async () => {
    const { refs, unknown } = await translateLegacyIdentityKeys(depsOf(), {
      ownerId: OWNER,
      keys: ['mee:inexistant', 'template:pack.chats-de-lea.absent', 'template:pack.inconnu.x', 'catalogue:mee.duo-a-bientot', 'bizarre', 42, 'emoji:', 'mee:duo-a-bientot'],
    });
    expect(refs.map((ref) => ref?.kind ?? null)).toEqual([null, null, null, null, null, null, null, 'pack']);
    expect(unknown).toBe(7);
  });

  it('lit le manifeste courant d’un pack une fois par lot', async () => {
    const reads: string[] = [];
    await translateLegacyIdentityKeys(depsOf({ reads }), { ownerId: OWNER, keys: ['mee:duo-a-bientot', 'mee:duo-a-bientot', 'template:mee.duo-a-bientot'] });
    expect(reads).toEqual(['mee-et-meo']);
  });

  it('expose la traduction d’une identité seule, pour la normalisation et la migration des messages', async () => {
    await expect(translateLegacyStickerIdentity(depsOf(), { family: 'template', templateId: 'cat.animes.aura' }, null)).resolves.toEqual({
      kind: 'pack', pack: 'animes', rev: 2, key: 'aura', alt: '✨',
    });
  });
});

describe('readLegacyIdentityKey — la grammaire des clés de client', () => {
  it('refuse une clé trop longue ou sans famille', () => {
    expect(readLegacyIdentityKey(`emoji:${'a'.repeat(300)}`)).toBeNull();
    expect(readLegacyIdentityKey(':x')).toBeNull();
    expect(readLegacyIdentityKey('library:pas-un-objectid')).toBeNull();
  });

  it('borne un lot à deux cents clés', () => {
    expect(LEGACY_IDENTITY_BATCH_MAX).toBe(200);
  });
});
