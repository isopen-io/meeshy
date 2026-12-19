/**
 * LE REGISTRE OFFICIEL DU DOMAINE `sticker`, lu par `PackIndex` (#23143, #23144).
 *
 * `packages/shared/design/sticker-packs/packs.json` nomme la version COURANTE de
 * chaque pack (`version` = sa version, `contract` = son manifeste, adressé par
 * son contenu dans le magasin) ; `sticker-packs/retained.json` nomme les
 * versions QUITTÉES qui restent servies, `{ "<slug>@<rev>": <manifeste> }`.
 *
 * Une version est IMMUABLE : son manifeste se lit au magasin, se vérifie contre
 * son empreinte, se juge par `readStickerPackRevision` et doit se dire de CE
 * pack et de CETTE version — sinon rien ne se sert sous son numéro. Ses actifs
 * (`.lottie`, `.webp`) entrent dans la liste blanche du magasin. Une entrée qui
 * reprend une version quittée pour un autre manifeste, ou qui redescend sous
 * elle, tombe : un client qui tient déjà ce numéro ne se mettrait jamais à jour.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import { buildPackIndex, loadPackIndex } from '../../../../services/packs/PackIndex';
import { readStickerPackRevisionFile } from '../../../../services/stickers/StickerPackRevisions';
import {
  shelve,
  stickerManifestBytes,
  stickerRegistryEntry,
  variantFile,
  type MemoryStore,
} from './sticker-pack-revisions.fixtures';

const REPO = resolve(__dirname, '../../../../../../..');

const reader = (store: MemoryStore) => (contract: PackAssetRef) => readStickerPackRevisionFile(store.get(contract.src) ?? null, contract);

const versionsOf = (index: ReturnType<typeof buildPackIndex>) => index.entries('sticker').map((entry) => `${entry.slug}@${entry.version}`);

describe('PackIndex — la version courante d’un pack de stickers officiel', () => {
  it('se lit par (slug, rev) : les octets du magasin, l’empreinte, le manifeste jugé ; ses actifs entrent dans la liste blanche', () => {
    const store: MemoryStore = new Map();
    const contract = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('coucou', 2, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.stickerRevision('coucou', 2)).toEqual(contract);
    expect(index.rejected).toBe(0);

    for (const file of [contract.src, variantFile('coucou', 'lottie'), variantFile('bravo-fr', 'webp'), variantFile('bravo', 'webp'), variantFile('merci', 'lottie')]) {
      expect({ file, served: index.isServedAsset(file) }).toEqual({ file, served: true });
    }
    const [entry] = index.entries('sticker');
    expect(index.itemCount(entry)).toBe(3);
    expect(index.itemKeys(entry)).toEqual(['coucou', 'bravo', 'merci']);
  });

  it('ne sert aucune autre version, ni aucun autre pack, ni un actif qu’aucun manifeste ne nomme', () => {
    const store: MemoryStore = new Map();
    const contract = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('coucou', 2, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.stickerRevision('coucou', 1)).toBeNull();
    expect(index.stickerRevision('coucou', 3)).toBeNull();
    expect(index.stickerRevision('autre', 2)).toBeNull();
    expect(index.isServedAsset(variantFile('jamais-nomme', 'lottie'))).toBe(false);
    expect(index.isServedAsset(variantFile('coucou', 'lottie').toUpperCase())).toBe(false);
  });

  it.each([
    ['altéré sur le disque', (bytes: Buffer) => Buffer.concat([bytes, Buffer.from(' ')])],
    ['absent du magasin', () => null],
  ])('un manifeste %s ne sert rien sous son numéro, n’ouvre aucun actif, et se compte', (_label, damage) => {
    const store: MemoryStore = new Map();
    const bytes = stickerManifestBytes({ pack: 'coucou', rev: 2 });
    const contract = shelve(store, bytes);
    const damaged = damage(bytes);
    if (damaged === null) store.delete(contract.src);
    else store.set(contract.src, damaged);
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('coucou', 2, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.stickerRevision('coucou', 2)).toBeNull();
    expect(index.isServedAsset(variantFile('coucou', 'lottie'))).toBe(false);
    expect(index.itemCount(index.entries('sticker')[0])).toBe(0);
    expect(index.rejected).toBe(1);
  });

  it.each([
    ['d’un autre pack', { pack: 'voisin', rev: 2 }],
    ['d’une autre version', { pack: 'coucou', rev: 3 }],
  ])('un manifeste intègre mais %s ne se sert pas sous ce numéro', (_label, seed) => {
    const store: MemoryStore = new Map();
    const contract = shelve(store, stickerManifestBytes(seed));
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('coucou', 2, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.stickerRevision('coucou', 2)).toBeNull();
    expect(index.stickerRevision(seed.pack, seed.rev)).toBeNull();
    expect(index.isServedAsset(variantFile('coucou', 'lottie'))).toBe(false);
    expect(index.rejected).toBe(1);
  });

  it('un manifeste que la loi du format refuse (un item sans variante pour tous) ne sert rien', () => {
    const store: MemoryStore = new Map();
    const items = [
      { key: 'a', variants: [{ lang: 'fr', format: 'webp' as const, seed: 'a' }] },
      { key: 'b', variants: [{ lang: '*', format: 'webp' as const, seed: 'b' }] },
      { key: 'c', variants: [{ lang: '*', format: 'webp' as const, seed: 'c' }] },
    ];
    const contract = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1, items }));
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('coucou', 1, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.stickerRevision('coucou', 1)).toBeNull();
    expect(index.isServedAsset(variantFile('b', 'webp'))).toBe(false);
  });

  it('un slug réservé (klipy, user, emoji) n’entre jamais au registre, même avec un manifeste qui le porte', () => {
    const store: MemoryStore = new Map();
    const contract = shelve(store, stickerManifestBytes({ pack: 'klipy', rev: 1 }));
    const index = buildPackIndex({ registries: [[stickerRegistryEntry('klipy', 1, contract)]], retained: [], stickerManifest: reader(store) });

    expect(index.entries('sticker')).toEqual([]);
    expect(index.stickerRevision('klipy', 1)).toBeNull();
    expect(index.isServedAsset(contract.src)).toBe(false);
    expect(index.isServedAsset(variantFile('coucou', 'lottie'))).toBe(false);
    expect(index.rejected).toBe(1);
  });
});

describe('PackIndex — les versions QUITTÉES d’un pack de stickers (sticker-packs/retained.json)', () => {
  it('restent servies à côté de la courante : manifeste et actifs', () => {
    const store: MemoryStore = new Map();
    const oldItems = [
      { key: 'coucou', variants: [{ lang: '*', format: 'lottie' as const, seed: 'coucou-v1' }] },
      { key: 'bravo', variants: [{ lang: '*', format: 'webp' as const, seed: 'bravo-v1' }] },
      { key: 'merci', variants: [{ lang: '*', format: 'webp' as const, seed: 'merci-v1' }] },
    ];
    const v1 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1, items: oldItems }));
    const v2 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({
      registries: [[stickerRegistryEntry('coucou', 2, v2)]],
      retained: [],
      stickerRetained: { 'coucou@1': v1 },
      stickerManifest: reader(store),
    });

    expect(versionsOf(index)).toEqual(['coucou@2']);
    expect(index.stickerRevision('coucou', 1)).toEqual(v1);
    expect(index.stickerRevision('coucou', 2)).toEqual(v2);
    for (const file of [v1.src, variantFile('coucou-v1', 'lottie'), variantFile('bravo-v1', 'webp'), v2.src, variantFile('coucou', 'lottie')]) {
      expect({ file, served: index.isServedAsset(file) }).toEqual({ file, served: true });
    }
    expect(index.rejected).toBe(0);
  });

  it('une version retenue sans entrée au registre (un pack retiré) reste servie', () => {
    const store: MemoryStore = new Map();
    const v3 = shelve(store, stickerManifestBytes({ pack: 'archive', rev: 3 }));
    const index = buildPackIndex({ registries: [], retained: [], stickerRetained: { 'archive@3': v3 }, stickerManifest: reader(store) });

    expect(index.entries('sticker')).toEqual([]);
    expect(index.stickerRevision('archive', 3)).toEqual(v3);
    expect(index.isServedAsset(variantFile('merci', 'lottie'))).toBe(true);
  });

  it('une entrée qui reprend une version retenue pour un AUTRE manifeste tombe, comptée ; la retenue reste servie sous son numéro', () => {
    const store: MemoryStore = new Map();
    const kept = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2, name: 'Coucou d’origine' }));
    const rewritten = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2, name: 'Coucou réécrit' }));
    const index = buildPackIndex({
      registries: [[stickerRegistryEntry('coucou', 2, rewritten)]],
      retained: [],
      stickerRetained: { 'coucou@2': kept },
      stickerManifest: reader(store),
    });

    expect(versionsOf(index)).toEqual([]);
    expect(index.stickerRevision('coucou', 2)).toEqual(kept);
    expect(index.isServedAsset(rewritten.src)).toBe(false);
    expect(index.rejected).toBe(1);
  });

  it('une entrée qui redescend SOUS une version retenue tombe aussi', () => {
    const store: MemoryStore = new Map();
    const v1 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1 }));
    const v2 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({
      registries: [[stickerRegistryEntry('coucou', 1, v1)]],
      retained: [],
      stickerRetained: { 'coucou@2': v2 },
      stickerManifest: reader(store),
    });

    expect(versionsOf(index)).toEqual([]);
    expect(index.rejected).toBe(1);
  });

  it('une entrée égale à une version retenue pour le MÊME manifeste (restauration à l’identique) se sert', () => {
    const store: MemoryStore = new Map();
    const v2 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
    const index = buildPackIndex({
      registries: [[stickerRegistryEntry('coucou', 2, v2)]],
      retained: [],
      stickerRetained: { 'coucou@2': v2 },
      stickerManifest: reader(store),
    });

    expect(versionsOf(index)).toEqual(['coucou@2']);
    expect(index.stickerRevision('coucou', 2)).toEqual(v2);
    expect(index.rejected).toBe(0);
  });

  it('se lit fail-closed PAR ENTRÉE : une clé ou un manifeste illisible tombe seul et se compte', () => {
    const store: MemoryStore = new Map();
    const good = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1 }));
    const webp = { ...good, src: `${good.sha256.slice(0, 16)}.webp` };
    const index = buildPackIndex({
      registries: [],
      retained: [],
      stickerRetained: {
        'coucou@1': good,
        coucou: good,
        'coucou@0': good,
        'coucou@01': good,
        'Coucou@1': good,
        'klipy@1': good,
        'webp@1': webp,
        'vide@1': null,
        'tronque@1': { src: good.src, bytes: good.bytes },
        'autre@1': good,
        'coucou@3': { ...good, bytes: good.bytes + 1 },
      },
      stickerManifest: reader(store),
    });

    expect(index.stickerRevision('coucou', 1)).toEqual(good);
    expect(index.stickerRevision('autre', 1)).toBeNull();
    expect(index.stickerRevision('coucou', 3)).toBeNull();
    expect(index.rejected).toBe(10);
  });

  it('une forme autre qu’un objet ne nomme aucune version : rien ne se sert, rien ne se compte', () => {
    for (const stickerRetained of [[], null, 'coucou@1', 42]) {
      const index = buildPackIndex({ registries: [], retained: [], stickerRetained, stickerManifest: () => null });
      expect({ stickerRetained, rejected: index.rejected, served: index.stickerRevision('coucou', 1) }).toEqual({ stickerRetained, rejected: 0, served: null });
    }
  });
});

describe('PackIndex — le registre des stickers se lit depuis le dépôt et le magasin', () => {
  it('lit sticker-packs/packs.json et sticker-packs/retained.json, et les manifestes dans le magasin', () => {
    const design = mkdtempSync(join(tmpdir(), 'meeshy-sticker-design-'));
    const assets = mkdtempSync(join(tmpdir(), 'meeshy-sticker-assets-'));
    try {
      const store: MemoryStore = new Map();
      const v1 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1, name: 'Coucou v1' }));
      const v2 = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
      store.forEach((bytes, src) => writeFileSync(join(assets, src), bytes));
      mkdirSync(join(design, 'sticker-packs'), { recursive: true });
      writeFileSync(join(design, 'sticker-packs/packs.json'), JSON.stringify([stickerRegistryEntry('coucou', 2, v2)]));
      writeFileSync(join(design, 'sticker-packs/retained.json'), JSON.stringify({ 'coucou@1': v1 }));

      const index = loadPackIndex([design], {}, assets);
      expect(versionsOf(index)).toEqual(['coucou@2']);
      expect(index.stickerRevision('coucou', 1)).toEqual(v1);
      expect(index.stickerRevision('coucou', 2)).toEqual(v2);
      expect(index.isServedAsset(variantFile('coucou', 'lottie'))).toBe(true);
      expect(index.rejected).toBe(0);
    } finally {
      [design, assets].forEach((dir) => rmSync(dir, { recursive: true, force: true }));
    }
  });

  it('un retained.json illisible se compte, comme tout fichier de registre illisible', () => {
    const design = mkdtempSync(join(tmpdir(), 'meeshy-sticker-design-'));
    try {
      mkdirSync(join(design, 'sticker-packs'), { recursive: true });
      writeFileSync(join(design, 'sticker-packs/retained.json'), '{ pas du json');
      expect(loadPackIndex([design], {}, design).rejected).toBe(1);
    } finally {
      rmSync(design, { recursive: true, force: true });
    }
  });

  it('le registre du dépôt se lit sans rien refuser, et chaque pack y sert sa version courante', () => {
    const design = join(REPO, 'packages/shared/design');
    expect(['sticker-packs/packs.json', 'sticker-packs/retained.json'].filter((file) => !existsSync(join(design, file)))).toEqual([]);
    const index = loadPackIndex([design], {}, join(REPO, 'services/gateway/assets/packs'));
    expect(index.rejected).toBe(0);
    for (const entry of index.entries('sticker')) {
      expect({ pack: entry.slug, served: index.stickerRevision(entry.slug, entry.version) }).toEqual({ pack: entry.slug, served: entry.contract });
    }
  });
});
