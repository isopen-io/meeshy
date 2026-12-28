import { describe, expect, test } from 'bun:test';

import { FakeXhr } from '@/test-support/fake-xhr';

import { xhrFetch } from './xhr-fetch';

/** LA VOIE `XMLHttpRequest` DES ENVOIS (#25141) — `fetch` ne rend aucune progression d'ENVOI ; `upload.onprogress` en rend une, à l'octet. */
const rejection = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

const make = () => {
  const xhr = new FakeXhr();
  return { xhr, factory: () => xhr };
};

describe('xhrFetch — un envoi qui dit ses octets', () => {
  test('rend, octet après octet, ce qui est parti — puis la réponse comme un Response', async () => {
    const { xhr, factory } = make();
    const seen: Array<[number, number]> = [];
    const pending = xhrFetch('https://gate/x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: 'corps' }, { onUploadProgress: (sent, total) => seen.push([sent, total]), create: factory });
    xhr.progress(1_000, 4_000);
    xhr.progress(4_000, 4_000);
    xhr.answer(200, '{"success":true}');
    const response = await pending;
    expect(seen).toEqual([[1_000, 4_000], [4_000, 4_000]]);
    expect(xhr.opened).toEqual({ method: 'POST', url: 'https://gate/x' });
    expect(xhr.sentHeaders.Authorization).toBe('Bearer t');
    expect(xhr.sentBody).toBe('corps');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ success: true });
  });

  test('un total inconnu (lengthComputable faux) ne publie rien — jamais un 0/0', async () => {
    const { xhr, factory } = make();
    const seen: unknown[] = [];
    const pending = xhrFetch('u', { method: 'POST' }, { onUploadProgress: (...args) => seen.push(args), create: factory });
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 10, total: 0 });
    xhr.answer(204, '');
    await pending;
    expect(seen).toEqual([]);
  });

  test('un refus HTTP reste une RÉPONSE (le transport le lit), jamais une exception', async () => {
    const { xhr, factory } = make();
    const pending = xhrFetch('u', { method: 'POST' }, { onUploadProgress: () => undefined, create: factory });
    xhr.answer(413, '{"success":false,"error":"trop gros"}');
    const response = await pending;
    expect(response.ok).toBe(false);
    expect(response.status).toBe(413);
  });

  test('le signal annule la requête en vol : la promesse rejette un AbortError', async () => {
    const { xhr, factory } = make();
    const controller = new AbortController();
    const pending = xhrFetch('u', { method: 'POST', signal: controller.signal }, { onUploadProgress: () => undefined, create: factory });
    controller.abort();
    expect(xhr.aborted).toBe(true);
    expect(await rejection(pending)).toMatchObject({ name: 'AbortError' });
  });

  test('un signal déjà levé ne lance aucune requête', async () => {
    const { xhr, factory } = make();
    const controller = new AbortController();
    controller.abort();
    expect(await rejection(xhrFetch('u', { method: 'POST', signal: controller.signal }, { onUploadProgress: () => undefined, create: factory }))).toMatchObject({ name: 'AbortError' });
    expect(xhr.opened).toBeNull();
  });

  test('une coupure réseau rejette (comme fetch), sans réponse', async () => {
    const { xhr, factory } = make();
    const pending = xhrFetch('u', { method: 'POST' }, { onUploadProgress: () => undefined, create: factory });
    xhr.onerror?.();
    expect(await rejection(pending)).toBeInstanceOf(TypeError);
  });
});
