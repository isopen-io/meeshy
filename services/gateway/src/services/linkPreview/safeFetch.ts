import { isIP } from 'node:net';

import { readBounded } from './boundedBody';
import { pinnedTransport, type Transport, type TransportResponse } from './pinnedTransport';
import { hostOf, isAllowedTarget, isPublicAddress, webUrlOf } from './publicTarget';
import { resolvePublicDns, type HostResolver, type ResolvedAddress } from './resolver';

export type SafeFetchRequest = {
  readonly url: URL;
  readonly accept: string;
  readonly isAcceptedType: (contentType: string) => boolean;
  readonly maxBytes: number;
  readonly overflow: 'truncate' | 'refuse';
  readonly stopAfter?: string;
  readonly signal: AbortSignal;
};

export type SafeFetchResult = { readonly url: URL; readonly contentType: string; readonly body: Buffer };

/** `null` pour TOUT échec, sans dire lequel : la raison ferait de l'appelant un sondeur de réseau. */
export type SafeFetch = (request: SafeFetchRequest) => Promise<SafeFetchResult | null>;

export type SafeFetchDeps = { readonly resolve?: HostResolver; readonly transport?: Transport };

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreview/1.0)';

async function verifiedAddresses(url: URL, resolve: HostResolver, signal: AbortSignal): Promise<readonly ResolvedAddress[] | null> {
  if (!isAllowedTarget(url)) return null;
  const host = hostOf(url);
  const literal = isIP(host);
  const addresses = literal === 0 ? await resolve(host, signal) : [{ address: host, family: literal as 4 | 6 }];
  return addresses.length > 0 && addresses.every(({ address }) => isPublicAddress(address)) ? addresses : null;
}

function redirectTarget(from: URL, location: string | null): URL | null {
  const next = location === null || location === '' ? null : webUrlOf(location, from.href);
  if (next === null || (from.protocol === 'https:' && next.protocol !== 'https:')) return null;
  return next;
}

/** Rejette quand `signal` s'arrête : ce qu'une dépendance n'interrompt pas ne retient plus l'appelant. */
export const abandonedBy = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

const release = async (response: TransportResponse): Promise<void> => {
  response.body.on('error', () => undefined);
  response.body.destroy();
  await response.close();
};

/**
 * Un GET vers une adresse choisie par un INCONNU. À chaque saut : l'adresse est
 * jugée, TOUTES ses résolutions sont vérifiées publiques, et la connexion est
 * épinglée sur elles. Rien du lecteur ne part : les en-têtes sont écrits ici.
 */
export function createSafeFetch(deps: SafeFetchDeps = {}): SafeFetch {
  const resolve = deps.resolve ?? resolvePublicDns;
  const transport = deps.transport ?? pinnedTransport;

  const hop = async (request: SafeFetchRequest, url: URL, redirectsLeft: number): Promise<SafeFetchResult | null> => {
    const addresses = await verifiedAddresses(url, resolve, request.signal);
    if (addresses === null) return null;
    request.signal.throwIfAborted();
    const response = await transport({
      url,
      addresses,
      headers: { 'user-agent': USER_AGENT, accept: request.accept, 'accept-encoding': 'gzip, deflate, br' },
      signal: request.signal,
    });
    try {
      if (!REDIRECT_STATUSES.has(response.status)) return await readResponse(request, url, response);
    } finally {
      await release(response);
    }
    const next = redirectsLeft > 0 ? redirectTarget(url, response.header('location')) : null;
    return next === null ? null : hop(request, next, redirectsLeft - 1);
  };

  return async (request) => {
    try {
      const abandoned = abandonedBy(request.signal);
      abandoned.catch(() => undefined);
      return await Promise.race([hop(request, request.url, MAX_REDIRECTS), abandoned]);
    } catch {
      return null;
    }
  };
}

async function readResponse(request: SafeFetchRequest, url: URL, response: TransportResponse): Promise<SafeFetchResult | null> {
  const contentType = response.header('content-type') ?? '';
  if (response.status !== 200 || !request.isAcceptedType(contentType.split(';')[0].trim().toLowerCase())) return null;
  const declared = Number(response.header('content-length') ?? '0');
  if (request.overflow === 'refuse' && declared > request.maxBytes) return null;
  const body = await readBounded(response.body, response.header('content-encoding'), request);
  return body === null ? null : { url, contentType, body };
}
