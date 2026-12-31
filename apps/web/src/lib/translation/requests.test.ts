import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { createHttpTransport, type HttpTransport } from '../api/http';
import type { SafeStorage } from '../storage';
import { createManualClock } from '@/test-support/manual-clock';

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

const setup = (options: { readonly storage?: SafeStorage; readonly replies?: Partial<Record<'GET' | 'POST', () => Reply>>; readonly transportAt?: (now: () => number) => HttpTransport } = {}) => {
  const clock = { now: START };
  const timers = createManualClock();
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
    transport: options.transportAt?.(() => clock.now) ?? transport,
    queryClient,
    announce: (entry) => void announced.push(entry),
    now: () => clock.now,
    afterTextGrace: (run) => void waiting.push(run),
    afterThrottle: timers.schedule,
  });
  const entry = () => requestInto(requestsForContent(requests.store.getState().entries, target), 'fr');
  /** Le temps passe sans que personne touche à l’app, et les réponses reviennent. */
  const elapse = async (ms: number): Promise<void> => {
    clock.now += ms;
    timers.advance(ms);
    await answered();
  };
  return { api, requests, calls, announced, clock, entry, queryClient, threads, elapse, graceElapses: () => waiting.splice(0).forEach((run) => run()) };
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Une réponse lue par le vrai transport se décode en plusieurs tours. */
const answered = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await settled();
};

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

/* LA PASSERELLE COMPTE CES DEMANDES À LA MINUTE (#26658) — vingt par compte (`createSocialTranslateRateLimitConfig`). La
   suivante reçoit un 429 : le serveur n’a rien dit d’elle. Même règle que `TranslationRequestCenter.swift`. Les réponses sont
   celles de la passerelle (`rateLimitRefusalResponse`, `sendError`), lues par le vrai transport. */
describe('une demande freinée par un 429 (#26658)', () => {
  const MINUTE = 60_000;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const refusedByLimiter = (error: string) => json(429, { success: false, error, message: error, code: 'RATE_LIMIT_EXCEEDED' }, { 'retry-after': '41' });
  const throttled = () => refusedByLimiter('Trop de demandes de traduction (social/translate). Veuillez patienter.');

  /** La passerelle : `answer` reçoit le rang de la demande dans sa minute, et depuis le début. Un lot (C19) compte chacun de ses contenus, et rend pour chacun sa demande ou son refus. */
  const gateway = (answer: (rank: { readonly inMinute: number; readonly overall: number }, body: { readonly target: TranslationRequest['target']; readonly targetLanguage: string }) => Response) => {
    const posts: number[] = [];
    const transportAt = (now: () => number): HttpTransport =>
      createHttpTransport({
        base: '',
        fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          if (init?.method !== 'POST') return json(200, { success: true, data: [] });
          const at = now();
          const answerOne = (body: { readonly target: TranslationRequest['target']; readonly targetLanguage: string }): Response => {
            posts.push(at);
            return answer({ inMinute: posts.filter((sent) => at - sent < MINUTE).length, overall: posts.length }, body);
          };
          const { targets, target: only, targetLanguage } = JSON.parse(String(init.body));
          if (targets === undefined) return answerOne({ target: only, targetLanguage });
          const entries = (targets as readonly TranslationRequest['target'][]).map(async (one) => {
            const response = answerOne({ target: one, targetLanguage });
            const { data, code } = await response.json();
            return { target: one, ...(response.ok ? { request: data } : { refusal: { status: response.status, code } }) };
          });
          return json(200, { success: true, data: await Promise.all(entries) });
        }) as typeof fetch,
      });
    return { posts, transportAt };
  };
  const accepted = (body: { readonly target: TranslationRequest['target']; readonly targetLanguage: string }) => json(200, { success: true, data: served(body) });

  test('elle reste en route et repart d’elle-même une fois la minute passée', async () => {
    const { posts, transportAt } = gateway(({ overall }, body) => (overall === 1 ? throttled() : accepted(body)));
    const { api, entry, announced, elapse } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();
    expect(entry()?.request).toMatchObject({ state: 'pending', failure: null });

    await elapse(MINUTE - 1);
    expect(posts).toHaveLength(1);
    await elapse(1);
    expect(posts).toHaveLength(2);
    expect(entry()?.request.state).toBe('running');
    expect(announced).toEqual([]);
  });

  test('cinquante messages traduits d’un coup partent tous, vingt par minute, et aucun n’échoue', async () => {
    const { posts, transportAt } = gateway(({ inMinute }, body) => (inMinute > 20 ? throttled() : accepted(body)));
    const { api, requests, announced, elapse } = setup({ transportAt });
    const states = () => Object.values(requests.store.getState().entries).map(({ request }) => request.state);
    Array.from({ length: 50 }, (_, rank) => `m${rank}`).forEach((id) => api.request({ target: { kind: 'message', id }, language: 'fr', place: { kind: 'message', conversationId: 'c1', messageId: id } }));
    await answered();
    expect(states().filter((state) => state === 'running')).toHaveLength(20);
    await elapse(MINUTE);
    expect(states().filter((state) => state === 'running')).toHaveLength(40);
    await elapse(MINUTE);
    expect(states()).toEqual(Array.from({ length: 50 }, () => 'running'));
    expect(posts).toHaveLength(50 + 30 + 10);
    expect(announced).toEqual([]);
  });

  test('un frein qui dure ne devient un échec qu’à trente minutes, et plus rien ne part ensuite', async () => {
    const { posts, transportAt } = gateway(throttled);
    const { api, entry, announced, elapse } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();
    for (let minute = 1; minute <= 30; minute += 1) await elapse(MINUTE);
    expect(entry()?.request.state).toBe('pending');
    expect(announced).toEqual([]);

    await elapse(MINUTE);
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'timeout' });
    expect(announced).toHaveLength(1);
    const sent = posts.length;
    await elapse(MINUTE);
    await elapse(MINUTE);
    expect(posts).toHaveLength(sent);
  });

  test('un 503 reste une panne : il se dit tout de suite, et rien ne repart sans la personne', async () => {
    const { posts, transportAt } = gateway(() => json(503, { success: false, error: 'Service indisponible', message: 'Service indisponible', code: 'SERVICE_UNAVAILABLE' }));
    const { api, entry, announced, elapse } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'unavailable' });
    expect(announced).toHaveLength(1);
    await elapse(MINUTE);
    expect(posts).toHaveLength(1);
  });

  test('une passerelle sans cette route (production du 2026-12-24) la freine puis la refuse : l’échec se dit une fois, sans boucle (#9223)', async () => {
    const { posts, transportAt } = gateway(({ overall }) =>
      overall === 1
        ? refusedByLimiter('Trop de requêtes. Veuillez réessayer plus tard.')
        : json(404, { message: 'Route POST:/api/v1/translation-requests not found', error: 'Not Found', statusCode: 404 }),
    );
    const { api, entry, announced, elapse } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();
    expect(entry()?.request.state).toBe('pending');
    await elapse(MINUTE);
    await elapse(MINUTE);
    expect(entry()?.request).toMatchObject({ state: 'failed', failure: 'unavailable' });
    expect(announced).toHaveLength(1);
    expect(posts).toHaveLength(2);
  });

  test('revenir dans l’app à l’instant où la minute s’achève n’envoie chaque demande qu’une fois', async () => {
    const { posts, transportAt } = gateway(({ inMinute }, body) => (inMinute > 20 ? throttled() : accepted(body)));
    const { api, requests, elapse } = setup({ transportAt });
    Array.from({ length: 30 }, (_, rank) => `m${rank}`).forEach((id) => api.request({ target: { kind: 'message', id }, language: 'fr', place: { kind: 'message', conversationId: 'c1', messageId: id } }));
    await answered();
    expect(posts).toHaveLength(30);

    /* L’app en arrière-plan gèle les minuteurs : au retour, l’échéance passée et la relecture tombent ensemble. */
    const woken = elapse(5 * MINUTE);
    await Promise.all([woken, api.sync()]);
    await answered();
    expect(posts).toHaveLength(30 + 10);
    expect(Object.values(requests.store.getState().entries).map(({ request }) => request.state)).toEqual(Array.from({ length: 30 }, () => 'running'));
  });

  test('un envoi perdu pendant que l’app dormait se refait au retour, sans attendre le suivant', async () => {
    const connection = { drops: (): void => undefined };
    const reached: number[] = [];
    const transportAt = (now: () => number): HttpTransport =>
      createHttpTransport({
        base: '',
        fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          if (init?.method !== 'POST') return json(200, { success: true, data: [] });
          reached.push(now());
          if (reached.length > 1) return accepted(JSON.parse(String(init.body)));
          return new Promise<Response>((_resolve, reject) => {
            connection.drops = () => reject(new TypeError('Load failed'));
          });
        }) as typeof fetch,
      });
    const { api, entry } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();

    const back = api.sync();
    await answered();
    expect(reached).toHaveLength(1);
    connection.drops();
    await back;
    expect(reached).toHaveLength(2);
    expect(entry()?.request.state).toBe('running');
  });

  test('l’app se ferme pendant l’attente : la demande se retrouve en route et repart au lancement suivant', async () => {
    const storage = memoryStorage();
    const { posts, transportAt } = gateway(({ overall }, body) => (overall === 1 ? throttled() : accepted(body)));
    const closed = setup({ storage, transportAt });
    closed.api.request({ target, language: 'fr', place });
    await answered();

    const { api, entry, announced } = setup({ storage, transportAt });
    expect(entry()?.request).toMatchObject({ state: 'pending', failure: null });
    await api.sync();
    expect(posts).toHaveLength(2);
    expect(entry()?.request.state).toBe('running');
    expect(announced).toEqual([]);
  });

  test('le compte change pendant l’attente : rien de ce que le précédent a demandé ne part', async () => {
    const { posts, transportAt } = gateway(throttled);
    const { api, requests, elapse } = setup({ transportAt });
    api.request({ target, language: 'fr', place });
    await answered();
    requests.bind('user:u2');
    await elapse(MINUTE);
    expect(posts).toHaveLength(1);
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
    const { api, calls, clock, entry } = setup();
    api.followDevice({ target, language: 'fr', place, mayLeaveDevice: true });
    clock.now += DEVICE_SILENCE_MS;
    await api.sync();
    await answered();
    expect(entry()?.request.engine).toBe('meeshy');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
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
  /** L'index d'où la visionneuse sert ses pages se relit avec le fil (#9280). */
  const HUB = JSON.stringify(['conversation-media-hub', 'c1']);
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
    expect(threads).toEqual([THREAD, HUB]);
  });

  test('la traduction existait déjà : la réponse la dit prête, le fil se relit sans attendre', async () => {
    const { threads } = await asked({ replies: { POST: () => ({ ok: true, data: ready() }) } });
    expect(threads).toEqual([THREAD, HUB]);
  });

  test('le message n’est pas en cache : la page est marquée périmée tout de suite', async () => {
    const { api, threads, queryClient } = await asked();
    queryClient.removeQueries({ queryKey: ['conversations'] });
    api.receive(ready());
    expect(threads).toEqual([THREAD, HUB]);
  });

  test('#9280 — à la conclusion d’une traduction non tenue, l’invalidation couvre le fil ET l’index des médias', async () => {
    const { api, threads, graceElapses } = await asked();
    api.receive(ready());
    graceElapses();
    expect(threads).toContain(THREAD);
    expect(threads).toContain(HUB);
    expect(threads).toHaveLength(2);
  });

  test('un vocal attend son texte ET sa piste', async () => {
    const { api, queryClient, threads, graceElapses } = await asked();
    const voice = (track: Record<string, unknown>) => ({ content: '', attachments: [{ id: 'a1', mimeType: 'audio/webm', translations: { fr: { transcription: 'Bonjour', ...track } } }] });
    hold(queryClient, voice({}));
    const spoken = ready({ stages: [{ kind: 'text', state: 'ready' }, { kind: 'voice', state: 'ready' }] as TranslationRequest['stages'] });
    api.receive(spoken);
    graceElapses();
    expect(threads).toEqual([THREAD, HUB]);

    const other = await asked();
    hold(other.queryClient, voice({ url: '/api/v1/attachments/file/fr.mp3' }));
    other.api.receive(spoken);
    other.graceElapses();
    expect(other.threads).toEqual([]);
  });
});
