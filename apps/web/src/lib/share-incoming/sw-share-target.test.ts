import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SHARE_LIMITS } from '@meeshy/shared/utils/share-limits';
import { describe, expect, test } from 'bun:test';

import { fakeIndexedDb, type FakeIndexedDb } from './idb-double';
import { fakeLocks } from './locks-double';
import { SHARE_FAILED_PATH, shareIdOf } from './share-target';
import { SHARE_DB_NAME, SHARE_MAX_AGE_MS, SHARE_STORE_NAME, takeWebShare, whenShareReceived } from './web-inbox';

/**
 * UNE IMAGE PARTAGÉE VERS LA PWA ARRIVE SUR LA FEUILLE D'ENVOI (#8884).
 *
 * Le système envoie le partage en `POST /share` (multipart). Le service worker
 * est le seul à pouvoir le recevoir : il ouvre `/share` AUSSITÔT (#26814), range
 * les fichiers dans IndexedDB (bornés) pendant que la page montre son attente,
 * et la page les lit puis les purge. Le script est
 * CLASSIQUE (`importScripts`), sans module : le témoin l'évalue tel quel avec
 * un `self` de substitution.
 */
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'sw-share-target.js');
const ORIGIN = 'https://meeshy.me';

type FetchEvent = {
  readonly request: { readonly method: string; readonly url: string; formData(): Promise<FormData> };
  respondWith(response: Promise<Response>): void;
  waitUntil(work: Promise<unknown>): void;
};

function mount(store: FakeIndexedDb, locks: LockManager = fakeLocks()) {
  const listeners = new Map<string, (event: never) => void>();
  const self = {
    location: { origin: ORIGIN },
    navigator: { locks },
    addEventListener: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
  };
  new Function('self', 'indexedDB', readFileSync(SCRIPT, 'utf8'))(self, store.factory);
  return listeners;
}

type Posted = { readonly answer: Promise<Response> | null; readonly kept: Promise<unknown> | null };

/** Le POST du système : `answer` ouvre la page, `kept` est le travail que le worker finit après. */
function send(
  store: FakeIndexedDb,
  form: FormData | Promise<FormData>,
  { method = 'POST', url = `${ORIGIN}/share`, locks }: { readonly method?: string; readonly url?: string; readonly locks?: LockManager } = {},
): Posted {
  const posted: { answer: Promise<Response> | null; kept: Promise<unknown> | null } = { answer: null, kept: null };
  const event: FetchEvent = {
    request: { method, url, formData: async () => form },
    respondWith: (response) => {
      posted.answer = response;
    },
    waitUntil: (work) => {
      posted.kept = work;
    },
  };
  mount(store, locks).get('fetch')?.(event as never);
  return posted;
}

async function post(store: FakeIndexedDb, form: FormData, options: Parameters<typeof send>[2] = {}): Promise<Response | null> {
  const { answer, kept } = send(store, form, options);
  await kept;
  return answer;
}

const idIn = (response: Response | null): string | null => shareIdOf(new URL(response?.headers.get('location') ?? ORIGIN).search);

const formOf = (entries: Record<string, string | File | readonly File[]>): FormData => {
  const form = new FormData();
  for (const [name, value] of Object.entries(entries)) {
    if (Array.isArray(value)) value.forEach((file) => form.append(name, file));
    else form.append(name, value as string | File);
  }
  return form;
};

type Row = { receivedAt: number; files: File[]; text: string; title: string; url: string; lost: string[] };
const rowsIn = (store: FakeIndexedDb) => store.rowsOf(SHARE_DB_NAME, SHARE_STORE_NAME) as ReadonlyMap<string, Row>;
const stored = (store: FakeIndexedDb): Row | undefined => [...rowsIn(store).values()].at(-1);
const photoNamed = (name: string) => new File(['abc'], name, { type: 'image/jpeg' });

describe('sw-share-target.js — la réception du partage système', () => {
  test('écoute les requêtes (fetch) et rien d’autre', () => {
    expect([...mount(fakeIndexedDb()).keys()]).toEqual(['fetch']);
  });

  test('un POST /share range fichiers et texte, et redirige vers SON partage en 303', async () => {
    const store = fakeIndexedDb();
    const photo = new File(['abc'], 'plage.jpg', { type: 'image/jpeg' });
    const response = await post(store, formOf({ media: photo, title: 'Vacances', text: 'Regarde', url: 'https://exemple.org' }));

    expect(response?.status).toBe(303);
    expect(new URL(response?.headers.get('location') ?? '').pathname).toBe('/share');
    expect([...rowsIn(store).keys()]).toEqual([idIn(response) ?? '']);
    const record = stored(store);
    expect(record?.files.map((file) => file.name)).toEqual(['plage.jpg']);
    expect(record).toMatchObject({ title: 'Vacances', text: 'Regarde', url: 'https://exemple.org' });
    expect(typeof record?.receivedAt).toBe('number');
  });

  test('un partage de texte seul est rangé sans fichier', async () => {
    const store = fakeIndexedDb();
    await post(store, formOf({ text: 'Bonjour' }));
    expect(stored(store)).toMatchObject({ files: [], text: 'Bonjour', title: '', url: '' });
  });

  test('ne prend que les fichiers : une entrée texte déguisée en champ de fichier n’est pas un fichier', async () => {
    const store = fakeIndexedDb();
    await post(store, formOf({ media: 'pas-un-fichier' }));
    expect(stored(store)?.files).toEqual([]);
  });

  test('borne le nombre de fichiers aux plafonds communs (D10), et nomme ceux qui n’entrent pas (#26812)', async () => {
    const store = fakeIndexedDb();
    const files = Array.from({ length: SHARE_LIMITS.maxFiles + 3 }, (_, i) => new File(['x'], `p${i}.png`, { type: 'image/png' }));
    await post(store, formOf({ media: files }));
    expect(stored(store)?.files.map((file) => file.name)).toEqual(files.slice(0, SHARE_LIMITS.maxFiles).map((file) => file.name));
    expect(stored(store)?.lost).toEqual(files.slice(SHARE_LIMITS.maxFiles).map((file) => file.name));
  });

  test('borne le poids total : un fichier qui ferait dépasser est écarté, les suivants aussi', async () => {
    const store = fakeIndexedDb();
    const small = new File(['x'], 'petit.png', { type: 'image/png' });
    const huge = Object.defineProperty(new File(['x'], 'enorme.mp4', { type: 'video/mp4' }), 'size', { value: SHARE_LIMITS.maxTotalBytes + 1 });
    const after = new File(['x'], 'apres.png', { type: 'image/png' });
    const entries: [string, File][] = [small, huge, after].map((file) => ['media', file]);
    const form = { get: () => null, entries: () => entries[Symbol.iterator]() } as unknown as FormData;
    await post(store, form);
    expect(stored(store)?.files.map((file) => file.name)).toEqual(['petit.png']);
    expect(stored(store)?.lost).toEqual(['enorme.mp4', 'apres.png']);
  });

  test('range tout fichier non vide (D9) : un son, un document ; un fichier vide n’occupe pas de place', async () => {
    const store = fakeIndexedDb();
    const vide = new File([], 'vide.txt', { type: 'text/plain' });
    const voice = new File(['x'], 'note.m4a', { type: 'audio/mp4' });
    const pdf = new File(['x'], 'devis.pdf', { type: 'application/pdf' });
    await post(store, formOf({ media: [vide, voice, pdf] }));
    expect(stored(store)?.files.map((file) => file.name)).toEqual(['note.m4a', 'devis.pdf']);
    expect(stored(store)?.lost).toEqual(['vide.txt']);
  });

  test('un champ de fichier laissé vide (sans nom ni octet) n’est pas un fichier perdu', async () => {
    const store = fakeIndexedDb();
    await post(store, formOf({ media: new File([], ''), text: 'Bonjour' }));
    expect(stored(store)).toMatchObject({ files: [], lost: [], text: 'Bonjour' });
  });

  test('borne le texte reçu comme la coque Android (20 000 caractères)', async () => {
    const store = fakeIndexedDb();
    await post(store, formOf({ text: 'x'.repeat(30_000), title: 't'.repeat(30_000), url: 'u'.repeat(30_000) }));
    const record = stored(store);
    expect([record?.text.length, record?.title.length, record?.url.length]).toEqual([20_000, 20_000, 20_000]);
  });

  test('un stockage qui refuse ne casse pas le retour : la page s’ouvre, et sait que le partage est perdu (#26812)', async () => {
    const store = fakeIndexedDb();
    store.failOpen();
    const response = await post(store, formOf({ text: 'Bonjour' }));
    expect(response?.status).toBe(303);
    expect(response?.headers.get('location')).toBe(`${ORIGIN}${SHARE_FAILED_PATH}`);
  });

  test('une transaction abandonnée (quota épuisé) se dit de la même façon', async () => {
    const store = fakeIndexedDb();
    store.failWrites();
    const response = await post(store, formOf({ media: new File(['abc'], 'plage.jpg', { type: 'image/jpeg' }) }));
    expect(response?.headers.get('location')).toBe(`${ORIGIN}${SHARE_FAILED_PATH}`);
    expect(stored(store)).toBeUndefined();
  });

  test('sans verrou à prendre, personne ne saurait quand il est rangé : il se dit perdu', async () => {
    const refused = { request: () => Promise.reject(new Error('contexte refusé')) } as unknown as LockManager;
    const response = await post(fakeIndexedDb(), formOf({ text: 'Bonjour' }), { locks: refused });
    expect(response?.headers.get('location')).toBe(`${ORIGIN}${SHARE_FAILED_PATH}`);
  });

  test('ignore ce qui n’est pas un POST sur /share de cette origine', async () => {
    const store = fakeIndexedDb();
    expect(await post(store, formOf({ text: 'x' }), { method: 'GET' })).toBeNull();
    expect(await post(store, formOf({ text: 'x' }), { url: `${ORIGIN}/share/autre` })).toBeNull();
    expect(await post(store, formOf({ text: 'x' }), { url: `${ORIGIN}/api/v1/share` })).toBeNull();
    expect(await post(store, formOf({ text: 'x' }), { url: 'https://autre.example/share' })).toBeNull();
    expect(stored(store)).toBeUndefined();
  });

  test('JUMEAU GATÉ : ce que le worker écrit, la page le lit, puis le purge', async () => {
    const store = fakeIndexedDb();
    const media = [photoNamed('plage.jpg'), new File([], 'vide.txt', { type: 'text/plain' })];
    const take = inboxOf(store);
    const id = idIn(await post(store, formOf({ media, text: 'Regarde' })));

    const first = await take(id);
    expect(first).toMatchObject({ text: 'Regarde', lost: ['vide.txt'] });
    expect(namesOf(first)).toEqual(['plage.jpg']);
    expect(rowsIn(store).size).toBe(0);
    expect(await take(id)).toBeNull();
  });
});

const inboxOf =
  (store: FakeIndexedDb, locks: LockManager = fakeLocks(), signal?: AbortSignal) =>
  (id: string | null) =>
    takeWebShare({ id, indexedDB: store.factory, whenReceived: (awaited) => whenShareReceived(awaited, signal, locks) });

const namesOf = (arrival: Awaited<ReturnType<typeof takeWebShare>>) => (arrival === null || arrival === 'lost' ? arrival : arrival.files.map((file) => file.name));

/** Un très gros partage : le navigateur met des secondes à en remettre les fichiers au worker. */
function heavy() {
  const gates: { arrive: (form: FormData) => void; cut: (reason: Error) => void } = { arrive: () => undefined, cut: () => undefined };
  const body = new Promise<FormData>((resolve, reject) => Object.assign(gates, { arrive: resolve, cut: reject }));
  return { body, arrive: (form: FormData) => gates.arrive(form), cut: () => gates.cut(new Error('corps coupé')) };
}

describe('#26814 — un très gros partage : la page s’ouvre avant que ses fichiers ne soient là', () => {
  test('la redirection n’attend pas les fichiers ; la page attend qu’ils soient rangés, puis les lit', async () => {
    const [store, locks, share] = [fakeIndexedDb(), fakeLocks(), heavy()];
    const { answer, kept } = send(store, share.body, { locks });
    const response = await answer;
    expect(response?.status).toBe(303);

    const states: string[] = [];
    const taking = inboxOf(store, locks)(idIn(response)).then((arrival) => (states.push('lu'), arrival));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(states).toEqual([]);

    share.arrive(formOf({ media: photoNamed('film.mp4') }));
    await kept;
    expect(namesOf(await taking)).toEqual(['film.mp4']);
  });

  test('un corps coupé en route, ou un disque plein, se dit perdu — jamais une attente sans fin', async () => {
    for (const fail of ['cut', 'quota'] as const) {
      const [store, locks, share] = [fakeIndexedDb(), fakeLocks(), heavy()];
      const { answer } = send(store, share.body, { locks });
      const id = idIn((await answer) ?? null);
      if (fail === 'quota') store.failWrites();
      if (fail === 'cut') share.cut();
      else share.arrive(formOf({ media: photoNamed('film.mp4') }));
      expect(await inboxOf(store, locks)(id)).toBe('lost');
      expect(rowsIn(store).size).toBe(0);
    }
  });

  test('quitter la page pendant l’attente ne lit rien : le partage reste à qui revient', async () => {
    const [store, locks, share, leaving] = [fakeIndexedDb(), fakeLocks(), heavy(), new AbortController()];
    const { answer, kept } = send(store, share.body, { locks });
    const id = idIn((await answer) ?? null);
    const taking = inboxOf(store, locks, leaving.signal)(id);
    const given = taking.then(
      () => 'lu',
      () => 'laissé',
    );
    leaving.abort();
    expect(await given).toBe('laissé');
    share.arrive(formOf({ media: photoNamed('film.mp4') }));
    await kept;
    expect(namesOf(await inboxOf(store, locks)(id))).toEqual(['film.mp4']);
  });
});

describe('#26814 — un second partage ne touche pas au premier', () => {
  test('lancé avant la fin du premier : chacun garde ses fichiers, et sa page', async () => {
    const [store, locks, first] = [fakeIndexedDb(), fakeLocks(), heavy()];
    const one = send(store, first.body, { locks });
    const two = send(store, formOf({ media: photoNamed('deux.jpg') }), { locks });
    await two.kept;
    first.arrive(formOf({ media: photoNamed('un.jpg') }));
    await one.kept;
    const take = inboxOf(store, locks);
    expect(namesOf(await take(idIn((await two.answer) ?? null)))).toEqual(['deux.jpg']);
    expect(namesOf(await take(idIn((await one.answer) ?? null)))).toEqual(['un.jpg']);
  });

  test('un partage jamais ouvert depuis une heure part avec le suivant', async () => {
    const store = fakeIndexedDb();
    const old = `${Date.now() - SHARE_MAX_AGE_MS - 1000}-oublie`;
    store.put(SHARE_DB_NAME, SHARE_STORE_NAME, old, { receivedAt: 0, files: [], text: 'oublié', title: '', url: '' });
    const id = idIn(await post(store, formOf({ text: 'Bonjour' })));
    expect([...rowsIn(store).keys()]).toEqual([id ?? '']);
  });
});
