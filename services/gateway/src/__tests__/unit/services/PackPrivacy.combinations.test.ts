/**
 * LES COMBINAISONS D'UN PACK SUIVENT LE COMPTE QUI LES A DÉCLARÉES (#22861).
 *
 * Un créateur écrit, avec son pack, quels stickers se complètent et ce que
 * leur réunion affiche. C'est une donnée qu'il a déposée : l'export de ses
 * propositions (#10151) la rend telle qu'il l'a écrite.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { exportPackData } from '../../../services/packs/PackPrivacy';
import { fakePackDb, type Row } from './pack-privacy.fakes';

const CREATEUR = '507f1f77bcf86cd799439011';
const AT = new Date('2026-12-08T10:00:00.000Z');
const CALIN = { key: 'calin', a: 'calin-a', b: 'calin-b', fusion: 'calin-entier' };

const pack = (id: string, slug: string, over: Row | Record<string, unknown> = {}): Row => ({
  id, slug, name: `Pack ${slug}`, description: `Le pack ${slug}`, author: 'Studio Miel', submitterId: CREATEUR,
  status: 'pending', reviewNote: null, reviewerId: null, reviewedAt: null, installCount: 0, createdAt: AT,
  ...over,
});

const exported = async (rows: readonly Row[]) => {
  const db = fakePackDb({ stickerPack: [...rows], stickerPackItem: [] });
  const data = await exportPackData(db as never, CREATEUR, { limit: 500, offset: 0 });
  return data.submissions.items;
};

describe('exportPackData — les combinaisons d’un pack proposé', () => {
  it('exports the combinations of a pack as its creator declared them', async () => {
    const [submission] = await exported([pack('p1', 'ours', { combinations: [CALIN] })]);
    expect(submission).toEqual(expect.objectContaining({ slug: 'ours', combinations: [CALIN] }));
  });

  it('exports a pack without combinations as it always was', async () => {
    const [submission] = await exported([pack('p2', 'miel')]);
    expect(submission?.combinations ?? null).toBeNull();
  });
});
