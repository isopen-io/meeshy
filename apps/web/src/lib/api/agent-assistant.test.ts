import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import {
  AGENT_QUERY_KEY,
  agentQueryOptions,
  changeAgentSettings,
  decodeAgentState,
  forgetAgentExchange,
  switchAgent,
  type AgentState,
} from './agent-assistant';
import { CONVERSATIONS_QUERY_KEY } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * L'AGENT MEESHY VU DU WEB (#24284) — activer, couper, régler, oublier. Chaque geste se voit avant la
 * réponse, se défait sur un refus, et ne touche QUE ce qu'il gouverne : un réglage enregistré pendant
 * qu'on coupe l'agent ne le rallume pas.
 */
const served: AgentState = {
  available: true,
  provider: 'anthropic',
  granted: true,
  policyVersion: '2026-12',
  conversationId: 'conv-agent',
  quota: { limit: 30, remaining: 12 },
  settings: { tone: 'friendly', length: 'short', language: null, interests: ['cuisine'], avoid: [] },
};

const ok = (state: unknown): ApiResult<unknown> => ({ ok: true, data: state }) as ApiResult<unknown>;
const refused = (status: number, code?: string): ApiResult<unknown> => ({ ok: false, status, error: code ?? 'refus', ...(code === undefined ? {} : { code }) });

type Answer = ApiResult<unknown> | Promise<ApiResult<unknown>>;

function world(options: { readonly cached?: AgentState; readonly answers?: readonly Answer[]; readonly online?: boolean; readonly identity?: () => string } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (options.cached !== undefined) queryClient.setQueryData(AGENT_QUERY_KEY, options.cached);
  const sent: HttpRequest[] = [];
  const answers = [...(options.answers ?? [])];
  const transport = {
    request: async (req: HttpRequest) => {
      sent.push(req);
      return answers.shift() ?? refused(500);
    },
    ...(options.identity === undefined ? {} : { identity: options.identity }),
  } as unknown as HttpTransport;
  const state = () => queryClient.getQueryData<AgentState>(AGENT_QUERY_KEY);
  return { deps: { transport, queryClient, isOnline: () => options.online ?? true }, queryClient, sent, state };
}

const deferred = () => {
  const box: { resolve: (value: ApiResult<unknown>) => void } = { resolve: () => undefined };
  const promise = new Promise<ApiResult<unknown>>((resolve) => {
    box.resolve = resolve;
  });
  return { promise, resolve: (value: ApiResult<unknown>) => box.resolve(value) };
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const lines = (sent: readonly HttpRequest[]) => sent.map((req) => `${req.method} ${req.path}`);

describe('lire l’état', () => {
  test('la charge de la passerelle se lit en entier', () => {
    expect(decodeAgentState({ ...served, grantedAt: '2026-12-26T08:00:00.000Z' })).toEqual(served);
  });

  test('un ton ou une longueur d’une version plus récente prend le défaut, sans perdre l’écran', () => {
    const decoded = decodeAgentState({ ...served, settings: { ...served.settings, tone: 'poetic', length: 'novel', interests: 'cuisine' } });
    expect(decoded?.settings).toEqual({ tone: 'friendly', length: 'short', language: null, interests: [], avoid: [] });
    expect(decoded?.granted).toBe(true);
  });

  test('sans interrupteur lisible, rien n’est deviné : la lecture échoue', () => {
    expect(decodeAgentState({ ...served, granted: 'yes' })).toBeNull();
    expect(decodeAgentState({ ...served, policyVersion: undefined })).toBeNull();
    expect(decodeAgentState(null)).toBeNull();
  });

  test('la requête part vers `/me/agent` et une charge illisible est un échec', async () => {
    const { deps, sent } = world({ answers: [ok(served), ok({})] });
    expect(await agentQueryOptions(deps).queryFn({})).toEqual(served);
    expect(lines(sent)).toEqual(['GET /api/v1/me/agent']);
    const failure = await agentQueryOptions(deps).queryFn({}).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
  });
});

describe('activer et couper', () => {
  const off: AgentState = { ...served, granted: false, conversationId: null };

  test('activer cite la version lue, et rend la conversation ouverte', async () => {
    const { deps, sent, state } = world({ cached: off, answers: [ok({ ...served, settings: { ...served.settings, tone: 'calm' } })] });
    const outcome = await switchAgent({ granted: true, policyVersion: '2026-12', deps });
    expect(outcome).toMatchObject({ status: 'saved', state: { granted: true, conversationId: 'conv-agent' } });
    expect(sent[0]).toMatchObject({ method: 'PUT', path: '/api/v1/me/agent', body: { granted: true, policyVersion: '2026-12' } });
    expect(state()).toMatchObject({ granted: true, conversationId: 'conv-agent' });
    expect(state()?.settings.tone).toBe('friendly');
  });

  test('la conversation née à l’activation fait relire la liste', async () => {
    const { deps, queryClient } = world({ cached: off, answers: [ok(served)] });
    queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, { pages: [], pageParams: [] });
    await switchAgent({ granted: true, policyVersion: '2026-12', deps });
    expect(queryClient.getQueryState(CONVERSATIONS_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  test('l’interrupteur bouge avant la réponse, et revient sur un refus', async () => {
    const answer = deferred();
    const { deps, state } = world({ cached: off, answers: [answer.promise] });
    const gesture = switchAgent({ granted: true, policyVersion: '2026-12', deps });
    await settled();
    expect(state()?.granted).toBe(true);
    answer.resolve(refused(503, 'AGENT_UNAVAILABLE'));
    expect(await gesture).toEqual({ status: 'unavailable' });
    expect(state()?.granted).toBe(false);
  });

  for (const [status, code, expected] of [
    [409, 'CONSENT_POLICY_VERSION_MISMATCH', 'policyChanged'],
    [409, 'AGENT_BUSY', 'busy'],
    [429, undefined, 'tooMany'],
    [503, 'AGENT_UNAVAILABLE', 'unavailable'],
    [500, undefined, 'failed'],
    [0, undefined, 'failed'],
  ] as const) {
    test(`activer refusé en ${status} (${code ?? 'sans code'}) : ${expected}, sans second essai`, async () => {
      const { deps, sent } = world({ cached: off, answers: [refused(status, code)] });
      expect(await switchAgent({ granted: true, policyVersion: '2026-12', deps })).toEqual({ status: expected });
      expect(sent).toHaveLength(1);
    });
  }

  for (const [trouble, status, code] of [
    ['occupé', 409, 'AGENT_BUSY'],
    ['réseau perdu', 0, undefined],
    ['panne', 502, undefined],
  ] as const) {
    test(`couper insiste une fois quand la passerelle trébuche (${trouble})`, async () => {
      const { deps, sent, state } = world({ cached: served, answers: [refused(status, code), ok({ ...served, granted: false })] });
      expect(await switchAgent({ granted: false, policyVersion: '2026-12', deps })).toMatchObject({ status: 'saved' });
      expect(sent).toHaveLength(2);
      expect(state()?.granted).toBe(false);
    });
  }

  test('couper qui n’aboutit pas rend l’interrupteur à « activé » : l’écran ne ment pas', async () => {
    const { deps, state } = world({ cached: served, answers: [refused(500), refused(500)] });
    expect(await switchAgent({ granted: false, policyVersion: '2026-12', deps })).toEqual({ status: 'failed' });
    expect(state()?.granted).toBe(true);
  });

  test('couper pendant une activation qui traîne : la coupure gagne et part en dernier', async () => {
    const slow = deferred();
    const { deps, sent, state } = world({ cached: off, answers: [slow.promise, ok({ ...served, granted: false })] });
    const on = switchAgent({ granted: true, policyVersion: '2026-12', deps });
    await settled();
    const cut = switchAgent({ granted: false, policyVersion: '2026-12', deps });
    await settled();
    expect(state()?.granted).toBe(false);
    slow.resolve(ok(served));
    expect(await on).toEqual({ status: 'superseded' });
    expect(await cut).toMatchObject({ status: 'saved' });
    expect(sent.map((req) => (req.body as { readonly granted: boolean }).granted)).toEqual([true, false]);
    expect(state()?.granted).toBe(false);
  });

  test('activé puis coupé avant que rien ne soit parti : seule la coupure part', async () => {
    const { deps, sent } = world({ cached: off, answers: [ok({ ...served, granted: false })] });
    const outcomes = await Promise.all([
      switchAgent({ granted: true, policyVersion: '2026-12', deps }),
      switchAgent({ granted: false, policyVersion: '2026-12', deps }),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['superseded', 'saved']);
    expect(sent.map((req) => req.body)).toEqual([{ granted: false, policyVersion: '2026-12' }]);
  });

  test('après un échec, l’état se relit : une réponse perdue ne dit pas si le geste a abouti', async () => {
    const { deps, queryClient } = world({ cached: off, answers: [refused(0)] });
    await switchAgent({ granted: true, policyVersion: '2026-12', deps });
    expect(queryClient.getQueryState(AGENT_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  test('une lecture partie avant la coupure et revenue après ne rallume rien', async () => {
    const reading = deferred();
    const { deps, queryClient, state } = world({ cached: served, answers: [reading.promise, ok({ ...served, granted: false })] });
    const read = queryClient.fetchQuery(agentQueryOptions(deps)).catch(() => undefined);
    await settled();
    await switchAgent({ granted: false, policyVersion: '2026-12', deps });
    reading.resolve(ok(served));
    await read;
    await settled();
    expect(state()?.granted).toBe(false);
  });

  test('hors ligne, rien ne part et rien ne bouge', async () => {
    const { deps, sent, state } = world({ cached: served, online: false });
    expect(await switchAgent({ granted: false, policyVersion: '2026-12', deps })).toEqual({ status: 'offline' });
    expect(sent).toEqual([]);
    expect(state()).toEqual(served);
  });

  test('un autre compte ouvert pendant le geste n’hérite de rien', async () => {
    const answer = deferred();
    const box = { account: 'ada' };
    const { deps, queryClient, state } = world({ cached: off, answers: [answer.promise], identity: () => box.account });
    const gesture = switchAgent({ granted: true, policyVersion: '2026-12', deps });
    await settled();
    box.account = 'bob';
    const bobs: AgentState = { ...off, settings: { ...off.settings, interests: ['échecs'] } };
    queryClient.setQueryData(AGENT_QUERY_KEY, bobs);
    answer.resolve(ok(served));
    expect(await gesture).toEqual({ status: 'superseded' });
    expect(state()).toEqual(bobs);
  });
});

describe('régler', () => {
  test('le réglage se voit avant la réponse ; elle ne touche que lui', async () => {
    const answer = deferred();
    const { deps, sent, state } = world({ cached: served, answers: [answer.promise] });
    const gesture = changeAgentSettings({ patch: { tone: 'direct' }, deps });
    await settled();
    expect(state()?.settings.tone).toBe('direct');
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: '/api/v1/me/agent/settings', body: { tone: 'direct' } });
    answer.resolve(ok({ ...served, granted: false, conversationId: null, settings: { ...served.settings, tone: 'direct', length: 'long' } }));
    expect(await gesture).toMatchObject({ status: 'saved' });
    expect(state()).toEqual({ ...served, settings: { ...served.settings, tone: 'direct' } });
  });

  test('un refus ne défait que le réglage refusé', async () => {
    const { deps, state } = world({ cached: served, answers: [refused(500), ok({ ...served, settings: { ...served.settings, length: 'long' } })] });
    const outcomes = await Promise.all([
      changeAgentSettings({ patch: { tone: 'direct' }, deps }),
      changeAgentSettings({ patch: { length: 'long' }, deps }),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['failed', 'saved']);
    expect(state()?.settings).toMatchObject({ tone: 'friendly', length: 'long' });
  });

  test('deux réglages différents partent l’un après l’autre', async () => {
    const first = deferred();
    const { deps, sent } = world({ cached: served, answers: [first.promise, ok({ ...served, settings: { ...served.settings, tone: 'direct', length: 'long' } })] });
    const tone = changeAgentSettings({ patch: { tone: 'direct' }, deps });
    const length = changeAgentSettings({ patch: { length: 'long' }, deps });
    await settled();
    expect(sent.map((req) => req.body)).toEqual([{ tone: 'direct' }]);
    first.resolve(ok({ ...served, settings: { ...served.settings, tone: 'direct' } }));
    await Promise.all([tone, length]);
    expect(sent.map((req) => req.body)).toEqual([{ tone: 'direct' }, { length: 'long' }]);
  });

  test('le même réglage changé trois fois vite : seul le dernier choix en attente part', async () => {
    const first = deferred();
    const { deps, sent, state } = world({ cached: served, answers: [first.promise, ok({ ...served, settings: { ...served.settings, tone: 'calm' } })] });
    const inFlight = changeAgentSettings({ patch: { tone: 'direct' }, deps });
    await settled();
    const gestures = [inFlight, ...(['funny', 'calm'] as const).map((tone) => changeAgentSettings({ patch: { tone }, deps }))];
    await settled();
    expect(state()?.settings.tone).toBe('calm');
    first.resolve(ok({ ...served, settings: { ...served.settings, tone: 'direct' } }));
    expect((await Promise.all(gestures)).map((outcome) => outcome.status)).toEqual(['superseded', 'superseded', 'saved']);
    expect(sent.map((req) => req.body)).toEqual([{ tone: 'direct' }, { tone: 'calm' }]);
    expect(state()?.settings.tone).toBe('calm');
  });

  test('une panne ne bloque pas le réglage suivant', async () => {
    const boom = Promise.reject(new Error('câble arraché')) as Promise<ApiResult<unknown>>;
    boom.catch(() => undefined);
    const { deps, state } = world({ cached: served, answers: [boom, ok({ ...served, settings: { ...served.settings, length: 'long' } })] });
    expect(await changeAgentSettings({ patch: { tone: 'direct' }, deps })).toEqual({ status: 'failed' });
    expect(await changeAgentSettings({ patch: { length: 'long' }, deps })).toMatchObject({ status: 'saved' });
    expect(state()?.settings).toMatchObject({ tone: 'friendly', length: 'long' });
  });
});

describe('oublier l’échange', () => {
  test('la conversation quitte l’écran et le cache ; l’accord et les réglages restent', async () => {
    const { deps, queryClient, sent, state } = world({ cached: served, answers: [ok({ ...served, conversationId: null, erased: true })] });
    queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, { pages: [{ conversations: [{ id: 'conv-agent' }, { id: 'conv-ada' }] }], pageParams: [null] });
    queryClient.setQueryData(['conversations', 'conv-agent', 'messages'], { pages: [{ messages: ['un secret'] }] });
    expect(await forgetAgentExchange(deps)).toMatchObject({ status: 'saved' });
    expect(lines(sent)).toEqual(['POST /api/v1/me/agent/forget']);
    expect(state()).toEqual({ ...served, conversationId: null });
    expect(JSON.stringify(queryClient.getQueryData(CONVERSATIONS_QUERY_KEY))).not.toContain('conv-agent');
    expect(JSON.stringify(queryClient.getQueryData(CONVERSATIONS_QUERY_KEY))).toContain('conv-ada');
    expect(queryClient.getQueryData(['conversations', 'conv-agent', 'messages'])).toBeUndefined();
  });

  test('un refus n’efface rien à l’écran', async () => {
    const { deps, state } = world({ cached: served, answers: [refused(409, 'AGENT_BUSY')] });
    expect(await forgetAgentExchange(deps)).toEqual({ status: 'busy' });
    expect(state()).toEqual(served);
  });
});
