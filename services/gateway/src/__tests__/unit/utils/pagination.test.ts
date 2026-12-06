import { validatePagination, sliceByIdCursor, buildCursorPaginationMeta, MAX_PAGINATION_OFFSET } from '../../../utils/pagination';

/**
 * Iter 33 — single source of truth for offset/limit pagination parsing.
 * Replaces 9 per-route copies; adds the offset upper bound that none of
 * the copies had (offset=1e15 previously reached MongoDB skip untouched).
 */
describe('validatePagination', () => {
  it('returns defaults when called without arguments', () => {
    expect(validatePagination()).toEqual({ offset: 0, limit: 20 });
  });

  it('parses valid offset and limit strings', () => {
    expect(validatePagination('40', '50')).toEqual({ offset: 40, limit: 50 });
  });

  it('falls back to defaultLimit ONLY when limit is missing or unparsable', () => {
    expect(validatePagination('0', undefined, { defaultLimit: 50 }).limit).toBe(50);
    expect(validatePagination('0', 'abc', { defaultLimit: 50 }).limit).toBe(50);
    // An empty string is unparsable → default, not the minimum.
    expect(validatePagination('0', '', { defaultLimit: 50 }).limit).toBe(50);
  });

  it('clamps limit to maxLimit', () => {
    expect(validatePagination('0', '500').limit).toBe(100);
    expect(validatePagination('0', '80', { maxLimit: 50 }).limit).toBe(50);
  });

  it('enforces a minimum limit of 1 for explicit below-minimum values', () => {
    // An EXPLICIT limit below the minimum (0 or negative) is a parsable value,
    // not a missing one — it clamps to the floor (1), never to defaultLimit.
    // Before this fix `'0'` was falsy-coerced to defaultLimit (20) while `'-5'`
    // clamped to 1: two below-minimum inputs treated inconsistently.
    expect(validatePagination('0', '0').limit).toBe(1);
    expect(validatePagination('0', '0', { defaultLimit: 50 }).limit).toBe(1);
    expect(validatePagination('0', '-5').limit).toBe(1);
  });

  it('clamps negative or unparsable offsets to 0', () => {
    expect(validatePagination('-10', '20').offset).toBe(0);
    expect(validatePagination('abc', '20').offset).toBe(0);
  });

  it('caps the offset at MAX_PAGINATION_OFFSET by default', () => {
    expect(validatePagination('1000000000000000', '20').offset).toBe(MAX_PAGINATION_OFFSET);
  });

  it('caps the offset at a custom maxOffset', () => {
    expect(validatePagination('5000', '20', { maxOffset: 1000 }).offset).toBe(1000);
  });

  it('keeps offsets under the cap untouched', () => {
    expect(validatePagination(String(MAX_PAGINATION_OFFSET - 1), '20').offset).toBe(MAX_PAGINATION_OFFSET - 1);
  });
});

/**
 * In-memory id-cursor windowing over an already-ordered, already-filtered list.
 *
 * Unlike a DB keyset cursor, callers of this helper (the "top-N most active
 * members" listing) RECOMPUTE the list on every request from live ranking +
 * presence, so a cursor handed out on a previous page routinely names a row that
 * is no longer in the recomputed list. The invariant under test: a stale cursor
 * TERMINATES pagination (empty tail), it never silently restarts from page 1.
 */
describe('sliceByIdCursor', () => {
  const row = (id: string) => ({ id });
  const list = [row('a'), row('b'), row('c'), row('d'), row('e')];

  it('returns the first page and a live cursor when no cursor is supplied', () => {
    expect(sliceByIdCursor(list, undefined, 2)).toEqual({
      page: [row('a'), row('b')],
      hasMore: true,
      nextCursor: 'b',
    });
  });

  it('resumes strictly after a valid cursor', () => {
    expect(sliceByIdCursor(list, 'b', 2)).toEqual({
      page: [row('c'), row('d')],
      hasMore: true,
      nextCursor: 'd',
    });
  });

  it('terminates cleanly on the last page (hasMore false, nextCursor null)', () => {
    expect(sliceByIdCursor(list, 'c', 2)).toEqual({
      page: [row('d'), row('e')],
      hasMore: false,
      nextCursor: null,
    });
  });

  it('returns an empty tail when the cursor is the last item', () => {
    expect(sliceByIdCursor(list, 'e', 2)).toEqual({
      page: [],
      hasMore: false,
      nextCursor: null,
    });
  });

  it('TERMINATES on a stale cursor instead of restarting from page 1', () => {
    // The recomputed list no longer contains 'z' (a member who dropped out of
    // the live top-N ranking, or went offline under onlineOnly). A naïve
    // `findIndex('z') + 1` collapses to `0` and re-serves ['a','b'] — duplicating
    // already-served rows and looping infinite scroll. The fix returns an empty
    // page so the client's pagination terminates.
    expect(sliceByIdCursor(list, 'z', 2)).toEqual({
      page: [],
      hasMore: false,
      nextCursor: null,
    });
  });

  it('handles an empty list', () => {
    expect(sliceByIdCursor([], undefined, 2)).toEqual({
      page: [],
      hasMore: false,
      nextCursor: null,
    });
    expect(sliceByIdCursor([], 'a', 2)).toEqual({
      page: [],
      hasMore: false,
      nextCursor: null,
    });
  });
});

/**
 * Keyset cursor meta for a DB-paginated list (`?cursor=<lastId>&limit=<n>`),
 * served as `cursorPagination` by `GET /conversations` (core-list) and
 * `GET /links` (links/user).
 *
 * Invariant under test: `nextCursor` follows `hasMore`. A cursor MUST NOT be
 * handed back on a page that already declares itself the last one — a client
 * that drives pagination off `nextCursor` would otherwise issue an extra
 * `?cursor=<lastId>` request that keyset-resolves to an empty page. This is the
 * same rule the two sibling cursor helpers already enforce: `sliceByIdCursor`
 * (`nextCursor: hasMore ? … : null`) and the canonical `cursorPage`
 * (`utils/cursor-pagination.ts`: "un curseur rendu sur une page finale invite
 * le client à un aller-retour qui ne peut rien rapporter").
 */
describe('buildCursorPaginationMeta', () => {
  it('serves a cursor on a FULL page (more may follow)', () => {
    expect(buildCursorPaginationMeta(20, 20, 'abc')).toEqual({
      limit: 20,
      hasMore: true,
      nextCursor: 'abc',
    });
  });

  it('nulls the cursor on a PARTIAL final page (hasMore false ⇒ nextCursor null)', () => {
    // A page shorter than `limit` is the last page: hasMore is false, so the
    // cursor must be null. Emitting `lastItemId` here contradicts `hasMore` and
    // forces a wasted follow-up request that keyset-resolves to nothing.
    expect(buildCursorPaginationMeta(20, 5, 'abc')).toEqual({
      limit: 20,
      hasMore: false,
      nextCursor: null,
    });
  });

  it('nulls the cursor on an EMPTY page', () => {
    expect(buildCursorPaginationMeta(20, 0, null)).toEqual({
      limit: 20,
      hasMore: false,
      nextCursor: null,
    });
  });
});

/**
 * #21564 — LES DEUX ROUTES DE `/me` QUI DÉCODAIENT LEUR BORNE À LA MAIN.
 *
 * `GET /me/kernel/items` et `GET /me/media-library` portaient
 * `Math.min(Math.max(Number(q.limit) || D, 1), M)` : sûr, et hors du SSOT, donc
 * refusé par `routes/__tests__/pagination-parse-sweep.test.ts` dont
 * l'inventaire est VIDE par construction.
 *
 * **Ce que ce témoin atteste, et ce qu'il n'atteste pas** : il atteste la LOI
 * sous les paramètres de chaque route — y compris le seul bord que le passage
 * au SSOT déplace, `?limit=0`, qui rendait la page PLEINE (`0 || 50`) et rend
 * désormais 1, exactement la confusion que le doc-comment de
 * `validatePagination` dit avoir corrigée. Le cliquet, lui, atteste la
 * DÉLÉGATION — que les routes appellent bien cette loi. **Aucun des deux ne
 * subsume l'autre**, et aucun ne remplace un harnais de route, que ces deux
 * adresses n'ont pas encore.
 */
describe('#21564 — les bornes des deux routes de /me, sous le SSOT', () => {
  const COFFRE = { defaultLimit: 50, maxLimit: 100 };
  const BIBLIOTHEQUE = { defaultLimit: 30, maxLimit: 60 };

  it.each([
    ['coffre', COFFRE, 50, 100],
    ['bibliothèque', BIBLIOTHEQUE, 30, 60],
  ])('%s : absent ⇒ défaut, 0 ⇒ 1, au-delà du plafond ⇒ plafond', (_nom, options, defaut, plafond) => {
    expect(validatePagination(undefined, undefined, options).limit).toBe(defaut);
    expect(validatePagination(undefined, '0', options).limit).toBe(1);
    expect(validatePagination(undefined, '-5', options).limit).toBe(1);
    expect(validatePagination(undefined, '999', options).limit).toBe(plafond);
    expect(validatePagination(undefined, 'abc', options).limit).toBe(defaut);
  });
});
