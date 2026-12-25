import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import { readStickerPackRevision, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';

import type { StickerRevisionStore } from '@/lib/sticker-store/revisions';

import { createStickerRefWarmer, stickerRefOfIncoming } from './warm-sticker-refs';

const vectors = JSON.parse(
  readFileSync(new URL('../../../../../packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json', import.meta.url), 'utf8'),
) as { readonly base: unknown };

const revision = (): StickerPackRevision => {
  const reading = readStickerPackRevision(vectors.base);
  if (!reading.ok) throw new Error('le manifeste de base des vecteurs doit se lire');
  return reading.revision;
};

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const bench = (served: StickerPackRevision | null = revision()) => {
  const manifests: string[] = [];
  const films: string[] = [];
  const images: string[] = [];
  const revisions: StickerRevisionStore = {
    peek: () => undefined,
    load: async (pack, rev) => {
      manifests.push(`${pack}@${rev}`);
      return served;
    },
  };
  const warm = createStickerRefWarmer({
    revisions,
    film: (asset) => ({ key: asset.sha256, load: async () => (films.push(asset.src), new Uint8Array([1])) }),
    image: (src) => void images.push(src),
    capacity: 2,
  });
  return { warm, manifests, films, images };
};

const MIAOU = { kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'miaou', alt: '🐱' } as const;
const RONRON = { kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'ronron', alt: '😺' } as const;

describe('le sticker d’un message qui arrive se lit d’avance (#26350)', () => {
  test('un film : son manifeste puis ses octets sont lus avant que la rangée paraisse', async () => {
    const { warm, manifests, films, images } = bench();
    warm(MIAOU, ['fr']);
    await settle();
    expect(manifests).toEqual(['chats-mignons@3']);
    expect(films).toEqual(['319ecaad3bf241dd.lottie']);
    expect(images).toEqual([]);
  });

  test('une image WebP : son adresse est demandée, pas un film', async () => {
    const { warm, films, images } = bench();
    warm(RONRON, ['fr']);
    await settle();
    expect(films).toEqual([]);
    expect(images).toEqual(['acb957f18d7fecb9.webp']);
  });

  test('la même référence pour le même prisme ne se relit pas ; un autre prisme, si', async () => {
    const { warm, manifests } = bench();
    warm(MIAOU, ['fr']);
    warm(MIAOU, ['fr']);
    warm(MIAOU, ['en']);
    await settle();
    expect(manifests).toHaveLength(2);
  });

  test('la mémoire des références lues est bornée : la plus ancienne se relira', async () => {
    const { warm, manifests } = bench();
    warm(MIAOU, ['fr']);
    warm(RONRON, ['fr']);
    warm({ ...MIAOU, key: 'carte' }, ['fr']);
    warm(MIAOU, ['fr']);
    await settle();
    expect(manifests).toHaveLength(4);
  });

  test('un manifeste injoignable ou un item inconnu ne lit rien, et la référence se retentera', async () => {
    const absent = bench(null);
    absent.warm(MIAOU, ['fr']);
    await settle();
    absent.warm(MIAOU, ['fr']);
    await settle();
    expect(absent.manifests).toHaveLength(2);
    expect(absent.films).toEqual([]);
    const unknown = bench();
    unknown.warm({ ...MIAOU, key: 'inconnu' }, ['fr']);
    await settle();
    expect(unknown.films).toEqual([]);
    expect(unknown.images).toEqual([]);
  });

  test('seule une référence de pack se lit d’avance : ni bibliothèque, ni fournisseur, ni emoji', async () => {
    const { warm, manifests } = bench();
    warm({ kind: 'user', id: 'a'.repeat(32), alt: 'mon chat' }, ['fr']);
    warm({ kind: 'emoji', key: '1f600' }, ['fr']);
    await settle();
    expect(manifests).toEqual([]);
  });
});

describe('la référence d’une charge de message reçue', () => {
  test('lue à la racine `sticker.ref` par la loi partagée ; une charge sans sticker ou illisible ne rend rien', () => {
    expect(stickerRefOfIncoming({ sticker: { emoji: '🐱', ref: MIAOU } })).toEqual(MIAOU);
    expect(stickerRefOfIncoming({ sticker: { emoji: '🔥' } })).toBeNull();
    expect(stickerRefOfIncoming({ sticker: { ref: { kind: 'pack', pack: '', rev: -1 } } })).toBeNull();
    expect(stickerRefOfIncoming({ content: 'bonjour' })).toBeNull();
    expect(stickerRefOfIncoming(null)).toBeNull();
  });
});
