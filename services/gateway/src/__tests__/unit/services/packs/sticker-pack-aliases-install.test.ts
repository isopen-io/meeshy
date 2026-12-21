/**
 * Un pack de stickers d'HIER reste installé sous ses nouveaux noms (#23999) : le découpage thématique remplace
 * `meeshy-fait-main` par `amour`, `humour`, … sans aucune migration des lignes `UserStickerPack`. Le choix gardé
 * sous l'ancien slug vaut pour chacun de ses successeurs qui n'a pas le sien ; un ancien client qui installe ou
 * retire l'ancien slug agit sur ses successeurs.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { parseStickerPackAliases } from '@meeshy/shared/types/sticker-pack-aliases';
import { PackCatalog } from '../../../../services/packs/PackCatalog';
import { buildPackIndex } from '../../../../services/packs/PackIndex';
import { stickerPackSpec } from '../../../../services/packs/stickerPackSpec';
import { readStickerPackRevisionFile } from '../../../../services/stickers/StickerPackRevisions';
import { memoryPrisma } from '../../routes/sticker-packs.harness';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from './sticker-pack-revisions.fixtures';

const ALICE = '68b0000000000000000000a1';
const AT = new Date('2026-12-15T09:00:00.000Z');

const ALIASES = parseStickerPackAliases({
  version: 1,
  publisher: 'meeshy',
  packs: {
    'meeshy-fait-main': { dir: 'fait-main', successors: ['amour', 'humour'] },
    mee: { dir: 'mee', successors: ['mee-emotions', 'mee-moments'] },
  },
  items: { 'fait-main.coeur': 'amour/coeur', 'fait-main.rire': 'humour/rire' },
})!;

function officialIndex() {
  const store: MemoryStore = new Map();
  const entry = (slug: string, order: number) =>
    stickerRegistryEntry(slug, 1, shelve(store, stickerManifestBytes({ pack: slug, rev: 1, name: slug })), { order, installedByDefault: false });
  return buildPackIndex({
    registries: [[entry('amour', 1), entry('humour', 2), entry('geek', 3)]],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
}

const choice = (packSlug: string, installed: boolean, minutes: number) => ({
  id: `${ALICE}-${packSlug}`,
  userId: ALICE,
  packSlug,
  installedAt: installed ? AT : null,
  updatedAt: new Date(AT.getTime() + minutes * 60_000),
});

const setup = (rows: readonly ReturnType<typeof choice>[] = []) => {
  const db = memoryPrisma();
  db.choices.push(...rows);
  const index = officialIndex();
  const catalog = new PackCatalog({ prisma: db.prisma, spec: stickerPackSpec(db.prisma, undefined, () => index, () => ALIASES), now: () => AT });
  const registry = index.entries('sticker').map(({ slug, installedByDefault }) => ({ slug, installedByDefault }));
  return { db, catalog, registry };
};

describe('un ancien pack installé reste installé sous ses successeurs, sans migration (#23999)', () => {
  it('le choix gardé sous l’ancien slug installe chacun de ses successeurs, et l’ancien slug ne se rend plus', async () => {
    const { catalog, registry } = setup([choice('meeshy-fait-main', true, 1)]);

    expect(await catalog.installedSlugs(ALICE, registry)).toEqual(['amour', 'humour']);
  });

  it('le choix propre d’un successeur l’emporte sur celui de l’ancien pack', async () => {
    const { catalog, registry } = setup([choice('meeshy-fait-main', true, 1), choice('humour', false, 2)]);

    expect(await catalog.installedSlugs(ALICE, registry)).toEqual(['amour']);
  });

  it('un ancien pack retiré laisse ses successeurs retirés', async () => {
    const { catalog, registry } = setup([choice('meeshy-fait-main', false, 1)]);

    expect(await catalog.installedSlugs(ALICE, registry)).toEqual([]);
  });

  it('un ancien client qui installe l’ancien slug installe ses successeurs, ligne par ligne', async () => {
    const { db, catalog, registry } = setup();

    const outcome = await catalog.setInstalled(ALICE, 'meeshy-fait-main', true);

    expect(outcome.kind).toBe('done');
    expect(outcome.kind === 'done' && outcome.pack).toMatchObject({ slug: 'amour', installed: true });
    expect(await catalog.installedSlugs(ALICE, registry)).toEqual(['amour', 'humour']);
    expect(db.choices.map((row) => row.packSlug).sort()).toEqual(['amour', 'humour']);
  });

  it('et qui le retire retire ses successeurs', async () => {
    const { catalog, registry } = setup([choice('amour', true, 1), choice('humour', true, 2)]);

    expect((await catalog.setInstalled(ALICE, 'meeshy-fait-main', false)).kind).toBe('done');
    expect(await catalog.installedSlugs(ALICE, registry)).toEqual([]);
  });

  it('un slug qui n’est ni un pack ni un alias reste introuvable', async () => {
    const { catalog } = setup();

    expect((await catalog.setInstalled(ALICE, 'meeshy-inconnu', true)).kind).toBe('not-found');
  });

  it('les intégrés d’hier (Mee, Meo) gardent leur place dans la boutique figée : leur choix n’est pas déplacé', async () => {
    const { catalog } = setup([choice('mee', true, 1)]);

    const installed = await catalog.installed(ALICE);

    expect(installed.map((pack) => pack.slug)).toEqual(['mee', 'meo', 'mee-et-meo']);
  });
});
