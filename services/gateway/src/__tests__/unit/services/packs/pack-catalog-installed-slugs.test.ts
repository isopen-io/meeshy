/**
 * `PackCatalog.installedSlugs` (#23143) — les slugs qu'un lecteur a installés,
 * sans leur contenu, sous la MÊME loi que `installed` (`isPackInstalled`) :
 * le défaut de chaque pack d'un registre que l'appelant nomme, corrigé par le
 * choix du lecteur, puis ses autres choix installés. La route des paires
 * (slug, rev) des installés la lit sur le registre OFFICIEL des stickers, que
 * le registre du domaine (les intégrés) ne porte pas.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { PackCatalog } from '../../../../services/packs/PackCatalog';
import { stickerPackSpec } from '../../../../services/packs/stickerPackSpec';
import { memoryPrisma } from '../../routes/sticker-packs.harness';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const AT = new Date('2026-12-10T09:00:00.000Z');

const choice = (userId: string, packSlug: string, installed: boolean, minutes: number) => ({
  id: `${userId}-${packSlug}`,
  userId,
  packSlug,
  installedAt: installed ? AT : null,
  updatedAt: new Date(AT.getTime() + minutes * 60_000),
});

const catalogWith = (rows: readonly ReturnType<typeof choice>[]) => {
  const db = memoryPrisma();
  db.choices.push(...rows);
  return new PackCatalog({ prisma: db.prisma, spec: stickerPackSpec(db.prisma), now: () => AT });
};

const OFFICIAL = [
  { slug: 'coucou', installedByDefault: true },
  { slug: 'fete', installedByDefault: false },
  { slug: 'meteo', installedByDefault: true },
];

describe('PackCatalog.installedSlugs — le registre nommé, puis les autres choix', () => {
  it('sans aucun choix : les packs du registre installés par défaut, dans son ordre', async () => {
    expect(await catalogWith([]).installedSlugs(ALICE, OFFICIAL)).toEqual(['coucou', 'meteo']);
  });

  it('le choix du lecteur corrige le défaut ; ses autres choix installés suivent, ceux d’un autre domaine jamais', async () => {
    const catalog = catalogWith([
      choice(ALICE, 'meteo', false, 1),
      choice(ALICE, 'fete', true, 2),
      choice(ALICE, 'chats-de-paris', true, 3),
      choice(ALICE, 'retire', false, 4),
      choice(ALICE, 'glory-frame.afrique', true, 5),
      choice(BOB, 'coucou', false, 6),
      choice(BOB, 'de-bob', true, 7),
    ]);

    expect(await catalog.installedSlugs(ALICE, OFFICIAL)).toEqual(['coucou', 'fete', 'chats-de-paris']);
    expect(await catalog.installedSlugs(BOB, OFFICIAL)).toEqual(['meteo', 'de-bob']);
  });

  it('un registre vide ne rend que les choix installés', async () => {
    expect(await catalogWith([choice(ALICE, 'mee', true, 1), choice(ALICE, 'meo', false, 2)]).installedSlugs(ALICE, [])).toEqual(['mee']);
  });
});
