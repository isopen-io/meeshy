/**
 * `countPagedList` — le compte d'une liste paginée lu en la parcourant
 * (#19398) : il suit les curseurs jusqu'au bout, et s'arrête au plafond de
 * pages plutôt que de boucler sur une liste sans fin.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { COUNT_MAX_PAGES, countPagedList } from '../../../../services/me/countPagedList';

describe('countPagedList', () => {
  it('additionne les pages en suivant les curseurs', async () => {
    const pages = [
      { size: 2, nextCursor: 'b', hasMore: true },
      { size: 3, nextCursor: 'c', hasMore: true },
      { size: 1, nextCursor: null, hasMore: false },
    ];
    const cursors: (string | undefined)[] = [];

    const total = await countPagedList(async (cursor) => {
      cursors.push(cursor);
      return pages[cursors.length - 1] ?? null;
    });

    expect(total).toBe(6);
    expect(cursors).toEqual([undefined, 'b', 'c']);
  });

  it('une liste refusée compte zéro', async () => {
    expect(await countPagedList(async () => null)).toBe(0);
  });

  it('ne lit jamais plus de COUNT_MAX_PAGES pages', async () => {
    let reads = 0;
    const total = await countPagedList(async () => {
      reads += 1;
      return { size: 1, nextCursor: `c${reads}`, hasMore: true };
    });

    expect(reads).toBe(COUNT_MAX_PAGES);
    expect(total).toBe(COUNT_MAX_PAGES);
  });
});
