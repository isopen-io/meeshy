import { InfiniteQueryObserver } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { createHttpTransport } from '@/lib/api/http';
import { messagesQuery, messagesQueryKey } from '@/lib/api/messages';
import type { MessagesInfiniteData } from '@/lib/api/messages-pages';
import { createRealtimeConnection } from '@/lib/api/socket';
import { createTypingStore } from '@/lib/api/typing-store';
import type { Message } from '@/lib/api/types';
import type { ThreadLanguages } from '@/lib/api/thread-languages';
import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import type { IdentityRefPort } from '@/lib/people/identity-ref-read';
import { createOutboxStore } from '@/lib/send/outbox-store';
import { liveQueryClient } from '@/test-support/live-query-client';
import { deferred, settle } from '@/test-support/live-relecture';
import { threadOf } from '@/test-support/thread-cache';

type GatewayRequest = { readonly headers: Readonly<Record<string, string>> };
type GatewayReply = { readonly header: (name: string, value: string) => void; readonly code: (status: number) => { readonly send: () => void } };

/* Chargé par son adresse : la passerelle se compile sous ses options, pas sous celles du web. Le type dit ce que le
   validateur lit de la requête et de la réponse de Fastify, et rien d'autre. */
const { revalidateMessageWindow } = (await import(
  new URL('../../../../services/gateway/src/routes/conversations/messages-window-validator.ts', import.meta.url).href
)) as { readonly revalidateMessageWindow: (request: GatewayRequest, reply: GatewayReply, payload: { readonly data: readonly unknown[] }) => unknown };
const { withPeopleReduced } = (await import(new URL('../../../../services/gateway/src/routes/identity-ref-surfaces.ts', import.meta.url).href)) as {
  readonly withPeopleReduced: <T>(value: T, keepWhole: ReadonlySet<string>) => T;
};

/**
 * **UN FIL QUI SE REVALIDE, DE LA PASSERELLE À L'ÉCRAN** (#26651) — la fenêtre
 * validée par `revalidateMessageWindow`, le code de la passerelle lui-même ; le
 * cache HTTP du navigateur ; le transport, la connexion et le cache de
 * l'application. Le banc compte ce qui passe sur le réseau : l'annonce, le
 * statut, les octets du corps.
 */
export const VIEWER = 'u-viewer';

export type ServedRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly content: string;
  readonly createdAt: string;
  readonly deliveredCount: number;
  readonly readCount: number;
  readonly recipientCount: number;
  readonly readByAllAt?: string;
  readonly [field: string]: unknown;
};

/** Les trois passerelles que ce client rencontre : celle d'à présent, celle d'avant `live-receipts`, et un relais qui retire l'ETag. */
export type GatewayKind = 'current' | 'strict-only' | 'no-etag';

/** Ce que le cache HTTP fait d'une page demandée sous le validateur de la page : rien (Fetch), ou la ranger (Chrome). */
export type BrowserKind = 'fetch' | 'chrome';

export type WireRead = { readonly conversationId: string; readonly announces: boolean; readonly status: number; readonly bytes: number };

export const at = (n: number): string => new Date(Date.UTC(2026, 11, 28, 8, 0, n)).toISOString();

export const servedRow = (conversationId: string, n: number, partial: Partial<ServedRow> = {}): ServedRow => ({
  id: `${conversationId}-m${n}`,
  conversationId,
  senderId: VIEWER,
  content: `message ${n}`,
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  isEncrypted: false,
  reactionCount: 0,
  attachments: [],
  translations: [],
  createdAt: at(n),
  timestamp: at(n),
  deliveredCount: 0,
  readCount: 0,
  recipientCount: 2,
  ...partial,
});

const PAGE = 50;
const conversationOf = (url: URL): string => url.pathname.split('/').at(-2) ?? '';

/** La réponse de la passerelle, validateur compris : cinquante messages au plus, du plus récent au plus ancien. */
function answered(kind: GatewayKind, rows: readonly ServedRow[], asked: Headers, before: string | null) {
  const older = before === null ? rows : rows.slice(0, rows.findIndex(({ id }) => id === before));
  const announced = (asked.get('X-Meeshy-Capabilities') ?? '').split(',');
  const window = older.slice(-PAGE).reverse();
  /* `messages-list.ts` réduit les auteurs AVANT de valider la fenêtre (#23294). */
  const data = announced.includes('identity-ref-messages') ? withPeopleReduced(window, new Set()) : window;
  const hasMore = older.length > PAGE;
  const payload = { success: true, data, cursorPagination: { limit: PAGE, hasMore, nextCursor: hasMore ? (data.at(-1)?.id ?? null) : null } };
  const request = { headers: Object.fromEntries([...asked].filter(([name]) => kind === 'current' || name !== 'x-meeshy-capabilities')) };
  const headers = new Headers();
  const state = { status: 200 };
  const reply = {
    header: (name: string, value: string) => void headers.set(name, value),
    code: (status: number) => {
      state.status = status;
      return { send: () => undefined };
    },
  };
  revalidateMessageWindow(request, reply, payload);
  if (kind === 'no-etag') return { status: 200, headers: new Headers(), body: JSON.stringify(payload) };
  return { status: state.status, headers, body: state.status === 304 ? '' : JSON.stringify(payload) };
}

/**
 * LE CACHE HTTP DU NAVIGATEUR : sans validateur posé par la page, il revalide sa
 * copie et rejoue son corps sur un 304 ; avec un `If-None-Match` de la page, il
 * rend le 304 tel quel. Fetch veut alors qu'il n'écrive rien non plus ; Chrome
 * range quand même la page servie, sous l'ETag faible de la capacité (mesuré
 * sur Chrome le 2026-12-28, service worker posé ou non).
 */
function browserOver(server: { kind: GatewayKind; rows: Readonly<Record<string, readonly ServedRow[]>> }, browser: BrowserKind) {
  const kept = new Map<string, { readonly etag: string; readonly body: string }>();
  const reads: WireRead[] = [];
  const line: { gate: Promise<void> | null } = { gate: null };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const address = new URL(url, 'https://gate.test');
    const asked = new Headers(init?.headers);
    const byThePage = asked.has('If-None-Match');
    const copy = byThePage ? undefined : kept.get(url);
    if (copy !== undefined) asked.set('If-None-Match', copy.etag);
    const conversationId = conversationOf(address);
    const { status, headers, body } = answered(server.kind, server.rows[conversationId] ?? [], asked, address.searchParams.get('before'));
    reads.push({ conversationId, announces: (asked.get('X-Meeshy-Capabilities') ?? '').split(',').includes('live-receipts'), status, bytes: body.length });
    if (line.gate !== null) await line.gate;
    const etag = headers.get('ETag');
    if ((!byThePage || browser === 'chrome') && status === 200 && etag !== null) kept.set(url, { etag, body });
    if (status === 304 && copy !== undefined) return new Response(copy.body, { status: 200, headers: { ETag: copy.etag } });
    return new Response(status === 304 ? null : body, { status, headers });
  }) as typeof fetch;
  return { fetchImpl, reads, line };
}

function fakeSocket() {
  const handlers = new Map<string, Set<SocketHandler>>();
  const state = { connected: false };
  const socket: SocketClient = {
    get connected() {
      return state.connected;
    },
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler)),
    off: (event, handler) => void handlers.get(event)?.delete(handler as SocketHandler),
    emit: () => undefined,
  };
  return { socket, state, fire: (event: string, payload?: unknown): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)) };
}

type ReceiptOptions = { readonly heard?: boolean; readonly by?: string; readonly type?: 'read' | 'received'; readonly isGuest?: boolean; readonly isNamed?: boolean };

export function revalidatedThread(params: {
  readonly rows: Readonly<Record<string, readonly ServedRow[]>>;
  readonly kind?: GatewayKind;
  readonly browser?: BrowserKind;
  /** Les personnes que cet appareil connaît déjà ; absent, le fil se lit sans la capacité `identity-ref-messages`. */
  readonly identityRefs?: IdentityRefPort;
}) {
  const server = { kind: params.kind ?? 'current', rows: params.rows };
  const browser = browserOver(server, params.browser ?? 'fetch');
  const who: { identity: string; languages: ThreadLanguages } = { identity: 'u:ada', languages: ['fr'] };
  const transport = createHttpTransport({ base: '', fetchImpl: browser.fetchImpl, identity: () => who.identity });
  const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const net = fakeSocket();
  const connection = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: '',
      socketFactory: () => net.socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => VIEWER,
      onClearSession: () => undefined,
      scheduleTimeout: () => 0,
      clearTimeoutFn: () => undefined,
      windowTarget: { addEventListener: () => undefined, removeEventListener: () => undefined },
    },
  );
  const observerOf = (conversationId: string) =>
    new InfiniteQueryObserver(queryClient, messagesQuery({ source: 'gateway', transport, threadLanguages: () => who.languages, ...(params.identityRefs === undefined ? {} : { identityRefs: params.identityRefs }) }, conversationId));
  const observe = (conversationId: string): (() => void) => observerOf(conversationId).subscribe(() => undefined);
  return {
    server,
    who,
    queryClient,
    returns: connection.returns,
    destroy: connection.destroy,
    settled: () => settle(queryClient),
    observe,
    /** Ouvrir le fil, attendre sa relecture, le refermer : ce qui est parti sur le réseau pour cela. */
    visit: async (conversationId = 'c-a'): Promise<readonly WireRead[]> => {
      const before = browser.reads.length;
      const close = observe(conversationId);
      await settle(queryClient);
      close();
      return browser.reads.slice(before);
    },
    /** Le même fil ouvert, remonté jusqu'au bout de son historique. */
    climb: async (conversationId = 'c-a'): Promise<void> => {
      const observer = observerOf(conversationId);
      const close = observer.subscribe(() => undefined);
      await settle(queryClient);
      while (observer.getCurrentResult().hasNextPage) await observer.fetchNextPage();
      close();
    },
    wire: browser.reads,
    /** Les réponses attendent, jusqu'à ce qu'on les rende. */
    hold: (): (() => void) => {
      const gate = deferred<void>();
      browser.line.gate = gate.promise;
      return () => {
        browser.line.gate = null;
        gate.resolve();
      };
    },
    authenticate: (): void => {
      net.state.connected = true;
      net.fire(SERVER_EVENTS.AUTHENTICATED);
    },
    drop: (): void => {
      net.state.connected = false;
      net.fire('disconnect');
    },
    fire: net.fire,
    /**
     * Le serveur compte un accusé de `by`, et la socket l'annonce — ou non. `isGuest` : `by` n'a pas de compte, sa
     * participation seule le nomme ; `isNamed: false` : la passerelle d'avant ne disait pas quel message elle décrit.
     */
    receipt: (
      messageId: string,
      counters: { readonly deliveredCount: number; readonly readCount: number },
      { heard = true, by = 'u-bob', type = 'read', isGuest = false, isNamed = true }: ReceiptOptions = {},
    ): void => {
      const [conversationId = ''] = messageId.split('-m');
      server.rows = { ...server.rows, [conversationId]: (server.rows[conversationId] ?? []).map((row) => (row.id === messageId ? { ...row, ...counters } : row)) };
      const row = server.rows[conversationId]?.find(({ id }) => id === messageId);
      if (!heard || row === undefined) return;
      net.fire(SERVER_EVENTS.READ_STATUS_UPDATED, {
        conversationId,
        participantId: isGuest ? by : `p-${by}`,
        userId: isGuest ? null : by,
        type,
        updatedAt: at(59),
        summary: { totalMembers: row.recipientCount, ...(isNamed ? { messageId } : {}), ...counters },
      });
    },
    /** Le fil dans l'ordre de lecture, la page la plus ancienne d'abord, sans dédoublonner. */
    rows: (conversationId: string): readonly Message[] =>
      [...(queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId))?.pages ?? [])].reverse().flatMap((page) => [...page.messages]),
    row: (messageId: string): Message | undefined => threadOf(queryClient, messageId.split('-m')[0] ?? '')?.messages.find(({ id }) => id === messageId),
    forget: (conversationId: string): void => queryClient.removeQueries({ queryKey: messagesQueryKey(conversationId) }),
  };
}
