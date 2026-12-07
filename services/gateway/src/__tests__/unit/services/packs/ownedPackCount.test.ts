/**
 * `countOwnedPacks` — « Mes packs » de « Mes contenus » (#19398) : les packs que
 * le titulaire POSSÈDE par une ligne (achat, jeu, octroi, événement) et qui
 * existent encore. Un pack retiré du registre, une clé illisible ou un pack
 * communautaire non approuvé ne comptent pas ; une clé doublée compte une fois.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { countOwnedPacks } from '../../../../services/packs/ownedPackCount';

const USER = '68b000000000000000000001';
const OTHER = '68b000000000000000000002';

type Row = { userId: string; packKey: string };

function prismaOf(options: { ownership: readonly Row[]; approvedStickerSlugs?: readonly string[] }) {
  return {
    userPackOwnership: {
      findMany: async (args: { where: { userId: string } }) => options.ownership.filter((row) => row.userId === args.where.userId),
    },
    stickerPack: {
      findMany: async (args: { where: { slug: { in: string[] }; status: string } }) =>
        (options.approvedStickerSlugs ?? []).filter((slug) => args.where.slug.in.includes(slug) && args.where.status === 'approved').map((slug) => ({ slug })),
    },
  } as never;
}

const indexOf = (served: Readonly<Record<string, readonly string[]>>) =>
  ({ entries: (domain: string) => (served[domain] ?? []).map((slug) => ({ domain, slug })) }) as never;

describe('countOwnedPacks', () => {
  it('compte les packs possédés encore au registre, tous domaines confondus', async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({ ownership: [{ userId: USER, packKey: 'avatar-ring.aurore' }, { userId: USER, packKey: 'banner-frame.dunes' }] }),
      index: indexOf({ 'avatar-ring': ['aurore'], 'banner-frame': ['dunes'] }),
      userId: USER,
    });

    expect(total).toBe(2);
  });

  it('un pack retiré du registre ne compte plus', async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({ ownership: [{ userId: USER, packKey: 'avatar-ring.aurore' }, { userId: USER, packKey: 'avatar-ring.disparu' }] }),
      index: indexOf({ 'avatar-ring': ['aurore'] }),
      userId: USER,
    });

    expect(total).toBe(1);
  });

  it("ne compte jamais la possession d'un autre titulaire", async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({ ownership: [{ userId: OTHER, packKey: 'avatar-ring.aurore' }] }),
      index: indexOf({ 'avatar-ring': ['aurore'] }),
      userId: USER,
    });

    expect(total).toBe(0);
  });

  it('une clé doublée par une ligne héritée compte une fois', async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({ ownership: [{ userId: USER, packKey: 'avatar-ring.aurore' }, { userId: USER, packKey: 'avatar-ring.aurore' }] }),
      index: indexOf({ 'avatar-ring': ['aurore'] }),
      userId: USER,
    });

    expect(total).toBe(1);
  });

  it('un pack de stickers intégré compte ; un pack communautaire seulement s’il est approuvé', async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({
        ownership: [
          { userId: USER, packKey: 'mee' },
          { userId: USER, packKey: 'chats-fous' },
          { userId: USER, packKey: 'refuse' },
        ],
        approvedStickerSlugs: ['chats-fous'],
      }),
      index: indexOf({}),
      userId: USER,
    });

    expect(total).toBe(2);
  });

  it('une clé illisible ne compte pas', async () => {
    const total = await countOwnedPacks({
      prisma: prismaOf({ ownership: [{ userId: USER, packKey: 'domaine-inconnu.x' }, { userId: USER, packKey: '' }] }),
      index: indexOf({}),
      userId: USER,
    });

    expect(total).toBe(0);
  });
});
