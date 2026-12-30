import { afterAll, describe, expect, test } from 'bun:test';

import { forgetAccountCaches } from '@/lib/api/account-caches';
import type { Credential } from '@/lib/api/http';
import { createSessionStore, sessionStore, type SessionStoreApi } from '@/lib/api/session';
import { GALLERY_SAVED_STORE_NAME } from '@/lib/gallery/saved-registry';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';

import { downloadFile, KEPT_PART_BYTES } from './download-file';
import { INTERRUPTED_DB_NAME, interruptedDownloads } from './interrupted-downloads';

const sessionBefore = sessionStore.getState().session;
afterAll(() => sessionStore.setState({ session: sessionBefore }));

/**
 * UN TÉLÉCHARGEMENT COUPÉ REPREND OÙ IL S'ÉTAIT ARRÊTÉ (#26838) — même après une
 * relance, jamais en mêlant deux versions, et rien de ce qui est interdit de
 * garde ne reste. Jumeau de `DiskCacheStoreResumedTransferTests` (iOS).
 */
const BASE = 'https://gate.test';
const FILM = `${BASE}/api/v1/attachments/file/film.mp4`;
const bytesOf = (length: number, step = 251): Uint8Array<ArrayBuffer> => Uint8Array.from({ length }, (_, index) => index % step);

const signIn = (session: SessionStoreApi, id: string): void =>
  session.getState().establish({ user: { id, username: id }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 86_400 });

/** Honore `Range` et `If-Range` comme la passerelle, et coupe après `cutAfter` octets. */
function gateway(initial: Uint8Array<ArrayBuffer>) {
  const state: { body: Uint8Array<ArrayBuffer>; etag: string | null; cacheControl: string; status: number | null; cutAfter: number | null; offline: boolean } = {
    body: initial,
    etag: '"v1"',
    cacheControl: 'private, max-age=31536000',
    status: null,
    cutAfter: null,
    offline: false,
  };
  const asked: { readonly range: string | null; readonly ifRange: string | null }[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const range = headers.get('Range');
    asked.push({ range, ifRange: headers.get('If-Range') });
    if (state.offline) throw new TypeError('Failed to fetch');
    if (state.status !== null) return new Response(null, { status: state.status });
    const honoured = range !== null && headers.get('If-Range') === state.etag;
    const start = honoured ? Number(range.slice('bytes='.length, -1)) : 0;
    const served = state.body.slice(start);
    const chunks = Array.from({ length: Math.ceil(served.length / 1000) }, (_, index) => served.slice(index * 1000, (index + 1) * 1000));
    let sent = 0;
    const cutAfter = state.cutAfter;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (cutAfter !== null && sent >= cutAfter) return controller.error(new TypeError('network lost'));
        const chunk = chunks.shift();
        if (chunk === undefined) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });
    return new Response(body, {
      status: honoured ? 206 : 200,
      headers: {
        'content-type': 'video/mp4',
        'content-length': String(served.length),
        'cache-control': state.cacheControl,
        ...(state.etag === null ? {} : { etag: state.etag }),
      },
    });
  }) as unknown as typeof fetch;
  return { state, asked, fetchImpl };
}

function device(body = bytesOf(10_000)) {
  const idb = fakeIndexedDb();
  const session = createSessionStore({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
  signIn(session, 'ada');
  const server = gateway(body);
  const clock = { now: 1 };
  const place = (budgetBytes?: number) =>
    interruptedDownloads({ session, factory: idb.factory, now: () => clock.now, ...(budgetBytes === undefined ? {} : { budgetBytes }) });
  /* Chaque appel rouvre le rangement : c'est l'app relancée. */
  const download = async (options: { readonly url?: string; readonly signal?: AbortSignal; readonly cache?: RequestCache; readonly budgetBytes?: number; readonly onFirstByte?: () => void } = {}) => {
    const progress: (number | null)[] = [];
    const result = await downloadFile({
      url: options.url ?? FILM,
      fallbackMediaId: 'film',
      deps: { base: BASE, credential: (): Credential => ({ kind: 'registered', token: 't' }), fetchImpl: server.fetchImpl, interrupted: place(options.budgetBytes) },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      onProgress: (ratio) => {
        progress.push(ratio);
        options.onFirstByte?.();
      },
    });
    return { result, progress };
  };
  const cut = async (after: number, options: Parameters<typeof download>[0] = {}) => {
    server.state.cutAfter = after;
    const { result } = await download(options);
    server.state.cutAfter = null;
    expect(result.status).not.toBe('ready');
  };
  const kept = async (url = FILM) => (await place().read(url))?.bytes ?? 0;
  const rows = () => [...idb.rowsOf(INTERRUPTED_DB_NAME, GALLERY_SAVED_STORE_NAME).keys()];
  return { idb, session, server, clock, download, cut, kept, rows };
}

const received = async (result: Awaited<ReturnType<typeof downloadFile>>): Promise<Uint8Array | null> =>
  result.status === 'ready' ? new Uint8Array(await result.blob.arrayBuffer()) : null;

describe('un téléchargement coupé', () => {
  test('reprend à l’octet suivant, et la progression aussi', async () => {
    const { server, download, cut, kept, rows } = device();
    await cut(4000);
    expect(await kept()).toBe(4000);

    const { result, progress } = await download();

    expect(await received(result)).toEqual(server.state.body);
    expect(server.asked.at(-1)).toEqual({ range: 'bytes=4000-', ifRange: '"v1"' });
    expect(progress[0]).toBe(0.4);
    expect(progress.at(-1)).toBe(1);
    expect(rows()).toEqual([]);
  });

  test('additionne plusieurs coupures', async () => {
    const { server, download, cut } = device();
    await cut(2000);
    await cut(3000);

    expect(await received((await download()).result)).toEqual(server.state.body);
    expect(server.asked.map(({ range }) => range)).toEqual([null, 'bytes=2000-', 'bytes=5000-']);
  });

  test('un gros fichier se range pendant qu’il descend : une page fermée n’en perd que la fin', async () => {
    const { server, cut, kept, rows } = device(bytesOf(KEPT_PART_BYTES * 3));
    await cut(KEPT_PART_BYTES * 2 + 5000);

    expect(rows().filter((key) => key.includes('|part|')).length).toBeGreaterThan(2);
    expect(await kept()).toBeGreaterThanOrEqual(KEPT_PART_BYTES * 2 + 5000);
    expect(server.asked).toHaveLength(1);
  });

  test('une annulation garde ce qui est reçu', async () => {
    const { server, download, kept } = device();
    const controller = new AbortController();
    const { result } = await download({ signal: controller.signal, onFirstByte: () => controller.abort() });
    expect(result).toEqual({ status: 'cancelled' });
    const already = await kept();
    expect(already).toBeGreaterThan(0);

    expect(await received((await download()).result)).toEqual(server.state.body);
    expect(server.asked.at(-1)?.range).toBe(`bytes=${already}-`);
  });

  test('un essai hors ligne, ou un serveur absent, ne perd pas le début', async () => {
    const { server, download, cut, kept } = device();
    await cut(4000);
    server.state.offline = true;
    expect((await download()).result).toEqual({ status: 'offline' });
    server.state.offline = false;
    for (const status of [401, 500, 503]) {
      server.state.status = status;
      await download();
    }
    expect(await kept()).toBe(4000);
  });

  test('un fichier rappelé ou expiré efface son début', async () => {
    for (const status of [404, 410, 416]) {
      const { server, download, cut, rows } = device();
      await cut(4000);
      server.state.status = status;
      await download();
      expect(rows()).toEqual([]);
    }
  });

  test('un fichier changé repart de zéro, sans mélange, en une requête', async () => {
    const { server, download, cut, rows } = device();
    await cut(4000);
    server.state.body = bytesOf(7000, 13);
    server.state.etag = '"v2"';

    expect(await received((await download()).result)).toEqual(server.state.body);
    expect(server.asked).toHaveLength(2);
    expect(rows()).toEqual([]);
  });

  test('l’adresse signée change, le début se retrouve', async () => {
    const { server, download, cut } = device();
    await cut(4000, { url: `${FILM}?sig=a&exp=1` });

    await download({ url: `${FILM}?sig=b&exp=2` });

    expect(server.asked.at(-1)?.range).toBe('bytes=4000-');
  });
});

describe('ce qui ne se garde pas', () => {
  test('vue unique, éphémère, et version que rien ne garantit', async () => {
    const refusals = [{ cacheControl: 'private, no-store' }, { cacheControl: 'private, no-cache' }, { etag: 'W/"v1"' }, { etag: null }];
    for (const refusal of refusals) {
      const { server, cut, rows } = device();
      Object.assign(server.state, refusal);
      await cut(4000);
      expect(rows()).toEqual([]);
    }
  });

  test('un appelant qui interdit la copie', async () => {
    const { cut, rows } = device();
    await cut(4000, { cache: 'no-store' });
    expect(rows()).toEqual([]);
  });

  test('un visiteur sans compte', async () => {
    const { session, cut, rows } = device();
    session.getState().clearSession();
    await cut(4000);
    expect(rows()).toEqual([]);
  });

  test('la déconnexion efface les débuts du compte, ceux des autres restent', async () => {
    const { idb, session, cut, kept, rows } = device();
    await cut(4000);
    signIn(session, 'bob');
    await cut(3000);

    forgetAccountCaches({ userId: 'ada', storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, indexedDb: idb.factory, publications: { clear: async () => undefined } });
    await import('@/lib/api/account-databases');
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(rows().some((key) => key.startsWith('ada:'))).toBe(false);
    expect(await kept()).toBe(3000);
  });

  test('au-delà du budget, le plus ancien part, jamais celui qui vient de s’interrompre', async () => {
    const { clock, cut, kept } = device();
    const others = ['b', 'c'].map((name) => `${BASE}/api/v1/attachments/file/${name}.mp4`);
    await cut(4000);
    clock.now = 2;
    await cut(4000, { url: others[0]! });
    clock.now = 3;
    await cut(4000, { url: others[1]!, budgetBytes: 8000 });

    expect(await Promise.all([FILM, ...others].map((url) => kept(url)))).toEqual([0, 4000, 4000]);
  });
});
