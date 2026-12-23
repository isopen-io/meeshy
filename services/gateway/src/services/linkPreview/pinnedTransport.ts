import type { LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { Agent, request } from 'undici';

import type { ResolvedAddress } from './resolver';

export type TransportRequest = {
  readonly url: URL;
  readonly addresses: readonly ResolvedAddress[];
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
};

export type TransportResponse = {
  readonly status: number;
  readonly header: (name: string) => string | null;
  readonly body: Readable;
  readonly close: () => Promise<void>;
};

/** Un seul GET, sans suivre de redirection, connecté aux SEULES adresses remises. */
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

const CONNECT_TIMEOUT_MS = 3_000;
const MAX_HEADER_BYTES = 16 * 1024;

export const pinnedLookup = (addresses: readonly ResolvedAddress[]): LookupFunction => (_hostname, options, callback) => {
  if (options.all === true) return callback(null, addresses.map(({ address, family }) => ({ address, family })));
  const [first] = addresses;
  return first === undefined
    ? callback(Object.assign(new Error('no verified address'), { code: 'ENOTFOUND' }), '')
    : callback(null, first.address, first.family);
};

/**
 * La connexion ne résout rien : son `lookup` rend les adresses déjà vérifiées,
 * si bien qu'un DNS qui change de réponse entre les deux ne déplace pas la
 * cible. Un agent par requête, jamais partagé : aucune connexion gardée ouverte
 * vers un hôte ne sert une vérification ultérieure.
 */
export const pinnedTransport: Transport = async ({ url, addresses, headers, signal }) => {
  const agent = new Agent({
    allowH2: false,
    maxHeaderSize: MAX_HEADER_BYTES,
    connect: { lookup: pinnedLookup(addresses), timeout: CONNECT_TIMEOUT_MS, autoSelectFamily: true },
  });
  const close = () => agent.destroy().catch(() => undefined);
  try {
    const response = await request(url, { method: 'GET', headers, signal, dispatcher: agent });
    return {
      status: response.statusCode,
      header: (name) => {
        const value = response.headers[name];
        return (Array.isArray(value) ? value[0] : value) ?? null;
      },
      body: response.body,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
};
