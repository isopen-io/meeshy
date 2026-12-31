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
import { readDesignated } from '../../../services/messaging/designatedMessages';
import { READ_VISIBLE_LIMIT, readVisibleRows } from '../../../services/messaging/searchVisibleRows';
import { LONG_SCANS_PER_MINUTE, longScanAllowance } from '../../../utils/at-rest-search-allowance';

const row = (n: number) => ({
  id: String(n).padStart(24, '0'), createdAt: new Date(Date.UTC(2026, 0, 1) + n), conversationId: 'c', content: 'x', encryptionMode: 'server',
  isEncrypted: false, encryptedContent: null, encryptionMetadata: null, translations: null,
});

/** Vingt messages au repos, du plus récent au plus ancien, et ce que la borne `downTo` en laisse chercher. */
const boundedScan = async (downTo: Promise<Date | null>, ahead?: boolean) => {
  const events: string[] = [];
  const aggregateRaw = jest.fn(async ({ pipeline }: { readonly pipeline: ReadonlyArray<object> }) => {
    events.push(pipeline.some((stage) => '$sort' in stage) ? 'places' : 'textes');
    return Array.from({ length: 20 }, (_, n) => row(20 - n)).map(({ id, createdAt, conversationId, ...rest }) => ({ ...rest, _id: { $oid: id }, createdAt: { $date: createdAt.toISOString() }, conversationId: { $oid: conversationId } }));
  });
  const read = async (ids: readonly string[]) => ids.map((id) => row(Number(id)));
  const result = await scanAtRest({ message: { aggregateRaw } } as never, {
    where: {}, keyring: { openAtRest: async () => '' } as never, answers: () => true, read, wanted: 50, ahead, downTo: downTo.then((at) => { events.push('borne'); return at; }),
  });
  return { events, found: result.found.map(({ id }) => Number(id)), stoppedAt: result.stoppedAt, scanned: result.scanned };
};

const scan = async (options: { readonly answers?: (message: { readonly id: string }) => boolean; readonly read?: (ids: readonly string[]) => Promise<ReturnType<typeof row>[]>; readonly mayGoLong?: () => Promise<boolean>; readonly answeredDownTo?: () => Promise<boolean> }) => {
  const reads: Array<{ readonly sorted: boolean; readonly texts: number }> = [];
  const aggregateRaw = jest.fn(async ({ pipeline }: { pipeline: ReadonlyArray<{ readonly $limit?: number; readonly $match?: { readonly _id?: { readonly $in: ReadonlyArray<{ readonly $oid: string }> } } }> }) => {
    const take = pipeline.find(({ $limit }) => $limit !== undefined)?.$limit;
    const named = pipeline[0].$match?._id?.$in ?? [];
    reads.push({ sorted: take !== undefined, texts: named.length });
    const rows = take === undefined ? named.map(({ $oid }) => row(Number($oid))) : Array.from({ length: take }, (_, n) => row(take - n));
    return rows.map(({ id, createdAt, conversationId, ...rest }) => ({ ...rest, _id: { $oid: id }, createdAt: { $date: createdAt.toISOString() }, conversationId: { $oid: conversationId } }));
  });
  const result = await scanAtRest({ message: { aggregateRaw } } as never, {
    where: {}, keyring: { openAtRest: async () => '' } as never, answers: () => false, read: async () => [], wanted: 1, ...options,
  });
  return { ...result, reads };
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

describe('ce qu’un balayage garde en mémoire (#26911)', () => {
  it('ne lit jamais plus de 250 textes à la fois, et ne fait trier la base qu’une fois par plafond', async () => {
    const { reads } = await scan({ mayGoLong: async () => true });
    expect(Math.max(...reads.map(({ texts }) => texts))).toBe(250);
    expect(reads.reduce((sum, { texts }) => sum + texts, 0)).toBe(AT_REST_EMPTY_SCAN_LIMIT);
    expect(reads.filter(({ sorted }) => sorted)).toHaveLength(2);
  });

  it('s’arrête au lot qui remplit la page, et reprend sous lui', async () => {
    const newest = row(AT_REST_SCAN_LIMIT).id;
    const { found, stoppedAt, scanned } = await scan({ answers: ({ id }) => id === newest, read: async (ids) => ids.map((id) => row(Number(id))) });
    expect({ found: found.map(({ id }) => id), stoppedAt: Number(stoppedAt?.id), scanned }).toEqual({ found: [newest], stoppedAt: AT_REST_SCAN_LIMIT - 249, scanned: 250 });
  });
});

describe('readDesignated (#26911)', () => {
  it('rend une page pleine quand la relecture gardée écarte des lignes désignées, et moins seulement au bout', async () => {
    const designate = async (after: { id: string } | null, take: number) => Array.from({ length: 12 }, (_, n) => row(12 - n)).filter(({ id }) => after === null || id < after.id).slice(0, take);
    const read = readDesignated(designate, async (ids) => ids.filter((id) => Number(id) % 3 === 0).map((id) => row(Number(id))));

    expect((await read(null, 3)).map(({ id }) => Number(id))).toEqual([12, 9, 6]);
    expect((await read(null, 5)).map(({ id }) => Number(id))).toEqual([12, 9, 6, 3]);
  });
});

describe('la borne que l’appelant connaît plus tard (#26911)', () => {
  it('n’attend pas la borne pour lire, et rend ce qu’une lecture bornée aurait rendu', async () => {
    const late = new Promise<Date>((resolve) => { setTimeout(() => resolve(row(17).createdAt), 20); });
    expect(await boundedScan(late)).toEqual({ events: ['places', 'borne', 'textes'], found: [20, 19, 18, 17], stoppedAt: null, scanned: 4 });
  });

  it('l’attend quand l’appelant sait que rien ne presse, pour le même résultat', async () => {
    const late = new Promise<Date>((resolve) => { setTimeout(() => resolve(row(17).createdAt), 20); });
    expect(await boundedScan(late, false)).toEqual({ events: ['borne', 'places', 'textes'], found: [20, 19, 18, 17], stoppedAt: null, scanned: 4 });
  });

  it('refuse avec elle : une recherche dont les lectures en clair échouent n’en rend pas une moitié', async () => {
    await expect(boundedScan(Promise.reject(new Error('base muette')))).rejects.toThrow('base muette');
  });
});

describe('le balayage rend la main (#26911)', () => {
  it('laisse passer le reste du serveur entre deux tranches d’un même lot', async () => {
    const turns = { others: 0 };
    const beat = setInterval(() => { turns.others += 1; }, 0);
    await scan({ mayGoLong: async () => true });
    clearInterval(beat);
    expect(turns.others).toBeGreaterThan(5);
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

  it('ne s’ouvre pas sans compte à débiter', async () => {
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

  const rowsBelow = (rows: readonly ReturnType<typeof placed>[]) =>
    jest.fn(async (after: { id: string } | null, take: number) => rows.filter(({ id }) => after === null || id < after.id).slice(0, take));
  const evenOnly = async <T extends { id: string }>(rows: readonly T[]) => rows.filter(({ id }) => Number(id) % 2 === 0);

  it('ne compte que ce que le lecteur recevra (#26907)', async () => {
    const page = await readVisibleRows(2, rowsBelow([9, 8, 7, 5, 4, 2].map((n) => placed(n, false))), evenOnly);
    expect(page.rows.map(({ id }) => Number(id))).toEqual([8, 4]);
    expect(page.bound?.id).toBe(row(4).id);
  });

  it('dit où reprendre quand ses lectures n’ont rendu que des lignes mortes, protégées ou non (#26907)', async () => {
    const dead = Array.from({ length: READ_VISIBLE_LIMIT + 200 }, (_, n) => placed(3 * (READ_VISIBLE_LIMIT + 200 - n), false));
    const none = async () => [];
    const alone = await readVisibleRows(2, rowsBelow(dead), none);
    expect(alone).toEqual({ rows: [], bound: { createdAt: dead[READ_VISIBLE_LIMIT - 1].createdAt.toISOString(), id: dead[READ_VISIBLE_LIMIT - 1].id } });

    const among = dead.flatMap((line, n) => (n % 5 === 0 ? [line, placed(Number(line.id) - 1, true)] : [line]));
    expect(await readVisibleRows(2, rowsBelow(among), none)).toEqual(alone);
  });

  it('ne dit pas qu’il en reste quand tout est lu (#26907)', async () => {
    const dead = Array.from({ length: READ_VISIBLE_LIMIT }, (_, n) => placed(READ_VISIBLE_LIMIT - n, false));
    expect(await readVisibleRows(2, rowsBelow(dead), async () => [])).toEqual({ rows: [], bound: null });
  });
});
