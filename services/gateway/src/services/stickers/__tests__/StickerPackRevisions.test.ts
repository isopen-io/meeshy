/**
 * LES VERSIONS DES PACKS DE STICKERS OFFICIELS, servies à la demande (#23143,
 * #23144) — l'interface STABLE `StickerPackRevisions` (`revision`, `current`)
 * que lisent la route des manifestes et l'admission d'une référence.
 *
 * L'index ne garde que la RÉFÉRENCE de chaque manifeste ; ses octets se
 * relisent au magasin, se revérifient, se rejugent, et seuls les plus demandés
 * restent en mémoire, en nombre borné.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import type { PackAssetRef, PackDefault } from '@meeshy/shared/types/content-pack';
import { buildPackIndex, type PackIndex } from '../../packs/PackIndex';
import {
  installedStickerPackRevisions,
  officialStickerPackRevisions,
  readStickerPackRevisionFile,
  type StickerPackManifestReader,
} from '../StickerPackRevisions';
import {
  shelve,
  stickerManifestBytes,
  stickerRegistryEntry,
  type MemoryStore,
} from '../../../__tests__/unit/services/packs/sticker-pack-revisions.fixtures';

type CountingReader = { readonly read: StickerPackManifestReader; readonly reads: () => readonly string[] };

const countingReader = (store: MemoryStore): CountingReader => {
  const seen: string[] = [];
  return {
    read: async (manifest) => {
      seen.push(manifest.src);
      return store.get(manifest.src) ?? null;
    },
    reads: () => [...seen],
  };
};

const indexOf = (store: MemoryStore, entries: readonly ReturnType<typeof stickerRegistryEntry>[], stickerRetained: unknown = {}): PackIndex =>
  buildPackIndex({
    registries: [entries],
    retained: [],
    stickerRetained,
    stickerManifest: (manifest: PackAssetRef) => readStickerPackRevisionFile(store.get(manifest.src) ?? null, manifest),
  });

describe('officialStickerPackRevisions — une version se relit au magasin, octet pour octet', () => {
  it('rend les octets du magasin tels quels, leur empreinte, et le manifeste jugé', async () => {
    const store: MemoryStore = new Map();
    const bytes = stickerManifestBytes({ pack: 'coucou', rev: 2 });
    const manifest = shelve(store, bytes);
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 2, manifest)]), read: countingReader(store).read });

    const served = await revisions.revision('coucou', 2);
    expect(served?.bytes.equals(bytes)).toBe(true);
    expect(served?.sha256).toBe(manifest.sha256);
    expect(served?.manifest).toMatchObject({ pack: 'coucou', rev: 2 });
    expect(served?.manifest.items.map((item) => item.key)).toEqual(['coucou', 'bravo', 'merci']);
  });

  it('une version que l’index ne nomme pas ne touche jamais le magasin', async () => {
    const store: MemoryStore = new Map();
    const manifest = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const reader = countingReader(store);
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 2, manifest)]), read: reader.read });

    expect(await revisions.revision('coucou', 1)).toBeNull();
    expect(await revisions.revision('coucou', 3)).toBeNull();
    expect(await revisions.revision('inconnu', 2)).toBeNull();
    expect(await revisions.revision('klipy', 1)).toBeNull();
    expect(reader.reads()).toEqual([]);
  });

  it('un manifeste altéré depuis le démarrage ne se sert pas, et ne se garde pas : restauré, il se sert de nouveau', async () => {
    const store: MemoryStore = new Map();
    const bytes = stickerManifestBytes({ pack: 'coucou', rev: 2 });
    const manifest = shelve(store, bytes);
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 2, manifest)]), read: countingReader(store).read });

    store.set(manifest.src, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from('!')]));
    expect(await revisions.revision('coucou', 2)).toBeNull();
    store.delete(manifest.src);
    expect(await revisions.revision('coucou', 2)).toBeNull();
    store.set(manifest.src, bytes);
    expect((await revisions.revision('coucou', 2))?.sha256).toBe(manifest.sha256);
  });

  it('une version lue reste en mémoire : deux lectures, même simultanées, ne touchent le magasin qu’une fois', async () => {
    const store: MemoryStore = new Map();
    const manifest = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const reader = countingReader(store);
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 2, manifest)]), read: reader.read });

    const [first, second] = await Promise.all([revisions.revision('coucou', 2), revisions.revision('coucou', 2)]);
    const third = await revisions.revision('coucou', 2);
    expect([first, second, third].map((file) => file?.sha256)).toEqual([manifest.sha256, manifest.sha256, manifest.sha256]);
    expect(reader.reads()).toEqual([manifest.src]);
  });

  it('la mémoire est BORNÉE : au-delà, la version la moins récemment demandée se relit', async () => {
    const store: MemoryStore = new Map();
    const a = shelve(store, stickerManifestBytes({ pack: 'alpha', rev: 1 }));
    const b = shelve(store, stickerManifestBytes({ pack: 'beta', rev: 1 }));
    const reader = countingReader(store);
    const shelf = indexOf(store, [stickerRegistryEntry('alpha', 1, a), stickerRegistryEntry('beta', 1, b, { order: 1 })]);
    const revisions = officialStickerPackRevisions({ shelf, read: reader.read, memo: 1 });

    await revisions.revision('alpha', 1);
    await revisions.revision('alpha', 1);
    await revisions.revision('beta', 1);
    await revisions.revision('alpha', 1);
    expect(reader.reads()).toEqual([a.src, b.src, a.src]);
  });
});

describe('officialStickerPackRevisions — la version COURANTE d’un pack', () => {
  it('est celle de son entrée au registre ; une version retenue n’est jamais la courante', async () => {
    const store: MemoryStore = new Map();
    const v1 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1, name: 'Coucou v1' }));
    const v2 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 2, v2)], { 'coucou@1': v1 }), read: countingReader(store).read });

    expect((await revisions.current('coucou'))?.manifest.rev).toBe(2);
    expect((await revisions.revision('coucou', 1))?.manifest.rev).toBe(1);
  });

  it('un pack MASQUÉ garde sa version courante : masquer retire de la boutique, jamais des messages', async () => {
    const store: MemoryStore = new Map();
    const v3 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 3 }));
    const revisions = officialStickerPackRevisions({ shelf: indexOf(store, [stickerRegistryEntry('coucou', 3, v3, { hidden: true })]), read: countingReader(store).read });

    expect((await revisions.current('coucou'))?.manifest.rev).toBe(3);
  });

  it('un pack retiré du registre, ou dont le manifeste ne se lit pas, n’a pas de version courante', async () => {
    const store: MemoryStore = new Map();
    const archived = shelve(store, stickerManifestBytes({ pack: 'archive', rev: 4 }));
    const broken = { ...shelve(store, stickerManifestBytes({ pack: 'casse', rev: 1 })), bytes: 1 };
    const revisions = officialStickerPackRevisions({
      shelf: indexOf(store, [stickerRegistryEntry('casse', 1, broken)], { 'archive@4': archived }),
      read: countingReader(store).read,
    });

    expect(await revisions.current('archive')).toBeNull();
    expect(await revisions.current('casse')).toBeNull();
    expect(await revisions.current('inconnu')).toBeNull();
    expect((await revisions.revision('archive', 4))?.manifest.rev).toBe(4);
  });
});

describe('installedStickerPackRevisions — les paires (slug, rev) des packs installés', () => {
  const setup = () => {
    const store: MemoryStore = new Map();
    const refs = Object.fromEntries(
      ['un', 'deux', 'trois', 'payant'].map((slug, order) => [slug, { manifest: shelve(store, stickerManifestBytes({ pack: slug, rev: order + 1 })), order }]),
    );
    const entries = [
      stickerRegistryEntry('deux', 2, refs.deux.manifest, { order: 0 }),
      stickerRegistryEntry('un', 1, refs.un.manifest, { order: 1 }),
      stickerRegistryEntry('trois', 3, refs.trois.manifest, { order: 2 }),
      stickerRegistryEntry('payant', 4, refs.payant.manifest, { order: 3, price: 50 }),
    ];
    const index = indexOf(store, entries);
    const reader = countingReader(store);
    return { index, reader, revisions: officialStickerPackRevisions({ shelf: index, read: reader.read }) };
  };

  it('se lisent à l’index : aucun manifeste relu au magasin, la mémoire des manifestes reste aux messages', async () => {
    const { index, reader, revisions } = setup();
    const pairs = await installedStickerPackRevisions({ shelf: index, installedSlugs: async () => ['deux', 'un', 'trois'], revisions }, 'u1');
    expect(pairs).toEqual([
      { slug: 'deux', rev: 2 },
      { slug: 'un', rev: 1 },
      { slug: 'trois', rev: 3 },
    ]);
    expect(reader.reads()).toEqual([]);
  });

  it('rend la version courante de chaque pack installé, dans l’ordre de la feuille ; un pack sans version servie n’y figure pas', async () => {
    const { index, revisions } = setup();
    const asked: (readonly PackDefault[])[] = [];
    const pairs = await installedStickerPackRevisions(
      {
        shelf: index,
        installedSlugs: async (_userId, registry) => {
          asked.push(registry);
          return ['deux', 'trois', 'tiers-sans-version', 'un'];
        },
        revisions,
      },
      'u1',
    );

    expect(pairs).toEqual([
      { slug: 'deux', rev: 2 },
      { slug: 'trois', rev: 3 },
      { slug: 'un', rev: 1 },
    ]);
    expect(asked.map((registry) => registry.map((pack) => pack.slug))).toEqual([['deux', 'un', 'trois', 'payant']]);
  });

  it('un pack PAYANT n’y figure jamais, installé ou non : sa possession ne se lit pas encore', async () => {
    const { index, revisions } = setup();
    const pairs = await installedStickerPackRevisions({ shelf: index, installedSlugs: async () => ['payant', 'un'], revisions }, 'u1');
    expect(pairs).toEqual([{ slug: 'un', rev: 1 }]);
  });

  it('un pack installé hors du registre officiel se lit à la source des versions, la seule qu’une source de tiers étendra', async () => {
    const { index } = setup();
    const store: MemoryStore = new Map();
    const ref = shelve(store, stickerManifestBytes({ pack: 'tiers', rev: 7 }));
    const tiers = readStickerPackRevisionFile(store.get(ref.src) ?? null, ref);
    const asked: string[] = [];
    const revisions = {
      revision: async () => null,
      current: async (slug: string) => {
        asked.push(slug);
        return slug === 'tiers' ? tiers : null;
      },
    };
    const pairs = await installedStickerPackRevisions({ shelf: index, installedSlugs: async () => ['un', 'tiers', 'inconnu', 'deux'], revisions }, 'u1');
    expect(pairs).toEqual([
      { slug: 'un', rev: 1 },
      { slug: 'tiers', rev: 7 },
      { slug: 'deux', rev: 2 },
    ]);
    expect(asked).toEqual(['tiers', 'inconnu']);
  });
});
