/**
 * Un pack de stickers OFFICIEL versionné s'installe et se retire au geste de l'utilisateur (#23246, #23735).
 *
 * Directive du porteur du 2026-12-13 : aucun pack ne se télécharge sans geste. Le registre officiel est lu
 * depuis l'index (`sticker-packs/packs.json`), à côté du registre du domaine (les intégrés), jamais à sa
 * place : la boutique `/sticker-packs` et `/installed` restent figées à l'octet, la vitrine unique
 * `/packs/shop` montre les officiels (`vitrine`), et `PUT`/`DELETE` écrivent leur choix selon leur loi.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { PackCatalog } from '../../../../services/packs/PackCatalog';
import { buildPackIndex } from '../../../../services/packs/PackIndex';
import { stickerPackSpec } from '../../../../services/packs/stickerPackSpec';
import { readStickerPackRevisionFile } from '../../../../services/stickers/StickerPackRevisions';
import { memoryPrisma } from '../../routes/sticker-packs.harness';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from './sticker-pack-revisions.fixtures';

const ALICE = '68b0000000000000000000a1';
const AT = new Date('2026-12-13T09:00:00.000Z');

function officialIndex() {
  const store: MemoryStore = new Map();
  const kawaii = shelve(store, stickerManifestBytes({ pack: 'kawaii', rev: 1, name: 'Kawaii' }));
  const archive = shelve(store, stickerManifestBytes({ pack: 'archive', rev: 1, name: 'Archive' }));
  const parDefaut = shelve(store, stickerManifestBytes({ pack: 'par-defaut', rev: 3, name: 'Par défaut' }));
  return buildPackIndex({
    registries: [
      [
        stickerRegistryEntry('kawaii', 1, kawaii, {
          order: 3,
          installedByDefault: false,
          names: { fr: { name: 'Kawaii', description: 'Tout mignon.' }, en: { name: 'Kawaii', description: 'So cute.' } },
        }),
        stickerRegistryEntry('archive', 1, archive, { order: 4, installedByDefault: false, hidden: true }),
        stickerRegistryEntry('par-defaut', 3, parDefaut, { order: 5, installedByDefault: true, removable: false }),
      ],
    ],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
}

const catalogWithOfficial = () => {
  const db = memoryPrisma();
  const index = officialIndex();
  const catalog = new PackCatalog({ prisma: db.prisma, spec: stickerPackSpec(db.prisma, undefined, () => index), now: () => AT });
  return { db, catalog, index };
};

const OFFICIAL_DEFAULTS = (index: ReturnType<typeof officialIndex>) =>
  index.entries('sticker').map(({ slug, installedByDefault }) => ({ slug, installedByDefault }));

describe('un pack officiel versionné : installer et retirer au geste (#23246)', () => {
  it('PUT installe un pack officiel non installé par défaut, et la paire des installés le compte', async () => {
    const { catalog, index } = catalogWithOfficial();
    expect(await catalog.installedSlugs(ALICE, OFFICIAL_DEFAULTS(index))).toEqual(['par-defaut']);

    const outcome = await catalog.setInstalled(ALICE, 'kawaii', true);

    expect(outcome.kind).toBe('done');
    expect(outcome.kind === 'done' && outcome.pack).toMatchObject({ slug: 'kawaii', name: 'Kawaii', installed: true, builtin: false, itemCount: 3 });
    expect(await catalog.installedSlugs(ALICE, OFFICIAL_DEFAULTS(index))).toEqual(['kawaii', 'par-defaut']);
  });

  it('DELETE retire un pack officiel installé', async () => {
    const { catalog, index } = catalogWithOfficial();
    await catalog.setInstalled(ALICE, 'kawaii', true);

    const outcome = await catalog.setInstalled(ALICE, 'kawaii', false);

    expect(outcome.kind).toBe('done');
    expect(await catalog.installedSlugs(ALICE, OFFICIAL_DEFAULTS(index))).toEqual(['par-defaut']);
  });

  it('un pack officiel non retirable refuse le retrait ; un pack masqué ne s’installe pas', async () => {
    const { catalog } = catalogWithOfficial();

    expect((await catalog.setInstalled(ALICE, 'par-defaut', false)).kind).toBe('not-removable');
    expect((await catalog.setInstalled(ALICE, 'archive', true)).kind).toBe('not-found');
  });

  it('sans registre officiel, un slug officiel reste inconnu', async () => {
    const db = memoryPrisma();
    const catalog = new PackCatalog({ prisma: db.prisma, spec: stickerPackSpec(db.prisma), now: () => AT });

    expect((await catalog.setInstalled(ALICE, 'kawaii', true)).kind).toBe('not-found');
  });
});

describe('la vitrine montre les packs officiels, la boutique du domaine ne change pas (#23246)', () => {
  it('la vitrine : les intégrés, puis les officiels non masqués dans leur ordre, avec leur état', async () => {
    const { catalog } = catalogWithOfficial();
    await catalog.setInstalled(ALICE, 'kawaii', true);

    const vitrine = await catalog.vitrine(ALICE);

    expect(vitrine.map((pack) => [pack.slug, pack.installed])).toEqual([
      ['mee', true],
      ['meo', true],
      ['mee-et-meo', true],
      ['kawaii', true],
      ['par-defaut', true],
    ]);
    expect(vitrine.find((pack) => pack.slug === 'kawaii')).toMatchObject({ coverUrl: expect.stringMatching(/^\/api\/v1\/pack-assets\/[0-9a-f]{16}\.webp$/) });
  });

  it('la boutique du domaine et les installés ne servent jamais un pack officiel', async () => {
    const { catalog } = catalogWithOfficial();
    await catalog.setInstalled(ALICE, 'kawaii', true);

    expect((await catalog.catalogue(ALICE)).map((pack) => pack.slug)).toEqual(['mee', 'meo', 'mee-et-meo']);
    expect((await catalog.installed(ALICE)).map((pack) => pack.slug)).toEqual(['mee', 'meo', 'mee-et-meo']);
  });
});
