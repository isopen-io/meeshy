import { describe, expect, test } from 'bun:test';

import { EMPTY_PAGES_FOLLOWED, firstAnsweringPage } from './first-answering-page';

type Page = { readonly rows: readonly string[]; readonly next: string | null };
const next = (page: Page) => (page.rows.length === 0 ? page.next : null);

const reader = (pages: Readonly<Record<string, Page>>) => {
  const asked: (string | null)[] = [];
  const read = async (cursor: string | null): Promise<Page> => {
    asked.push(cursor);
    return pages[cursor ?? 'first'] ?? { rows: [], next: null };
  };
  return { asked, read };
};

describe('firstAnsweringPage (#26907)', () => {
  test('suit une page vide jusqu’à celle qui répond', async () => {
    const { asked, read } = reader({ first: { rows: [], next: 'a' }, a: { rows: [], next: 'b' }, b: { rows: ['m1'], next: 'c' } });
    expect(await firstAnsweringPage(read, next)).toEqual({ rows: ['m1'], next: 'c' });
    expect(asked).toEqual([null, 'a', 'b']);
  });

  test('ne suit ni une page qui répond, ni la dernière', async () => {
    const answering = reader({ first: { rows: ['m1'], next: 'a' } });
    await firstAnsweringPage(answering.read, next);
    expect(answering.asked).toEqual([null]);
    const last = reader({ from: { rows: [], next: null } });
    await firstAnsweringPage(last.read, next, { cursor: 'from' });
    expect(last.asked).toEqual(['from']);
  });

  test('rend la main après un nombre borné de pages vides, en gardant où reprendre', async () => {
    const asked: (string | null)[] = [];
    const page = await firstAnsweringPage(
      async (cursor) => {
        asked.push(cursor);
        return { rows: [], next: String(asked.length) };
      },
      next,
    );
    expect(asked).toHaveLength(EMPTY_PAGES_FOLLOWED);
    expect(page.next).toBe(String(EMPTY_PAGES_FOLLOWED));
  });

  test('s’arrête quand la requête est annulée', async () => {
    const controller = new AbortController();
    const asked: (string | null)[] = [];
    await firstAnsweringPage(
      async (cursor) => {
        asked.push(cursor);
        controller.abort();
        return { rows: [], next: 'a' };
      },
      next,
      { signal: controller.signal },
    );
    expect(asked).toEqual([null]);
  });
});
