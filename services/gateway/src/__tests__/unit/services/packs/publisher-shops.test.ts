/**
 * #24020 — les boutiques d'un créateur : ses packs seulement, rangés par
 * boutique, absentes quand il n'y a rien, chaque pack avec ses exemples lus au
 * contenu même du pack, et l'état d'installation du lecteur intact.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PackAssetRef, PackDomain } from '@meeshy/shared/types/content-pack';
import type { PackIndexEntry } from '@meeshy/shared/types/content-pack-index';
import { MEESHY_PUBLISHER } from '@meeshy/shared/types/pack-publisher';

import { defaultPackExamples, publisherShops, type PackExamplesSource, type ServedShopPacks } from '../../../../services/packs/publisherShops';
import { officialStickerPackRevisions } from '../../../../services/stickers/StickerPackRevisions';
import { assetSha, shelve, stickerManifestBytes, storeRef, variantFile, type MemoryStore } from './sticker-pack-revisions.fixtures';

const STUDIO = { slug: 'studio-lumiere', name: 'Studio Lumière', verified: false, official: false };

const summary = (slug: string, publisher: { readonly slug: string } | undefined, extra: Record<string, unknown> = {}) => ({
  slug,
  name: slug,
  installed: false,
  removable: true,
  ...(publisher === undefined ? {} : { publisher }),
  ...extra,
});

const servedBy =
  (byDomain: Partial<Record<PackDomain, readonly object[]>>): ServedShopPacks & { asked: PackDomain[][] } => {
    const asked: PackDomain[][] = [];
    const served = async (_userId: string, domains: readonly PackDomain[]) => {
      asked.push([...domains]);
      return domains.map((domain) => ({ domain, packs: byDomain[domain] ?? [] }));
    };
    return Object.assign(served, { asked });
  };

const threeExamples: PackExamplesSource = async ({ slug }) => ({ examples: ['a', 'b', 'c'].map((key) => ({ key: `${slug}.${key}`, image: null })) });

describe('publisherShops — les boutiques d’un créateur (#24020)', () => {
  it('ne garde que les packs du créateur demandé, rangés par boutique', async () => {
    const shopPacks = servedBy({
      sticker: [summary('amour', MEESHY_PUBLISHER), summary('tiers', STUDIO)],
      banner: [summary('ciel', MEESHY_PUBLISHER)],
      'avatar-ring': [summary('anneau', MEESHY_PUBLISHER)],
      'glory-frame': [summary('gloire', MEESHY_PUBLISHER)],
    });
    const result = await publisherShops({ shopPacks, examples: threeExamples }, { publisher: MEESHY_PUBLISHER, userId: 'u1', wanted: null });
    expect(result.publisher).toEqual(MEESHY_PUBLISHER);
    expect(result.shops.map((shop) => [shop.shop, shop.packs.map((pack) => pack.slug)])).toEqual([
      ['stickers', ['amour']],
      ['decorations', ['anneau', 'ciel']],
      ['achievements', ['gloire']],
    ]);
  });

  it('une boutique sans création du créateur est ABSENTE, jamais vide', async () => {
    const shopPacks = servedBy({ sticker: [summary('tiers', STUDIO)], 'glory-frame': [summary('gloire', MEESHY_PUBLISHER)] });
    const result = await publisherShops({ shopPacks, examples: threeExamples }, { publisher: STUDIO, userId: 'u1', wanted: null });
    expect(result.shops.map((shop) => shop.shop)).toEqual(['stickers']);
  });

  it('un pack sans éditeur connu n’appartient à aucune boutique de créateur', async () => {
    const shopPacks = servedBy({ sticker: [summary('orphelin', undefined)] });
    const result = await publisherShops({ shopPacks, examples: threeExamples }, { publisher: MEESHY_PUBLISHER, userId: 'u1', wanted: null });
    expect(result.shops).toEqual([]);
  });

  it('garde le résumé servi par la vitrine — installé ou non pour CE lecteur — et y ajoute les exemples', async () => {
    const shopPacks = servedBy({ sticker: [summary('amour', MEESHY_PUBLISHER, { installed: true, version: 3 }), summary('humour', MEESHY_PUBLISHER)] });
    const result = await publisherShops({ shopPacks, examples: threeExamples }, { publisher: MEESHY_PUBLISHER, userId: 'u1', wanted: null });
    const [amour, humour] = result.shops[0]?.packs ?? [];
    expect(amour).toMatchObject({ slug: 'amour', domain: 'sticker', installed: true, removable: true, version: 3 });
    expect(amour?.examples).toHaveLength(3);
    expect(humour).toMatchObject({ slug: 'humour', installed: false });
  });

  it('ne demande à la vitrine que les domaines des boutiques voulues', async () => {
    const shopPacks = servedBy({});
    await publisherShops({ shopPacks, examples: threeExamples }, { publisher: MEESHY_PUBLISHER, userId: 'u1', wanted: ['achievements'] });
    expect(shopPacks.asked).toEqual([['glory-frame']]);
    await publisherShops({ shopPacks, examples: threeExamples }, { publisher: MEESHY_PUBLISHER, userId: 'u1', wanted: null });
    expect(shopPacks.asked[1]).toEqual(['sticker', 'glory-frame', 'avatar-ring', 'banner', 'banner-frame']);
  });
});

// ── Les exemples lus au contenu des packs ───────────────────────────────

const entry = (domain: PackDomain, slug: string, contract: PackAssetRef, version = 1): PackIndexEntry =>
  ({ domain, slug, version, contract, origin: 'official' }) as unknown as PackIndexEntry;

const items = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ key: `s${i}`, variants: [{ lang: '*', format: 'webp' as const, seed: `s${i}` }] }));

function stickerWorld(store: MemoryStore, packs: readonly { readonly slug: string; readonly rev: number; readonly count: number }[]) {
  const entries = packs.map(({ slug, rev, count }) => entry('sticker', slug, shelve(store, stickerManifestBytes({ pack: slug, rev, items: items(count) })), rev));
  const shelf = {
    entries: () => entries,
    stickerRevision: (slug: string, rev: number) => entries.find((candidate) => candidate.slug === slug && candidate.version === rev)?.contract ?? null,
  };
  let reads = 0;
  const revisions = officialStickerPackRevisions({
    shelf,
    read: async (ref) => {
      reads += 1;
      return store.get(ref.src) ?? null;
    },
  });
  return { entries, revisions, reads: () => reads };
}

describe('defaultPackExamples — de 3 à 7 exemples, lus au pack lui-même', () => {
  it('un pack de stickers : ses sept premiers stickers, chacun avec son image', async () => {
    const store: MemoryStore = new Map();
    const world = stickerWorld(store, [{ slug: 'amour', rev: 2, count: 12 }]);
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'sticker' ? world.entries : []), itemKeys: () => [] },
      revisions: world.revisions,
      successorsOf: () => null,
      readStore: async () => null,
    });
    const { examples: served } = await examples({ domain: 'sticker', slug: 'amour' });
    expect(served.map((example) => example.key)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6']);
    expect(served[0]?.image).toBe(`/api/v1/pack-assets/${variantFile('s0', 'webp')}`);
  });

  it('une version se lit UNE fois : ses exemples se gardent', async () => {
    const store: MemoryStore = new Map();
    const world = stickerWorld(store, [{ slug: 'amour', rev: 2, count: 4 }]);
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'sticker' ? world.entries : []), itemKeys: () => [] },
      revisions: officialStickerPackRevisions({ shelf: { entries: () => world.entries, stickerRevision: () => world.entries[0]!.contract }, read: async (ref) => store.get(ref.src) ?? null, memo: 0 }),
      successorsOf: () => null,
      readStore: async () => null,
    });
    const first = await examples({ domain: 'sticker', slug: 'amour' });
    const second = await examples({ domain: 'sticker', slug: 'amour' });
    expect(second).toBe(first);
  });

  it('un ancien pack (#23999) montre les stickers de son premier successeur', async () => {
    const store: MemoryStore = new Map();
    const world = stickerWorld(store, [{ slug: 'mee-emotions', rev: 1, count: 5 }]);
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'sticker' ? world.entries : []), itemKeys: () => [] },
      revisions: world.revisions,
      successorsOf: (slug) => (slug === 'mee' ? ['mee-emotions', 'mee-moments'] : null),
      readStore: async () => null,
    });
    expect((await examples({ domain: 'sticker', slug: 'mee' })).examples.map((example) => example.key)).toEqual(['s0', 's1', 's2', 's3', 's4']);
  });

  it('un pack tiers d’avant les versions montre les stickers de sa table, à l’adresse qu’ils servent déjà', async () => {
    const examples = defaultPackExamples({
      index: { entries: () => [], itemKeys: () => [] },
      revisions: { current: async () => null, revision: async () => null },
      successorsOf: () => null,
      readStore: async () => null,
      legacyStickerItems: async (slug) => (slug === 'chats' ? [{ key: 'miaou', fileUrl: '/api/v1/sticker-packs/chats/miaou' }, { key: 'ronron', fileUrl: null }] : []),
    });
    expect((await examples({ domain: 'sticker', slug: 'chats' })).examples).toEqual([
      { key: 'miaou', image: '/api/v1/sticker-packs/chats/miaou' },
      { key: 'ronron', image: null },
    ]);
  });

  it('un pack de cadres de gloire : la vignette de ses premiers cadres, lue à son contrat vérifié', async () => {
    const thumb = (seed: string) => ({ src: `${assetSha(seed).slice(0, 16)}.webp`, bytes: 1024, sha256: assetSha(seed) });
    const frames = Array.from({ length: 9 }, (_, i) => ({ id: `gloire.f${i}`, usage: { kind: 'achievement' }, thumb: thumb(`f${i}`), i18n: { name: `f${i}.name` } }));
    const bytes = Buffer.from(JSON.stringify({ schema: 1, frames }));
    const contract = storeRef(bytes, 'json');
    const gloire = entry('glory-frame', 'gloire', contract);
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'glory-frame' ? [gloire] : []), itemKeys: () => [] },
      revisions: { current: async () => null, revision: async () => null },
      successorsOf: () => null,
      readStore: async (ref) => (ref.src === contract.src ? bytes : null),
    });
    const served = (await examples({ domain: 'glory-frame', slug: 'gloire' })).examples;
    expect(served).toHaveLength(7);
    expect(served[0]).toEqual({ key: 'gloire.f0', image: `/api/v1/pack-assets/${thumb('f0').src}` });
  });

  it('un contrat altéré ne sert aucun exemple', async () => {
    const contract = { src: 'aaaaaaaaaaaaaaaa.json', bytes: 2, sha256: 'a'.repeat(64) };
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'glory-frame' ? [entry('glory-frame', 'gloire', contract)] : []), itemKeys: () => [] },
      revisions: { current: async () => null, revision: async () => null },
      successorsOf: () => null,
      readStore: async () => Buffer.from('{}'),
    });
    expect((await examples({ domain: 'glory-frame', slug: 'gloire' })).examples).toEqual([]);
  });

  it('un pack de bannière ou de contour : les clés de ses modèles et le contrat qui les dessine', async () => {
    const contract = { src: 'bbbbbbbbbbbbbbbb.json', bytes: 10, sha256: 'b'.repeat(64) };
    const ciel = entry('banner', 'ciel', contract);
    const examples = defaultPackExamples({
      index: { entries: (domain) => (domain === 'banner' ? [ciel] : []), itemKeys: () => ['aube', 'midi', 'soir'] },
      revisions: { current: async () => null, revision: async () => null },
      successorsOf: () => null,
      readStore: async () => null,
      communityAppearance: async (domain, slug) => (domain === 'avatar-ring' && slug === 'tiers' ? { keys: ['r1', 'r2', 'r3', 'r4'], contract } : null),
    });
    expect(await examples({ domain: 'banner', slug: 'ciel' })).toEqual({
      examples: [{ key: 'aube', image: null }, { key: 'midi', image: null }, { key: 'soir', image: null }],
      contract,
    });
    expect((await examples({ domain: 'avatar-ring', slug: 'tiers' })).examples.map((example) => example.key)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(await examples({ domain: 'avatar-ring', slug: 'inconnu' })).toEqual({ examples: [] });
  });
});
