import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import type { HttpTransport } from '../api/http';
import type { SafeStorage } from '../storage';

import { createTranslationRequestStore, REQUEST_STORAGE_PREFIX, requestInto, requestsForContent } from './request-store';
import { createTranslationRequests, DEVICE_SILENCE_MS } from './requests';

const START = Date.parse('2026-12-24T10:00:00.000Z');
const target = { kind: 'message', id: 'm1' } as const;
const place = { kind: 'message', conversationId: 'c1', messageId: 'm1' } as const;

const memoryStorage = (): SafeStorage & { readonly kept: Map<string, string> } => {
  const kept = new Map<string, string>();
  return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
};

const served = (over: Partial<TranslationRequest> = {}): TranslationRequest => ({
  target,
  sourceLanguage: 'en',
  targetLanguage: 'fr',
  contentVersion: 'v1',
  engine: 'meeshy',
  stages: [{ kind: 'text', state: 'running' }],
  state: 'running',
  failure: null,
  requestedAt: new Date(START).toISOString(),
  updatedAt: new Date(START + 1000).toISOString(),
  ...over,
});
const ready = (over: Partial<TranslationRequest> = {}) => served({ state: 'ready', stages: [{ kind: 'text', state: 'ready' }], updatedAt: new Date(START + 5000).toISOString(), ...over });

type SentRequest = { readonly method: string; readonly path: string; readonly body?: unknown };
type Reply = { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly status: number; readonly error: string; readonly code?: string };

const setup = (options: { readonly storage?: SafeStorage; readonly replies?: Partial<Record<'GET' | 'POST', () => Reply>> } = {}) => {
  const clock = { now: START };
  const calls: SentRequest[] = [];
  const announced: TranslationEntry[] = [];
  const replies = { POST: (): Reply => ({ ok: true, data: served() }), GET: (): Reply => ({ ok: true, data: [] }), ...options.replies };
  const transport = {
    request: async (req: SentRequest) => {
      calls.push(req);
      return replies[req.method as 'GET' | 'POST']();
    },
  } as unknown as HttpTransport;
  const requests = createTranslationRequestStore(options.storage ?? memoryStorage());
  requests.bind('user:u1');
  const queryClient = new QueryClient();
  const threads: string[] = [];
  queryClient.invalidateQueries = async (filters) => void threads.push(JSON.stringify(filters?.queryKey));
  /** Les attentes du texte, en main. */
  const waiting: (() => void)[] = [];
  const api = createTranslationRequests({
    requests,
    transport,
    queryClient,
    announce: (entry) => void announced.push(entry),
    now: () => clock.now,
    afterTextGrace: (run) => void waiting.push(run),
  });
  const entry = () => requestInto(requestsForContent(requests.store.getState().entries, target), 'fr');
  return { api, requests, calls, announced, clock, entry, queryClient, threads, graceElapses: () => waiting.splice(0).forEach((run) => run()) };
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Une demande de traduction dure plus longtemps que l’écran (#26314)', () => {
  test('elle paraît en cours tout de suite, avant toute réponse', () => {
    const { api, entry } = setup();
    api.request({ target, language: 'fr', place });
    expect(entry()?.request.state).toBe('pending');
  });

  test('redemander la même chose n’envoie rien de plus', async () => {
    const { api, calls } = setup();
    api.request({ target, language: 'fr', place });
    api.request({ target, language: 'fr-FR', place });
    await settled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ target, targetLanguage: 'fr' });
  });

  test('fermer l’app ne la perd pas : elle se retrouve au lancement suivant, avec l’endroit où lire', async () => {
    const storage = memoryStorage();
    const first = setup({ storage });
    first.api.request({ target, language: 'fr', place });
    await settled();
    const second = setup({ storage });
    expect(second.entry()?.request.state).toBe('running');
    expect(second.entry()?.place).toEqual(place);
  });

  test('conclue pendant l’absence, elle s’annonce au retour, une seule fois', async () => {
    const { api, announced } = setup({ replies: { GET: () => ({ ok: true, data: [ready()] }) } });
    api.request({ target, language: 'fr', place });
    await settled();
    await api.sync();
    await api.sync();
    api.receive(ready());
    expect(announced.map((entry) => entry.request.state)).toEqual(['ready']);
  });

  test('une demande déjà conclue sur un autre appareil entre sans annonce', async () => {
    const { api, announced, entry } = setup({ replies: { GET: () => ({ ok: true, data: [ready()] }) } });
    await api.sync();
    expect(entry()?.request.state).toBe('ready');
    expect(announced).toEqual([]);
  });

  test('revenir dans l’app sans demande en cours ne relit pas le serveur (#26647)', async () => {
    const { api, calls } = setup();
    await api.sync();
    await api.sync();
    await api.sync();
    expect(calls.map(({ method }) => method)).toEqual(['GET']);
  });

  test('une demande en cours se relit à chaque retour, jusqu’à sa fin (#26647)', async () => {
    let state = served();
    const { api, calls } = setup({ replies: { GET: () => ({ ok: true, data: [state] }) } });
    await api.sync();
    await api.sync();
    state = ready();
    await api.sync();
    await api.sync();
    expect(calls.filter(({ method }) => method === 'GET')).toHaveLength(3);
  });

  test('un compte qui arrive relit les siennes, et une lecture en échec reste due (#26647)', async () => {
    let failing = true;
    const { api, requests, calls } = setup({ replies: { GET: () => (failing ? { ok: false, status: 0, error: 'réseau' } : { ok: true, data: [] }) } });
    await api.sync();
    failing = false;
    await api.sync();
    requests.bind('user:u2');
    await api.sync();
    await api.sync();
    expect(calls).toHaveLength(3);
  });

  test('sans réseau, elle reste en attente et repart au retour', async () => {
    const reachable = { is: false };
    const { api, calls, entry } = setup({ replies: { POST: () => (reachable.is ? { ok: true, data: served() } : { ok: false, status: 0, error: 'réseau' }) } });
    api.request({ target, language: 'fr', place });
    await settled();
    expect(entry()?.request.state).toBe('pending');
    reachable.is = true;
    await api.sync();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2);
    expect(entry()?.request.state).toBe('running');
  });

  test('un refus de l’auteur se dit comme un accord manquant', async () => {
    const { api, entry, announced } = setup({ replies: { POST: () => ({ ok: false, status: 403, error: 'non', code: 'TRANSLATION_REQUESTER_CONSENT_REQUIRED' }) } });
    api.request({ target, language: 'fr', place });
    await settled();
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'consent-required' });
    expect(announced).toHaveLength(1);
  });

  test('trente minutes de silence font un échec, jamais une attente sans fin', async () => {
    const { api, clock, entry } = setup();
    api.request({ target, language: 'fr', place });
    await settled();
    clock.now += 31 * 60 * 1000;
    await api.sync();
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'timeout' });
  });

  test('après un échec, réessayer relance', async () => {
    const { api, calls } = setup({ replies: { POST: () => ({ ok: false, status: 503, error: 'occupé' }) } });
    api.request({ target, language: 'fr', place });
    await settled();
    api.request({ target, language: 'fr', place });
    await settled();
    expect(calls).toHaveLength(2);
  });

  test('la déconnexion efface tout, et une réponse tardive n’écrit pas sous le compte suivant', async () => {
    const storage = memoryStorage();
    const { api, requests } = setup({ storage });
    api.request({ target, language: 'fr', place });
    requests.bind('user:u2');
    await settled();
    expect(requests.store.getState().entries).toEqual({});
    expect(storage.kept.has(`${REQUEST_STORAGE_PREFIX}user:u1`)).toBe(false);
  });

  test('une réserve illisible vaut une réserve vide', () => {
    const storage = memoryStorage();
    storage.setItem(`${REQUEST_STORAGE_PREFIX}user:u1`, '[{"request":{"state":"ready"}},');
    expect(setup({ storage }).entry()).toBeUndefined();
  });
});

describe('Quand l’appareil traduit', () => {
  test('sa réponse conclut la demande, sans rien demander au serveur', () => {
    const { api, calls, entry } = setup();
    api.followDevice({ target, language: 'fr', place, mayLeaveDevice: true });
    api.deviceDelivered('m1', 'fr');
    expect(entry()?.request).toMatchObject({ engine: 'device', state: 'ready' });
    expect(calls).toEqual([]);
  });

  test('silencieux, il laisse la place à Meeshy pour un contenu que le serveur lit déjà', async () => {
    const { api, clock, entry } = setup();
    api.followDevice({ target, language: 'fr', place, mayLeaveDevice: true });
    clock.now += DEVICE_SILENCE_MS;
    await api.sync();
    expect(entry()?.request.engine).toBe('meeshy');
  });

  test('silencieux sur un contenu chiffré, il échoue : rien ne part jamais au serveur', async () => {
    const { api, calls, clock, entry } = setup();
    api.followDevice({ target, language: 'fr', place, mayLeaveDevice: false });
    clock.now += DEVICE_SILENCE_MS;
    await api.sync();
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'unavailable' });
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
  });
});

/* UNE TRADUCTION QUI ARRIVE NE FAIT PAS RELIRE LE FIL (#26651) — le texte vient par `message:translation`, la piste par
   `message:attachment-updated` ; la page ne se relit que si le cache ne les tient pas. */
describe('la fin d’une demande et la page du fil (#26651)', () => {
  const THREAD = JSON.stringify(['conversations', 'c1', 'messages']);
  const inFrench = { targetLanguage: 'fr', translatedContent: 'Bonjour' };
  const hold = (queryClient: QueryClient, message: Record<string, unknown>): void =>
    void queryClient.setQueryData(['conversations', 'c1', 'messages'], {
      pages: [{ messages: [{ id: 'm1', conversationId: 'c1', content: 'Hello', originalLanguage: 'en', translations: [], ...message }], hasOlder: false, nextCursor: null }],
      pageParams: [undefined],
    });
  const asked = async (options: Parameters<typeof setup>[0] = {}) => {
    const bench = setup(options);
    hold(bench.queryClient, {});
    bench.api.request({ target, language: 'fr', place });
    await settled();
    return bench;
  };

  test('le texte est déjà là : aucune relecture', async () => {
    const { api, queryClient, threads, graceElapses } = await asked();
    hold(queryClient, { translations: [inFrench] });
    api.receive(ready());
    graceElapses();
    expect(threads).toEqual([]);
  });

  test('le texte suit la fin de la demande de peu : aucune relecture non plus', async () => {
    const { api, queryClient, threads, graceElapses } = await asked();
    api.receive(ready());
    expect(threads).toEqual([]);
    hold(queryClient, { translations: [inFrench] });
    graceElapses();
    expect(threads).toEqual([]);
  });

  test('le texte ne vient pas (contenu protégé, événement perdu) : le fil se relit, une fois', async () => {
    const { api, threads, graceElapses } = await asked();
    api.receive(ready());
    graceElapses();
    expect(threads).toEqual([THREAD]);
  });

  test('la traduction existait déjà : la réponse la dit prête, le fil se relit sans attendre', async () => {
    const { threads } = await asked({ replies: { POST: () => ({ ok: true, data: ready() }) } });
    expect(threads).toEqual([THREAD]);
  });

  test('le message n’est pas en cache : la page est marquée périmée tout de suite', async () => {
    const { api, threads, queryClient } = await asked();
    queryClient.removeQueries({ queryKey: ['conversations'] });
    api.receive(ready());
    expect(threads).toEqual([THREAD]);
  });

  test('un vocal attend son texte ET sa piste', async () => {
    const { api, queryClient, threads, graceElapses } = await asked();
    const voice = (track: Record<string, unknown>) => ({ content: '', attachments: [{ id: 'a1', mimeType: 'audio/webm', translations: { fr: { transcription: 'Bonjour', ...track } } }] });
    hold(queryClient, voice({}));
    const spoken = ready({ stages: [{ kind: 'text', state: 'ready' }, { kind: 'voice', state: 'ready' }] as TranslationRequest['stages'] });
    api.receive(spoken);
    graceElapses();
    expect(threads).toEqual([THREAD]);

    const other = await asked();
    hold(other.queryClient, voice({ url: '/api/v1/attachments/file/fr.mp3' }));
    other.api.receive(spoken);
    other.graceElapses();
    expect(other.threads).toEqual([]);
  });
});
