import type { QueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { AGENT_REPLY_LENGTHS, AGENT_TONES } from '@meeshy/shared/types/agent-assistant-options';

import { unwrap } from './client';
import { CONVERSATIONS_QUERY_KEY } from './conversations';
import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from './http';
import { boundToIdentity, type BoundTransport } from './identity-bound';
import { applyConversationGone } from './realtime-conversation-gone';
import { takeWriteTurn } from './write-turns';

/**
 * **L'AGENT MEESHY DANS LES RÉGLAGES** (#24284) — `GET · PUT /me/agent`, `PATCH /me/agent/settings`,
 * `POST /me/agent/forget`, miroir d'`AgentSettingsViewModel` (iOS).
 *
 * - **Chaque réponse n'écrit que ce que son geste gouverne** : un réglage enregistré pendant qu'on coupe
 *   l'agent ne rallume pas l'interrupteur.
 * - **Les gestes de même nature partent l'un après l'autre** (`takeWriteTurn`), par compte : la passerelle
 *   finit sur le dernier choix, et le compte suivant n'hérite jamais d'un geste en vol.
 * - **Un échec fait relire l'état.** Une réponse perdue ne dit pas si le geste a abouti ; l'écran ne le
 *   devine pas.
 */
export const AGENT_QUERY_KEY = ['me', 'agent'] as const;

/** Effacer un échange supprime ses messages et ses fichiers : plus long qu'une lecture. */
const FORGET_TIMEOUT_MS = 45_000;

const Settings = z.object({
  tone: z.catch(z.enum(AGENT_TONES), 'friendly'),
  length: z.catch(z.enum(AGENT_REPLY_LENGTHS), 'short'),
  language: z.catch(z.nullable(z.string()), null),
  interests: z.catch(z.array(z.string()), []),
  avoid: z.catch(z.array(z.string()), []),
});

const Served = z.object({
  available: z.boolean(),
  provider: z.nullable(z.string()),
  granted: z.boolean(),
  policyVersion: z.string(),
  conversationId: z.nullable(z.string()),
  quota: z.object({ limit: z.number(), remaining: z.number() }),
  settings: Settings,
});

export type AgentState = z.infer<typeof Served>;
export type AgentSettings = AgentState['settings'];
export type AgentSettingsPatch = Partial<AgentSettings>;

export type AgentDeps = { readonly transport: HttpTransport };
export type AgentActionDeps = AgentDeps & { readonly queryClient: QueryClient; readonly isOnline: () => boolean };

export type AgentRefusal =
  | 'offline'
  | 'policyChanged'
  | 'busy'
  | 'tooMany'
  | 'unavailable'
  | 'failed'
  /** Un geste plus récent, ou un autre compte, a pris la suite : rien à dire. */
  | 'superseded';

export type AgentOutcome = { readonly status: 'saved'; readonly state: AgentState } | { readonly status: AgentRefusal };

export function decodeAgentState(raw: unknown): AgentState | null {
  const parsed = Served.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Un transport qui lève est un échec comme un autre : il ne laisse jamais un geste pendu. */
async function requestState(transport: HttpTransport, req: HttpRequest): Promise<ApiResult<AgentState>> {
  try {
    const result = await transport.request<unknown>(req);
    if (!result.ok) return result;
    const state = decodeAgentState(result.data);
    return state === null ? { ok: false, status: 0, error: 'État de l’agent illisible' } : { ok: true, data: state };
  } catch {
    return { ok: false, status: 0, error: 'Agent injoignable' };
  }
}

const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });

export function agentQueryOptions(deps: AgentDeps) {
  return {
    queryKey: AGENT_QUERY_KEY,
    /** Chaque question posée change le compte du jour : l'état connu s'affiche, puis se relit à chaque ouverture. */
    staleTime: 0,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) =>
      unwrap(await requestState(deps.transport, { method: 'GET', path: meEndpoints.agent, ...withSignal(signal) })),
  };
}

const isBusy = (failure: ApiFailure): boolean => failure.status === 409 && failure.code !== 'CONSENT_POLICY_VERSION_MISMATCH';

function refusalOf(failure: ApiFailure): AgentRefusal {
  if (isBusy(failure)) return 'busy';
  if (failure.status === 409) return 'policyChanged';
  if (failure.status === 429) return 'tooMany';
  return failure.status === 503 ? 'unavailable' : 'failed';
}

const known = (client: QueryClient): AgentState | undefined => client.getQueryData<AgentState>(AGENT_QUERY_KEY);

const patchKnown = (client: QueryClient, patch: (state: AgentState) => AgentState): void => {
  client.setQueryData<AgentState>(AGENT_QUERY_KEY, (state) => (state === undefined ? undefined : patch(state)));
};

/** Une lecture partie avant ou pendant un geste raconterait l'état d'avant : elle est jetée. */
const dropReads = (client: QueryClient): Promise<void> => client.cancelQueries({ queryKey: AGENT_QUERY_KEY });

const reread = (client: QueryClient): void => {
  void client.invalidateQueries({ queryKey: AGENT_QUERY_KEY }).catch(() => undefined);
};

const turnKey = (transport: BoundTransport, gesture: string): string => `agent.${gesture}@${transport.identity?.() ?? ''}`;

async function putSwitch(transport: BoundTransport, granted: boolean, policyVersion: string): Promise<ApiResult<AgentState>> {
  const send = () => requestState(transport, { method: 'PUT', path: meEndpoints.agent, body: { granted, policyVersion } });
  const first = await send();
  if (granted || first.ok) return first;
  return isBusy(first) || first.status === 0 || first.status >= 500 ? send() : first;
}

/** Activer sur la version lue à l'écran, ou couper. Couper insiste une fois : retirer son accord doit aboutir. */
export async function switchAgent(params: { readonly granted: boolean; readonly policyVersion: string; readonly deps: AgentActionDeps }): Promise<AgentOutcome> {
  const { granted, policyVersion, deps } = params;
  const client = deps.queryClient;
  if (!deps.isOnline()) return { status: 'offline' };
  const transport = boundToIdentity(deps.transport);
  const turn = takeWriteTurn<Pick<AgentState, 'granted'>>(client, [turnKey(transport, 'switch')]);
  await dropReads(client);
  const shown = known(client)?.granted ?? false;
  if (transport.held()) patchKnown(client, (state) => ({ ...state, granted }));
  const before = { granted: shown, ...(turn.before === null ? {} : await turn.before) };
  if (turn.stillMine().length === 0 || !transport.held()) {
    turn.end(before);
    return { status: 'superseded' };
  }

  const result = await putSwitch(transport, granted, policyVersion);
  if (transport.held()) await dropReads(client);
  const mine = turn.stillMine().length > 0 && transport.held();
  turn.end(result.ok ? { granted: result.data.granted } : before);
  if (!mine) return { status: 'superseded' };
  if (!result.ok) {
    patchKnown(client, (state) => ({ ...state, ...before }));
    reread(client);
    return { status: refusalOf(result) };
  }
  const opened = result.data.conversationId !== null && result.data.conversationId !== known(client)?.conversationId;
  patchKnown(client, (state) => ({ ...result.data, settings: state.settings }));
  if (opened) void client.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY, exact: true }).catch(() => undefined);
  return { status: 'saved', state: result.data };
}

const pick = (settings: AgentSettings, keys: readonly string[]): AgentSettingsPatch =>
  Object.fromEntries(Object.entries(settings).filter(([key]) => keys.includes(key)));

/** Un réglage se voit au toucher ; refusé, lui seul revient. Hors ligne, rien ne part et rien ne change. */
export async function changeAgentSettings(params: { readonly patch: AgentSettingsPatch; readonly deps: AgentActionDeps }): Promise<AgentOutcome> {
  const { patch, deps } = params;
  const client = deps.queryClient;
  if (!deps.isOnline()) return { status: 'offline' };
  const transport = boundToIdentity(deps.transport);
  const line = turnKey(transport, 'settings');
  const settingOf = new Map(Object.keys(patch).map((key) => [`${line}.${key}`, key]));
  const turn = takeWriteTurn<AgentSettings>(client, [line, ...settingOf.keys()]);
  const mine = (): readonly string[] => (transport.held() ? turn.stillMine().flatMap((key) => settingOf.get(key) ?? []) : []);
  await dropReads(client);
  const shown = known(client)?.settings ?? {};
  if (transport.held()) patchKnown(client, (state) => ({ ...state, settings: { ...state.settings, ...patch } }));
  const before = { ...shown, ...(turn.before === null ? {} : await turn.before) };
  if (mine().length === 0) {
    turn.end(before);
    return { status: 'superseded' };
  }

  const result = await requestState(transport, { method: 'PATCH', path: meEndpoints.agentSettings, body: patch });
  if (transport.held()) await dropReads(client);
  const settled = result.ok ? result.data.settings : before;
  const written = mine();
  turn.end(settled);
  if (written.length === 0) return { status: 'superseded' };
  patchKnown(client, (state) => ({ ...state, settings: { ...state.settings, ...pick({ ...state.settings, ...settled }, written) } }));
  if (result.ok) return { status: 'saved', state: result.data };
  reread(client);
  return { status: refusalOf(result) };
}

/** La conversation avec l'agent est supprimée des deux côtés ; l'accord et les réglages restent. */
export async function forgetAgentExchange(deps: AgentActionDeps): Promise<AgentOutcome> {
  const client = deps.queryClient;
  if (!deps.isOnline()) return { status: 'offline' };
  const transport = boundToIdentity(deps.transport);
  const forgotten = known(client)?.conversationId ?? null;
  const result = await requestState(transport, { method: 'POST', path: meEndpoints.agentForget, timeoutMs: FORGET_TIMEOUT_MS });
  if (!transport.held()) return { status: 'superseded' };
  if (!result.ok) {
    reread(client);
    return { status: refusalOf(result) };
  }
  await dropReads(client);
  patchKnown(client, (state) => ({ ...state, conversationId: result.data.conversationId }));
  if (forgotten !== null) applyConversationGone(client, forgotten);
  return { status: 'saved', state: result.data };
}
