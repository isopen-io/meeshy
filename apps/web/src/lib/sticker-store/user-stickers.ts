import * as stickersEndpoints from '@meeshy/shared/api/endpoints/stickers';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';

/**
 * L'ADRESSE D'UN STICKER DE BIBLIOTHÈQUE (#23218) — `GET /stickers/:id`
 * (`services/gateway/src/routes/stickers.ts`) remet au lecteur AUTORISÉ une
 * adresse SIGNÉE, courte, liée à lui ; tout autre reçoit le 404 d'un inconnu,
 * et la vue sert alors son repli.
 *
 * L'adresse est gardée jusqu'à un peu avant son échéance, jamais au-delà, et
 * oubliée dès que le lecteur change : elle est liée à lui.
 */
export type UserStickerGrant = { readonly url: string; readonly width: number; readonly height: number };

export type UserStickerRequest = (request: HttpRequest) => Promise<ApiResult<unknown>>;

export type UserStickerGrants = {
  readonly peek: (id: string) => UserStickerGrant | undefined;
  readonly load: (id: string) => Promise<UserStickerGrant | null>;
  readonly clear: () => void;
};

/** Une adresse qui expire dans moins que ceci n'est plus servie : l'image n'aurait pas le temps d'arriver. */
const EXPIRY_MARGIN_MS = 30_000;

type Kept = { readonly grant: UserStickerGrant; readonly expiresAt: number };

const grantOf = (data: unknown): Kept | null => {
  if (data === null || typeof data !== 'object') return null;
  const { url, expiresAt, width, height } = data as Record<string, unknown>;
  if (typeof url !== 'string' || url === '' || typeof expiresAt !== 'string') return null;
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) return null;
  const edge = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 512);
  return { grant: { url, width: edge(width), height: edge(height) }, expiresAt: expires };
};

export function createUserStickerGrants(options: { readonly request: UserStickerRequest; readonly now?: () => number; readonly capacity?: number }): UserStickerGrants {
  const now = options.now ?? Date.now;
  const capacity = Math.max(1, options.capacity ?? 128);
  const kept = new Map<string, Kept>();
  const pending = new Map<string, Promise<UserStickerGrant | null>>();
  let generation = 0;

  const peek = (id: string): UserStickerGrant | undefined => {
    const entry = kept.get(id);
    if (entry === undefined) return undefined;
    if (entry.expiresAt - now() <= EXPIRY_MARGIN_MS) {
      kept.delete(id);
      return undefined;
    }
    return entry.grant;
  };

  const load = (id: string): Promise<UserStickerGrant | null> => {
    const known = peek(id);
    if (known !== undefined) return Promise.resolve(known);
    const inFlight = pending.get(id);
    if (inFlight !== undefined) return inFlight;
    const asked = generation;
    const started = options
      .request({ method: 'GET', path: stickersEndpoints.byId(id) })
      .then((result) => (result.ok ? grantOf(result.data) : null))
      .catch(() => null)
      .then((entry) => {
        if (pending.get(id) === started) pending.delete(id);
        if (entry === null || asked !== generation) return null;
        kept.delete(id);
        kept.set(id, entry);
        [...kept.keys()].slice(0, Math.max(0, kept.size - capacity)).forEach((old) => kept.delete(old));
        return entry.grant;
      });
    pending.set(id, started);
    return started;
  };

  const clear = (): void => {
    generation += 1;
    kept.clear();
    pending.clear();
  };

  return { peek, load, clear };
}

const readerOf = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? session.user.id : null;
};

/** L'instance de l'application, vidée à chaque changement de lecteur. */
export const sharedUserStickerGrants: UserStickerGrants = createUserStickerGrants({
  request: (request) => apiDeps.transport.request<unknown>(request),
});

let reader = readerOf();
sessionStore.subscribe(() => {
  const next = readerOf();
  if (next === reader) return;
  reader = next;
  sharedUserStickerGrants.clear();
});
