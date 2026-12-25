/**
 * #26352 — un pack de stickers RETIRÉ DE L'OFFRE quitte les boutiques, sans
 * rien casser de ce qui a déjà été envoyé ou installé (décision porteur du
 * 2026-12-24 : « on n'a pas besoin de boutique d'exemple »).
 *
 * La ligne `exemple-meeshy` reste en base là où elle a été publiée : aucune
 * route ne retire un pack de tiers approuvé. La règle se lit donc à la lecture,
 * au seul endroit qui LISTE les packs publiés (`prismaStickerPackStore.catalogue`) :
 *   - qui ne le tient pas ne le voit dans aucune liste (boutique des stickers,
 *     vitrine unique, boutiques d'un créateur) ;
 *   - qui l'a installé le garde dans ses listes, donc dans « Mes packs », et
 *     peut le retirer ;
 *   - détail, installés, installation et retrait par le slug répondent comme
 *     avant : un sticker déjà envoyé reste lisible ;
 *   - son nom ne se reprend pas : une proposition neuve sous ce slug est refusée.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import type { PackPublisherRef } from '@meeshy/shared/types/pack-publisher';
import { PackCatalog } from '../../../../services/packs/PackCatalog';
import { EMPTY_PACK_INDEX } from '../../../../services/packs/PackIndex';
import { countMyPacks, type ShopCatalogs } from '../../../../services/packs/myPacksCount';
import { publisherShops } from '../../../../services/packs/publisherShops';
import { RETIRED_STICKER_PACK_SLUGS, isRetiredStickerPack, listedStickerPacks } from '../../../../services/packs/retiredStickerPacks';
import { stickerPackSpec } from '../../../../services/packs/stickerPackSpec';
import { StickerPacks } from '../../../../services/stickers/StickerPacks';
import { servedShopPacks } from '../../../../routes/packs-shop';
import { memoryPrisma } from '../../routes/sticker-packs.harness';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const OFFICIAL = '68b0000000000000000000d4';
const AT = new Date('2026-12-24T09:00:00.000Z');
const RETIRED = 'exemple-meeshy';
const LIVE = 'chats-de-paris';

const reader = (userId: string) => ({ userId, canModerate: false });

function world() {
  const db = memoryPrisma();
  const seed = (id: string, slug: string, name: string, installCount: number) => {
    db.packs.push({ id, slug, name, description: 'd', author: 'Studio', submitterId: OFFICIAL, status: 'approved', reviewNote: null, installCount, createdAt: AT });
    db.items.push({ id: `${id.slice(0, 23)}9`, packId: id, key: 'coucou', title: 'Coucou', emoji: '👋', kind: 'static', mimeType: 'image/webp', filePath: `sticker-packs/${slug}/coucou.webp`, width: 512, height: 512, zones: null, position: 0 });
  };
  seed('68b0000000000000000000e1', RETIRED, 'Exemple · Meeshy', 9);
  seed('68b0000000000000000000f1', LIVE, 'Chats de Paris', 2);
  const catalog = new PackCatalog({ prisma: db.prisma, spec: stickerPackSpec(db.prisma), now: () => AT });
  const catalogs: ShopCatalogs = { sticker: { catalogue: (userId) => catalog.vitrine(userId) } };
  return { db, catalog, catalogs, shop: servedShopPacks(catalogs, EMPTY_PACK_INDEX) };
}

const slugsOf = (packs: readonly object[]): readonly string[] => packs.map((pack) => (pack as { readonly slug: string }).slug);
const communitySlugs = (packs: readonly object[]): readonly string[] => slugsOf(packs).filter((slug) => slug === RETIRED || slug === LIVE);

describe('la règle : un pack retiré de l’offre n’est listé qu’à qui le tient (#26352)', () => {
  it('le pack d’exemple du staging est retiré de l’offre, et lui seul', () => {
    expect(RETIRED_STICKER_PACK_SLUGS).toEqual([RETIRED]);
    expect(isRetiredStickerPack(RETIRED)).toBe(true);
    expect(isRetiredStickerPack(LIVE)).toBe(false);
  });

  it('garde l’ordre reçu, écarte le pack retiré, sauf pour qui l’a installé', () => {
    const rows = [{ slug: RETIRED }, { slug: LIVE }];

    expect(listedStickerPacks(rows, () => false)).toEqual([{ slug: LIVE }]);
    expect(listedStickerPacks(rows, (slug) => slug === RETIRED)).toEqual(rows);
  });
});

describe('qui ne tient pas le pack retiré ne le voit dans aucune liste', () => {
  it('ni la boutique des stickers, ni la vitrine unique : le pack publié voisin y reste', async () => {
    const { catalog, shop } = world();

    expect(communitySlugs(await catalog.catalogue(ALICE))).toEqual([LIVE]);
    expect(communitySlugs(await catalog.vitrine(ALICE))).toEqual([LIVE]);
    expect(communitySlugs((await shop(ALICE, ['sticker']))[0].packs)).toEqual([LIVE]);
  });

  it('ni les boutiques de son créateur', async () => {
    const { catalog, shop } = world();
    const publisher = (await catalog.detail(RETIRED, reader(ALICE)))?.publisher as PackPublisherRef;
    expect(publisher).toBeDefined();

    const shops = await publisherShops({ shopPacks: shop, examples: async () => ({ examples: [] }) }, { publisher, userId: ALICE, wanted: null });

    expect(shops.shops.flatMap((entry) => slugsOf(entry.packs))).toEqual([LIVE]);
  });

});

describe('ce qui a été envoyé ou installé continue de se lire', () => {
  it('le détail répond par le slug, avec ses stickers : un sticker déjà envoyé reste lisible', async () => {
    const { catalog } = world();

    const detail = await catalog.detail(RETIRED, reader(ALICE));

    expect(detail).toMatchObject({ slug: RETIRED, name: 'Exemple · Meeshy', status: 'approved', installed: false, itemCount: 1 });
    expect(detail?.items.map((item) => item.key)).toEqual(['coucou']);
  });

  it('qui l’a installé le garde : installés, listes et « Mes packs » le portent ; les autres lecteurs ne le voient toujours pas', async () => {
    const { catalog, catalogs, shop, db } = world();
    db.choices.push({ id: '68b0000000000000000000c9', userId: ALICE, packSlug: RETIRED, installedAt: AT, updatedAt: AT });

    expect(slugsOf(await catalog.installed(ALICE))).toContain(RETIRED);
    expect(communitySlugs(await catalog.catalogue(ALICE))).toEqual([RETIRED, LIVE]);
    expect((await catalog.vitrine(ALICE)).find((pack) => pack.slug === RETIRED)).toMatchObject({ installed: true });
    expect(communitySlugs((await shop(ALICE, ['sticker']))[0].packs)).toEqual([RETIRED, LIVE]);
    expect(await countMyPacks({ catalogs, userId: ALICE })).toBe(4);

    expect(communitySlugs(await catalog.catalogue(BOB))).toEqual([LIVE]);
    expect(await countMyPacks({ catalogs, userId: BOB })).toBe(3);
  });

  it('il se retire, et quitte alors les listes de ce lecteur ; il se réinstalle par son slug', async () => {
    const { catalog, db } = world();
    db.choices.push({ id: '68b0000000000000000000c9', userId: ALICE, packSlug: RETIRED, installedAt: AT, updatedAt: AT });

    const removed = await catalog.setInstalled(ALICE, RETIRED, false);

    expect(removed).toMatchObject({ kind: 'done', pack: { slug: RETIRED, installed: false } });
    expect(slugsOf(await catalog.installed(ALICE))).not.toContain(RETIRED);
    expect(communitySlugs(await catalog.catalogue(ALICE))).toEqual([LIVE]);

    expect(await catalog.setInstalled(ALICE, RETIRED, true)).toMatchObject({ kind: 'done', pack: { slug: RETIRED, installed: true } });
    expect(slugsOf(await catalog.installed(ALICE))).toContain(RETIRED);
  });
});

describe('le nom d’un pack retiré ne se reprend pas', () => {
  const manifest = (slug: string) => ({
    slug,
    name: 'Un pack neuf',
    description: 'Proposé après le retrait.',
    author: 'Studio Minou',
    items: [
      { key: 'bonjour', title: 'Bonjour', emoji: '👋', kind: 'static', asset: 'bonjour.png' },
      { key: 'dodo', title: 'Dodo', emoji: '😴', kind: 'static', asset: 'dodo.png' },
      { key: 'bravo', title: 'Bravo', emoji: '🎉', kind: 'static', asset: 'bravo.png' },
    ],
  });
  const reservedSlug = { kind: 'invalid', problems: [{ path: 'slug', code: 'reserved-slug' }] };

  it('une proposition neuve sous ce slug est refusée, là même où aucune ligne ne le porte', async () => {
    const db = memoryPrisma();
    const packs = new StickerPacks({ prisma: db.prisma, files: { write: async () => undefined, remove: async () => undefined } });

    expect(await packs.submit(ALICE, manifest(RETIRED), new Map())).toEqual(reservedSlug);
    expect(await packs.submit(ALICE, manifest(LIVE), new Map())).not.toEqual(reservedSlug);
    expect(db.packs).toEqual([]);
  });
});
