import { afterAll, afterEach, beforeAll } from 'bun:test';

/**
 * AUCUN TÉMOIN N'APPELLE LA PASSERELLE DE PRODUCTION (#26690).
 *
 * Hors construction, `apiConfig.base` vaut `https://gate.meeshy.me` : un écran monté sans doubler son transport partait
 * donc sur la vraie passerelle pendant `bun test`. En CI elle répond 401, et cette réponse ferme la session d'un AUTRE
 * témoin — cinq témoins innocents sont tombés ainsi le 2026-12-27, verts en local où le réseau est refusé.
 *
 * L'appel est refusé comme une coupure de réseau, puis le témoin qui l'a laissé partir tombe : c'est l'échec de son
 * `afterEach` que `bun test` nomme. Happy DOM remplace `fetch` à son enregistrement : `ensureHappyDomRegistered` repose
 * donc la garde sur le sien.
 */
type Fetch = typeof globalThis.fetch;

export class RealGatewayCallError extends Error {
  override readonly name = 'RealGatewayCallError';
}

const GUARDED = Symbol('real-gateway-guard');
const refused: string[] = [];
let leftOffline: readonly string[] = [];

const addressOf = (input: unknown): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : typeof input === 'object' && input !== null && 'url' in input ? String(input.url) : String(input);

export function isRealGateway(address: string): boolean {
  try {
    const { hostname } = new URL(address);
    return hostname === 'meeshy.me' || hostname.endsWith('.meeshy.me');
  } catch {
    return false;
  }
}

const API = '/api/v1';

/** La mesure d'audience part en lot, à la minuterie, souvent après son témoin (#26644) : refusée comme le reste, elle n'accuse personne. */
const BACKGROUND_BATCH = `${API}/social/events`;

const isLeftOffline = (method: string, address: string): boolean => {
  const { pathname } = new URL(address);
  if (pathname === BACKGROUND_BATCH) return true;
  return method === 'GET' && leftOffline.some((path) => pathname === `${API}${path}` || pathname.startsWith(`${API}${path}/`));
};

/**
 * LES LECTURES QU'UN FICHIER LAISSE HORS LIGNE — l'écran monté les fait, ses témoins ne parlent pas de leur réponse. Elles
 * échouent comme une coupure de réseau, sans jamais sortir. Le fichier les NOMME : toute autre adresse, et toute écriture,
 * fait tomber le témoin.
 */
export function leaveReadsOffline(...paths: readonly string[]): void {
  beforeAll(() => {
    leftOffline = paths;
  });
  afterAll(() => {
    leftOffline = [];
  });
}

/** Les refus relevés depuis la dernière lecture, oubliés une fois lus. */
export const takeRefusedCalls = (): readonly string[] => refused.splice(0);

export function refuseRealGateway(): void {
  const real = globalThis.fetch as (Fetch & { readonly [GUARDED]?: true }) | undefined;
  if (typeof real !== 'function' || real[GUARDED] === true) return;
  const guarded = (input: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]): ReturnType<Fetch> => {
    const address = addressOf(input);
    if (!isRealGateway(address)) return real.call(globalThis, input, init);
    const method = init?.method ?? 'GET';
    if (!isLeftOffline(method, address)) refused.push(`${method} ${address}`);
    return Promise.reject(new TypeError(`appel à la vraie passerelle refusé pendant les témoins : ${address}`));
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, enumerable: descriptor?.enumerable ?? true, value: Object.assign(guarded, real, { [GUARDED]: true }) });
}

refuseRealGateway();

afterEach(() => {
  const calls = takeRefusedCalls();
  if (calls.length === 0) return;
  throw new RealGatewayCallError(
    `ce témoin (ou un écran qu'il a laissé monté) a appelé la vraie passerelle ${calls.length} fois : ${[...new Set(calls)].join(' ; ')}. Il double son transport ou son \`fetch\`, ou nomme cette lecture par \`leaveReadsOffline\` (#26690).`,
  );
});
