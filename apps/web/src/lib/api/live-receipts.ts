import type { QueryClient } from '@tanstack/react-query';

import { LIVE_RECEIPT_FIELDS, LIVE_RECEIPTS_CAPABILITY } from '@meeshy/shared/types/live-receipts';

import { CAPABILITIES_HEADER } from './capabilities';
import type { ApiResult, ApiSuccess, HttpRequest, HttpTransport } from './http';
import type { MessagesInfiniteData } from './messages-pages';
import type { Message } from './types';

/**
 * **QUAND UN FIL PEUT SE RELIRE SOUS `live-receipts`** (#26651, contrat
 * `packages/shared/types/live-receipts.ts`). Sous cette capacité, la passerelle
 * valide la fenêtre de messages SANS ses compteurs d'accusé : un accusé seul
 * rend un 304, et un 304 ne dit rien d'eux — la socket les tient
 * (`read-status:updated`). Cela ne vaut que tant qu'elle les a tous entendus.
 *
 * Même règle que `LiveReceiptsContinuity` (Android, iOS) : un fil n'annonce la
 * capacité qu'une fois lu EN ENTIER pendant la connexion en cours. Une coupure,
 * une nouvelle connexion ou un retour d'arrière-plan oublie tout, et chaque fil
 * se relit une fois sans elle. Une lecture partie avant ne compte pas après.
 *
 * LE VALIDATEUR EST TENU ICI, PAS PAR LE NAVIGATEUR. Son cache HTTP rejouerait
 * sur un 304 le corps du dernier 200, compteurs périmés compris. Un
 * `If-None-Match` posé par la page le met hors jeu pour cette seule lecture : le
 * 304 arrive tel quel, et la page gardée est resservie avec les accusés du
 * cache. Les lectures sans la capacité passent par lui comme avant, et la copie
 * hors ligne du service worker reste écrite par chaque 200 (D-285). Chrome range
 * la page servie sous la capacité, et son ETag faible : présenté ensuite sans
 * elle, il ne vaut jamais un 304, donc aucun compteur périmé n'en revient.
 *
 * Tant que rien n'a bougé, le régime d'avant suffit : son ETag fort rend déjà un
 * 304. L'annonce part quand un accusé tenu diffère de la page gardée — la
 * relecture serait de toute façon entière — et reste ensuite.
 */
type HeldWindow = {
  readonly reader: string | null;
  readonly path: string;
  readonly etag: string;
  readonly announced: boolean;
  readonly read: ApiSuccess<readonly Message[]>;
};

type Continuity = { readonly held: boolean; readonly epoch: number; readonly windows: ReadonlyMap<string, HeldWindow> };

/** Une page par fil, et pas plus : au-delà, le fil lu il y a le plus longtemps se relit en entier. */
const HELD_THREADS = 12;

const NEVER_CONNECTED: Continuity = { held: false, epoch: 0, windows: new Map() };
const continuities = new WeakMap<QueryClient, Continuity>();

const continuityOf = (client: QueryClient): Continuity => continuities.get(client) ?? NEVER_CONNECTED;

const restart = (client: QueryClient, held: boolean): void =>
  void continuities.set(client, { held, epoch: continuityOf(client).epoch + 1, windows: new Map() });

/** La socket est authentifiée, ses salles rejointes : la première fois ou de nouveau. */
export const receiptsConnected = (client: QueryClient): void => restart(client, true);

export const receiptsInterrupted = (client: QueryClient): void => restart(client, false);

/** Un retour d'arrière-plan ou de réseau : la socket peut avoir survécu, chaque fil se relit une fois en entier. */
export const receiptsReturned = (client: QueryClient): void => restart(client, continuityOf(client).held);

/** Des compteurs de ce fil ont bougé sans être tous annoncés. L'époque avance : une lecture entière déjà partie a pu être servie avant. */
export function receiptsMissed(client: QueryClient, conversationId: string): void {
  const { held, epoch, windows } = continuityOf(client);
  continuities.set(client, { held, epoch: epoch + 1, windows: new Map([...windows].filter(([id]) => id !== conversationId)) });
}

function hold(client: QueryClient, params: { readonly conversationId: string; readonly epoch: number; readonly window: HeldWindow }): void {
  const { held, epoch, windows } = continuityOf(client);
  if (!held || epoch !== params.epoch) return;
  const others = [...windows].filter(([id]) => id !== params.conversationId).slice(1 - HELD_THREADS);
  continuities.set(client, { held, epoch, windows: new Map([...others, [params.conversationId, params.window]]) });
}

const RECEIPT_FIELDS: ReadonlySet<string> = new Set(LIVE_RECEIPT_FIELDS);
const isReceipt = ([field]: readonly [string, unknown]): boolean => RECEIPT_FIELDS.has(field);
const receiptsOf = (message: Message): string =>
  JSON.stringify(LIVE_RECEIPT_FIELDS.map((field) => message[field] ?? null));

/** Le message servi, sous les accusés que le cache tient : les champs que le validateur ignore, et eux seuls. */
const underReceiptsOf = (served: Message, cached: Message): Message =>
  /* Les mêmes clés que `served`, celles des accusés prises d'un autre `Message`. */
  Object.fromEntries([...Object.entries(served).filter((entry) => !isReceipt(entry)), ...Object.entries(cached).filter(isReceipt)]) as Message;

type Replay = { readonly read: ApiSuccess<readonly Message[]>; readonly moved: boolean };

/** La page gardée, sous les accusés du cache — `null` si un de ses messages n'y est plus : ses accusés sont perdus. */
function replayOf({ read }: HeldWindow, cached: MessagesInfiniteData | undefined): Replay | null {
  if (cached === undefined || !Array.isArray(cached.pages)) return null;
  const known = new Map(cached.pages.flatMap((page) => page.messages.map((message) => [message.id, message] as const)));
  const pairs = read.data.flatMap((served) => {
    const held = known.get(served.id);
    return held === undefined ? [] : [{ served, held }];
  });
  if (pairs.length !== read.data.length) return null;
  return {
    read: { ...read, data: pairs.map(({ served, held }) => underReceiptsOf(served, held)) },
    moved: pairs.some(({ served, held }) => receiptsOf(served) !== receiptsOf(held)),
  };
}

/** À côté de ce que l'appelant annonce déjà (`identity-ref-messages`) : la page gardée est alors réduite, et l'appelant la complète après un 304 comme après un 200. */
const withLiveReceipts = ({ headers }: HttpRequest): string => [headers?.[CAPABILITIES_HEADER], LIVE_RECEIPTS_CAPABILITY].filter((capability) => capability !== undefined).join(',');

/**
 * Lit la fenêtre récente d'un fil : sans la capacité tant qu'elle n'est pas
 * permise, avec elle ensuite. Une passerelle qui l'ignore valide le corps
 * entier : un accusé rend un 200, lu tel quel. Sans ETag, rien n'est gardé.
 */
export async function readRecentWindow(params: {
  readonly client: QueryClient;
  readonly conversationId: string;
  readonly transport: HttpTransport;
  readonly request: HttpRequest;
  readonly cached: () => MessagesInfiniteData | undefined;
}): Promise<ApiResult<readonly Message[]>> {
  const { client, conversationId, transport, request } = params;
  const { epoch, windows } = continuityOf(client);
  const reader = transport.identity?.() ?? null;
  const kept = windows.get(conversationId);
  const replay = kept !== undefined && kept.reader === reader && kept.path === request.path ? replayOf(kept, params.cached()) : null;
  const announced = kept !== undefined && replay !== null && (kept.announced || replay.moved);

  let etag = null as string | null;
  const read = await transport.request<readonly Message[]>({
    ...request,
    ...(announced ? { headers: { ...request.headers, [CAPABILITIES_HEADER]: withLiveReceipts(request), 'If-None-Match': kept.etag } } : {}),
    onHeaders: (headers) => {
      etag = headers.get('ETag');
    },
  });
  if (read.ok) {
    if (etag !== null) hold(client, { conversationId, epoch, window: { reader, path: request.path, etag, announced, read } });
    return read;
  }
  if (!announced || read.status !== 304) return read;
  /* La continuité a pu se rompre pendant la lecture : ce 304 ne dit alors rien de ce qui a été manqué. */
  const replayed = continuityOf(client).windows.get(conversationId) === kept ? replayOf(kept, params.cached()) : null;
  return replayed?.read ?? readRecentWindow(params);
}
