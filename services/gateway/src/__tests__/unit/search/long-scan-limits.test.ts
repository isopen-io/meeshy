/**
 * #14367 — les bornes des lectures qu'une recherche prolonge pour ne pas rendre
 * une page vide : le droit d'un compte aux longs balayages, et le nombre de
 * lectures en clair.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import { AT_REST_EMPTY_SCAN_LIMIT, AT_REST_SCAN_LIMIT, scanAtRest } from '../../../services/messaging/atRestSearch';
import { readVisibleRows } from '../../../services/messaging/searchVisibleRows';
import { LONG_SCANS_PER_MINUTE, longScanAllowance } from '../../../utils/at-rest-search-allowance';

const row = (n: number) => ({
  id: String(n).padStart(24, '0'), createdAt: new Date(Date.UTC(2026, 0, 1) + n), conversationId: 'c', content: 'x', encryptionMode: 'server',
  isEncrypted: false, encryptedContent: null, encryptionMetadata: null, translations: null,
});

const scan = async (options: { readonly mayGoLong?: () => Promise<boolean>; readonly answeredDownTo?: () => Promise<boolean> }) => {
  const findMany = jest.fn(async ({ take }: { take: number }) => Array.from({ length: take }, (_, n) => row(take - n)));
  const result = await scanAtRest({ message: { findMany } } as never, {
    where: {}, keyring: { openAtRest: async () => '' } as never, answers: () => false, read: async () => [], wanted: 1, ...options,
  });
  return result;
};

describe('le long balayage d’une page vide', () => {
  it('va jusqu’à son plafond, et demande son droit une seule fois', async () => {
    const mayGoLong = jest.fn(async () => true);
    expect(await scan({ mayGoLong })).toMatchObject({ scanned: AT_REST_EMPTY_SCAN_LIMIT, stoppedAt: expect.anything() });
    expect(mayGoLong).toHaveBeenCalledTimes(1);
  });

  it('s’arrête au plafond ordinaire sans ce droit, et dit où reprendre', async () => {
    expect(await scan({ mayGoLong: async () => false })).toMatchObject({ scanned: AT_REST_SCAN_LIMIT, stoppedAt: expect.anything() });
  });

  it('ne demande rien quand la page a déjà une réponse', async () => {
    const mayGoLong = jest.fn(async () => true);
    expect(await scan({ mayGoLong, answeredDownTo: async () => true })).toMatchObject({ scanned: AT_REST_SCAN_LIMIT });
    expect(mayGoLong).not.toHaveBeenCalled();
  });
});

describe('longScanAllowance', () => {
  it('compte par compte, et partage le seau entre les routes d’un serveur', async () => {
    const server = {};
    const routes = [{ server }, { server }] as unknown as FastifyInstance[];
    const verdicts: boolean[] = [];
    for (let n = 0; n <= LONG_SCANS_PER_MINUTE; n += 1) verdicts.push(await longScanAllowance(routes[n % 2], 'reader-a')());

    expect(verdicts.filter(Boolean)).toHaveLength(LONG_SCANS_PER_MINUTE);
    expect(verdicts[LONG_SCANS_PER_MINUTE]).toBe(false);
    expect(await longScanAllowance(routes[0], 'reader-b')()).toBe(true);
  });

  it('n’accorde rien à un lecteur sans nom, qui puiserait dans un seau commun', async () => {
    expect(await longScanAllowance({ server: {} } as unknown as FastifyInstance, undefined)()).toBe(false);
  });
});

describe('readVisibleRows', () => {
  const placed = (n: number, isViewOnce: boolean) => ({ ...row(n), isViewOnce, isBlurred: false, effectFlags: 0, ephemeralDuration: null, expiresAt: null, attachments: [] });

  it('remplit la page de lignes visibles, et porte la dernière d’entre elles en curseur', async () => {
    const rows = [placed(9, true), placed(8, false), placed(7, true), placed(6, true), placed(5, false), placed(4, false)];
    const read = async (after: { id: string } | null, take: number) => rows.filter(({ id }) => after === null || id < after.id).slice(0, take);
    const page = await readVisibleRows(2, read);
    expect(page.rows.map(({ id }) => Number(id))).toEqual([8, 5]);
    expect(page.bound?.id).toBe(row(5).id);
  });

  it('se tait au bout de ses lectures : rien ne dit qu’il restait des lignes protégées', async () => {
    const read = jest.fn(async (_after: unknown, take: number) => Array.from({ length: take }, (_, n) => placed(take - n, true)));
    expect(await readVisibleRows(2, read)).toEqual({ rows: [], bound: null });
    expect(read.mock.calls.length).toBeLessThanOrEqual(40);
  });
});
