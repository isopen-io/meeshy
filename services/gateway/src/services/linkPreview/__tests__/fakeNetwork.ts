import { Readable } from 'node:stream';

import type { Transport, TransportRequest } from '../pinnedTransport';
import type { HostResolver } from '../resolver';

export const PUBLIC = '93.184.216.34';

export type FakeAnswer = {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Buffer | Readable;
};

export type FakeNetwork = {
  readonly transport: Transport;
  readonly resolve: HostResolver;
  readonly requests: TransportRequest[];
  readonly resolved: string[];
};

const hang = () => new Promise<never>(() => undefined);

export function fakeNetwork(options: {
  readonly answers: Readonly<Record<string, FakeAnswer | 'hang'>>;
  readonly dns?: Readonly<Record<string, readonly string[] | 'hang'>>;
}): FakeNetwork {
  const requests: TransportRequest[] = [];
  const resolved: string[] = [];
  return {
    requests,
    resolved,
    resolve: async (hostname) => {
      resolved.push(hostname);
      const addresses = options.dns?.[hostname] ?? [PUBLIC];
      if (addresses === 'hang') return hang();
      return addresses.map((address) => ({ address, family: address.includes(':') ? (6 as const) : (4 as const) }));
    },
    transport: async (request) => {
      requests.push(request);
      const answer = options.answers[request.url.href];
      if (answer === undefined) throw new Error('unexpected request');
      if (answer === 'hang') return hang();
      const { status = 200, headers = {}, body = '' } = answer;
      return {
        status,
        header: (name) => headers[name] ?? null,
        body: body instanceof Readable ? body : Readable.from([Buffer.from(body as string)]),
        close: async () => undefined,
      };
    },
  };
}

export const htmlAnswer = (body: string, headers: Readonly<Record<string, string>> = {}): FakeAnswer => ({
  headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  body,
});
