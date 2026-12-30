import { afterAll, describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { forgetAccountCaches } from '@/lib/api/account-caches';
import type { Credential } from '@/lib/api/http';
import { mediaHubConversationKey } from '@/lib/api/media-hub-cache';
import { messagesQueryKey } from '@/lib/api/messages';
import { applyAttachmentDeleted } from '@/lib/api/realtime-attachment-deleted';
import { applyMessageDeleted } from '@/lib/api/realtime-message-mutations';
import { createSessionStore, sessionStore, type SessionStoreApi } from '@/lib/api/session';
import type { Attachment } from '@/lib/api/types';
import { GALLERY_SAVED_STORE_NAME } from '@/lib/gallery/saved-registry';
import { fakeIndexedDb } from '@/lib/share-incoming/idb-double';
import { localMessage, threadPages } from '@/test-support/thread-cache';

import { downloadFile, KEPT_AFTER_MS, KEPT_PART_BYTES } from './download-file';
import { INTERRUPTED_DB_NAME, interruptedDownloads, type InterruptedDownloads } from './interrupted-downloads';

const sessionBefore = sessionStore.getState().session;
const indexedDbBefore = globalThis.indexedDB;
afterAll(() => {
  sessionStore.setState({ session: sessionBefore });
  globalThis.indexedDB = indexedDbBefore;
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ce qui se range ou s'efface après la livraison a fini. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * UN TÉLÉCHARGEMENT COUPÉ REPREND OÙ IL S'ÉTAIT ARRÊTÉ (#26838) — même après une
 * relance, jamais en mêlant deux versions, et rien de ce qui est interdit de
 * garde ne reste. Jumeau de `DiskCacheStoreResumedTransferTests` (iOS).
 */
const BASE = 'https://gate.test';
const FILM = `${BASE}/api/v1/attachments/file/film.mp4`;
const signedAt = (expiresAt: number, name: string): string => `${BASE}/api/v1/attachments/signed/68f0c0.68f1c1.${expiresAt}.mac${expiresAt}/2026%2F12%2F68f0%2F${name}`;
const bytesOf = (length: number, step = 251): Uint8Array<ArrayBuffer> => Uint8Array.from({ length }, (_, index) => index % step);

const signIn = (session: SessionStoreApi, id: string): void =>
  session.getState().establish({ user: { id, username: id }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 86_400 });

/** Honore `Range` et `If-Range` comme la passerelle, et coupe après `cutAfter` octets. */
function gateway(initial: Uint8Array<ArrayBuffer>) {
  const state: { body: Uint8Array<ArrayBuffer>; etag: string | null; cacheControl: string; status: number | null; cutAfter: number | null; offline: boolean; expired: ReadonlySet<string>; renewal: Readonly<Record<string, unknown>> | 'offline' | null } = {
    body: initial,
    etag: '"v1"',
    cacheControl: 'private, max-age=31536000',
    status: null,
    cutAfter: null,
    offline: false,
    expired: new Set(),
    renewal: null,
  };
  const renewals: string[] = [];
  const asked: { readonly range: string | null; readonly ifRange: string | null }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (url.endsWith('/metadata')) {
      renewals.push(url);
      if (state.offline || state.renewal === 'offline') throw new TypeError('Failed to fetch');
      if (state.renewal === null) return new Response(null, { status: 404 });
      return Response.json({ success: true, data: { attachment: state.renewal } });
    }
    const range = headers.get('Range');
    if (state.expired.has(url)) return new Response(null, { status: 404 });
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
  return { state, asked, renewals, fetchImpl };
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
  const download = async (options: { readonly url?: string; readonly signal?: AbortSignal; readonly cache?: RequestCache; readonly budgetBytes?: number; readonly mediaId?: string; readonly onFirstByte?: () => void; readonly keptBy?: (store: InterruptedDownloads) => InterruptedDownloads } = {}) => {
    const progress: (number | null)[] = [];
    const result = await downloadFile({
      url: options.url ?? FILM,
      fallbackMediaId: options.mediaId ?? 'film',
      deps: {
        base: BASE,
        credential: (): Credential => ({ kind: 'registered', token: 't' }),
        fetchImpl: server.fetchImpl,
        interrupted: (options.keptBy ?? ((store) => store))(place(options.budgetBytes)),
        now: () => clock.now,
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      onProgress: (ratio) => {
        progress.push(ratio);
        options.onFirstByte?.();
      },
    });
    await settled();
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
    const { server, clock, cut, kept, rows } = device(bytesOf(KEPT_PART_BYTES * 3));
    await cut(KEPT_PART_BYTES * 2 + 5000, { onFirstByte: () => (clock.now += 10) });

    expect(rows().filter((key) => key.includes('|part|')).length).toBeGreaterThan(2);
    expect(await kept()).toBeGreaterThanOrEqual(KEPT_PART_BYTES * 2 + 5000);
    expect(server.asked).toHaveLength(1);
  });

  test('un gros fichier arrivé vite ne s’écrit pas deux fois', async () => {
    const { server, download } = device(bytesOf(KEPT_PART_BYTES * 3));
    const writes: string[] = [];
    const counted = (store: InterruptedDownloads): InterruptedDownloads => ({ ...store, append: async (url) => void writes.push(url) });

    expect(await received((await download({ keptBy: counted })).result)).toEqual(server.state.body);
    expect(writes).toEqual([]);
  });

  test('la livraison n’attend pas un appareil qui range lentement', async () => {
    const { server, clock, download } = device(bytesOf(KEPT_PART_BYTES * 2));
    const stuck = (store: InterruptedDownloads): InterruptedDownloads => ({ ...store, append: () => new Promise(() => undefined) });

    const { result } = await download({ url: `${BASE}/api/v1/attachments/file/lent.mp4`, keptBy: stuck, onFirstByte: () => (clock.now += KEPT_AFTER_MS) });

    expect(await received(result)).toEqual(server.state.body);
  });

  test('un mois plus tard, le début est encore là', async () => {
    const { server, clock, download, cut } = device();
    await cut(4000);
    clock.now += 31 * DAY_MS;

    expect(await received((await download()).result)).toEqual(server.state.body);
    expect(server.asked.at(-1)?.range).toBe('bytes=4000-');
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

  test('l’adresse d’un fichier signé pour son lecteur change chaque heure dans son chemin : le début se retrouve', async () => {
    const { server, download, cut } = device();
    await cut(4000, { url: signedAt(1_760_000_400, 'film.mp4') });

    const { result } = await download({ url: signedAt(1_760_004_000, 'film.mp4') });

    expect(server.asked.at(-1)?.range).toBe('bytes=4000-');
    expect(await received(result)).toEqual(server.state.body);
  });

  test('deux fichiers signés à la même heure ne partagent jamais un début', async () => {
    const { server, download, cut } = device();
    await cut(4000, { url: signedAt(1_760_000_400, 'un.mp4') });

    await download({ url: signedAt(1_760_000_400, 'deux.mp4') });

    expect(server.asked.at(-1)?.range).toBeNull();
  });
});

describe('une adresse signée échue ne dit rien du fichier', () => {
  const LAST_WEEK = signedAt(1_760_000_400, 'film.mp4');
  const TODAY = signedAt(1_760_605_200, 'film.mp4');
  const served = (url: string): string => url.slice(BASE.length);

  test('une semaine plus tard, une adresse neuve est demandée et la suite descend', async () => {
    const { server, download, cut, rows } = device();
    await cut(4000, { url: LAST_WEEK });
    server.state.expired = new Set([LAST_WEEK]);
    server.state.renewal = { id: '68f0c0', fileUrl: served(TODAY) };

    const { result } = await download({ url: LAST_WEEK });

    expect(server.renewals).toEqual([`${BASE}/api/v1/attachments/68f0c0/metadata`]);
    expect(server.asked.at(-1)?.range).toBe('bytes=4000-');
    expect(await received(result)).toEqual(server.state.body);
    expect(rows()).toEqual([]);
  });

  test('l’adresse neuve est celle du même fichier, jamais d’une autre version de la pièce', async () => {
    const { server, download } = device();
    const asked: string[] = [];
    server.state.expired = new Set([LAST_WEEK]);
    server.state.renewal = { id: '68f0c0', fileUrl: served(signedAt(1_760_605_200, 'original.mov')), renditions: [{ url: served(TODAY) }] };
    const { fetchImpl } = server;
    server.fetchImpl = ((url: string, init?: RequestInit) => {
      asked.push(url);
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;

    expect((await download({ url: LAST_WEEK })).result.status).toBe('ready');

    expect(asked.at(-1)).toBe(TODAY);
  });

  test('le serveur ne répond pas : le début reste', async () => {
    const { server, download, cut, kept } = device();
    await cut(4000, { url: LAST_WEEK });
    server.state.expired = new Set([LAST_WEEK]);
    server.state.renewal = 'offline';

    expect((await download({ url: LAST_WEEK })).result.status).toBe('offline');

    expect(await kept(LAST_WEEK)).toBe(4000);
  });

  test('la pièce n’existe plus, ou l’adresse refusée est déjà la neuve : le début part, sans boucle', async () => {
    for (const renewal of [null, { id: '68f0c0', fileUrl: served(LAST_WEEK) }, { id: '68f0c0', fileUrl: null }]) {
      const { server, download, cut, rows } = device();
      await cut(4000, { url: LAST_WEEK });
      server.state.expired = new Set([LAST_WEEK]);
      server.state.renewal = renewal;

      expect((await download({ url: LAST_WEEK })).result).toEqual({ status: 'unavailable', reason: 'missing' });

      expect(rows()).toEqual([]);
      expect(server.renewals).toHaveLength(1);
    }
  });

  test('une adresse qui n’est pas signée ne demande rien de plus', async () => {
    const { server, download } = device();
    server.state.expired = new Set([FILM]);

    expect((await download()).result.status).toBe('unavailable');

    expect(server.renewals).toEqual([]);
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

  test('un onglet fermé en plein téléchargement ne déborde pas : le suivant fait la place', async () => {
    const { clock, download, cut, kept } = device();
    const closedTab = (store: InterruptedDownloads): InterruptedDownloads => ({ ...store, trim: async () => undefined });
    const others = ['b', 'c'].map((name) => `${BASE}/api/v1/attachments/file/${name}.mp4`);
    for (const url of [FILM, ...others]) {
      await cut(4000, { url, keptBy: closedTab });
      clock.now += 1;
    }

    await download({ url: `${BASE}/api/v1/attachments/file/d.mp4`, budgetBytes: 8000 });

    expect(await Promise.all([FILM, ...others].map((url) => kept(url)))).toEqual([0, 4000, 4000]);
  });

  test('un début que personne ne reprend part au bout de trois mois', async () => {
    const { server, clock, download, cut, rows } = device();
    await cut(4000);
    clock.now += 91 * DAY_MS;

    await download({ url: `${BASE}/api/v1/attachments/file/autre.mp4` });

    expect(rows()).toEqual([]);
    await download();
    expect(server.asked.at(-1)?.range).toBeNull();
  });
});

describe('une suppression emporte le début avec elle', () => {
  const piece = (id: string): Attachment => ({ id, messageId: 'm-1', mimeType: 'video/mp4', fileUrl: `/api/v1/attachments/file/${id}.mp4`, fileSize: 10_000 }) as Attachment;
  const urlOf = (id: string): string => `${BASE}/api/v1/attachments/file/${id}.mp4`;

  /** L'appareil d'un compte dont deux pièces du même message sont restées en route. */
  async function twoCutPieces() {
    const own = device();
    signIn(sessionStore, 'ada');
    globalThis.indexedDB = own.idb.factory;
    for (const id of ['a-1', 'a-2']) await own.cut(4000, { url: urlOf(id), mediaId: id });
    const message = localMessage({ id: 'm-1', content: 'deux films', attachments: [piece('a-1'), piece('a-2')] });
    return { ...own, message, client: new QueryClient(), left: () => Promise.all(['a-1', 'a-2'].map((id) => own.kept(urlOf(id)))) };
  }

  test('d’une pièce : la sienne seule, même si le fil n’est pas chargé', async () => {
    const { client, left } = await twoCutPieces();
    applyAttachmentDeleted(client, { conversationId: 'c-a', messageId: 'm-1', attachmentId: 'a-1' });
    await settled();
    expect(await left()).toEqual([0, 4000]);
  });

  test('d’un message : toutes ses pièces, lues dans le fil ou dans l’écran des médias', async () => {
    for (const key of [messagesQueryKey('c-a'), mediaHubConversationKey('c-a')]) {
      const { client, message, left, rows } = await twoCutPieces();
      client.setQueryData(key, threadPages([message]));
      applyMessageDeleted(client, { conversationId: 'c-a', messageId: 'm-1' });
      await settled();
      expect(await left()).toEqual([0, 0]);
      expect(rows()).toEqual([]);
    }
  });
});
