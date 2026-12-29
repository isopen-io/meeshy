import { providerMediaRef, readStickerRef, type ProviderMediaRef } from '@meeshy/shared/types/sticker-ref';

import type { GifItem, GifMedia, GifPage } from './gifs';
import type { ApiFailure, ApiResult } from './http';

/**
 * **LE CLIENT KLIPY DU WEB** (#26642, décision #22989) — la recherche et les médias partent du navigateur, comme les
 * conditions du fournisseur le demandent ; même comportement que `KlipyClient.swift` et `KlipyModels.swift`.
 *
 * Une lecture est un GET SIMPLE : aucun en-tête ajouté, donc aucune requête de contrôle (`OPTIONS`) avant elle. Ni jeton,
 * ni cookie, ni adresse de page ne partent chez le fournisseur.
 */
const KLIPY_BASE_URL = 'https://api.klipy.com/api/v1';
const PAGE_SIZE = 24;
const CONTENT_RATING = 'pg';
export const KLIPY_ITEMS_BATCH = 50;

/** L'invite que KLIPY impose au champ de recherche, telle quelle dans toutes les langues (`StickerGifShelf.searchPrompt`). */
export const KLIPY_SEARCH_PROMPT = 'Search KLIPY';

export type KlipyFetch = (url: string, init?: RequestInit) => Promise<Response>;

const PRIVATE: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer' };

/** Le fournisseur n'a pas pu être joint du tout : coupure, blocage, ou réponse sans autorisation d'origine (CORS). */
export const KLIPY_UNREACHABLE = 'KLIPY_UNREACHABLE';

const PREVIEW_ORDER = [['sm', 'webp'], ['sm', 'gif'], ['xs', 'webp'], ['xs', 'gif'], ['md', 'webp'], ['md', 'gif']] as const;
const FULL_ORDER = [['md', 'gif'], ['hd', 'gif'], ['sm', 'gif']] as const;

type Raw = Readonly<Record<string, unknown>>;
const rawOf = (value: unknown): Raw => (value !== null && typeof value === 'object' ? (value as Raw) : {});

const isKlipyUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return protocol === 'https:' && (hostname === 'klipy.com' || hostname.endsWith('.klipy.com'));
};

const firstRendition = (sizes: Raw, order: readonly (readonly [string, string])[]): GifMedia | undefined => {
  for (const [size, format] of order) {
    const { url, width, height } = rawOf(rawOf(sizes[size])[format]);
    if (isKlipyUrl(url) && typeof width === 'number' && typeof height === 'number' && width >= 1 && height >= 1) {
      return { url, width: Math.trunc(width), height: Math.trunc(height) };
    }
  }
  return undefined;
};

/** Ce que le panneau montre, il sait l'envoyer : un média sans référence possible n'y paraît pas. */
export const klipyReferenceOf = (item: Pick<GifItem, 'id' | 'title' | 'full'>): ProviderMediaRef | null =>
  providerMediaRef({ provider: 'klipy', media: 'gif', slug: item.id, title: item.title, width: item.full.width, height: item.full.height });

const itemOf = (value: unknown): readonly GifItem[] => {
  const raw = rawOf(value);
  if (raw.type === 'ad' || typeof raw.slug !== 'string') return [];
  const title = typeof raw.title === 'string' ? raw.title : '';
  if (title.length > 300) return [];
  const sizes = rawOf(raw.file ?? raw.files);
  const preview = firstRendition(sizes, PREVIEW_ORDER);
  const full = firstRendition(sizes, FULL_ORDER);
  if (preview === undefined || full === undefined) return [];
  const item: GifItem = { id: raw.slug, title: title.trim(), preview, full };
  return klipyReferenceOf(item) === null ? [] : [item];
};

const isServableSlug = (slug: string): boolean =>
  readStickerRef({ kind: 'provider', provider: 'klipy', media: 'gif', slug, title: '', width: 1, height: 1 }) !== null;

const unreadable: ApiFailure = { ok: false, status: 502, error: 'KLIPY : réponse illisible', code: 'KLIPY_SHAPE' };

export type KlipyClient = {
  readonly page: (params: { readonly query: string; readonly page: number; readonly locale: string; readonly signal?: AbortSignal }) => Promise<ApiResult<GifPage>>;
  /** Les médias de ces slugs, par lots ; `null` quand AUCUN lot n'a répondu : une absence ne se prouve que par une réponse. */
  readonly items: (slugs: readonly string[]) => Promise<readonly GifItem[] | null>;
  /** Le signalement d'envoi que KLIPY exige ; il ne retient ni ne fait échouer l'envoi. */
  readonly reportShare: (slug: string, query: string) => void;
};

export function createKlipyClient(options: { readonly key: string; readonly customerId: () => string; readonly fetchImpl?: KlipyFetch }): KlipyClient {
  const { key, customerId } = options;
  const send: KlipyFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const address = (path: string, search: Readonly<Record<string, string>>): string => `${KLIPY_BASE_URL}/${key}/gifs/${path}?${new URLSearchParams(search).toString()}`;

  const read = async (url: string, signal?: AbortSignal): Promise<ApiResult<Raw | readonly unknown[]>> => {
    let response: Response;
    try {
      response = await send(url, { ...PRIVATE, ...(signal === undefined ? {} : { signal }) });
    } catch {
      return signal?.aborted === true
        ? { ok: false, status: 0, error: 'annulé', code: 'ABORTED' }
        : { ok: false, status: 0, error: 'KLIPY est injoignable', code: KLIPY_UNREACHABLE };
    }
    if (!response.ok) return { ok: false, status: response.status, error: 'KLIPY a refusé la requête' };
    const body: unknown = await response.json().catch(() => null);
    const data = rawOf(body).data;
    return data !== null && typeof data === 'object' ? { ok: true, data: data as Raw | readonly unknown[] } : unreadable;
  };

  const listOf = (data: Raw | readonly unknown[]): readonly unknown[] | null => {
    if (Array.isArray(data)) return data as readonly unknown[];
    const nested = (data as Raw).data;
    return Array.isArray(nested) ? (nested as readonly unknown[]) : null;
  };

  return {
    page: async ({ query, page, locale, signal }) => {
      const wanted = query.trim();
      const result = await read(
        address(wanted === '' ? 'trending' : 'search', {
          page: String(Math.max(1, page)),
          per_page: String(PAGE_SIZE),
          customer_id: customerId(),
          rating: CONTENT_RATING,
          ...(wanted === '' ? {} : { q: wanted }),
          locale,
        }),
        signal,
      );
      if (!result.ok) return result;
      const list = listOf(result.data);
      if (list === null) return unreadable;
      const { current_page: served, has_next: hasNext } = rawOf(result.data);
      return { ok: true, data: { items: list.flatMap(itemOf), page: typeof served === 'number' ? served : page, hasNext: hasNext === true, direct: true } };
    },
    items: async (slugs) => {
      const wanted = [...new Set(slugs)].filter(isServableSlug);
      const lots = Array.from({ length: Math.ceil(wanted.length / KLIPY_ITEMS_BATCH) }, (_, lot) => wanted.slice(lot * KLIPY_ITEMS_BATCH, (lot + 1) * KLIPY_ITEMS_BATCH));
      const answers = await Promise.all(lots.map((lot) => read(address('items', { slugs: lot.join(','), customer_id: customerId(), rating: CONTENT_RATING }))));
      const lists = answers.flatMap((answer) => {
        const list = answer.ok ? listOf(answer.data) : null;
        return list === null ? [] : [list];
      });
      return lists.length === 0 && lots.length > 0 ? null : lists.flat().flatMap(itemOf);
    },
    reportShare: (slug, query) => {
      if (!isServableSlug(slug)) return;
      const wanted = query.trim();
      void send(`${KLIPY_BASE_URL}/${key}/gifs/share/${encodeURIComponent(slug)}`, {
        ...PRIVATE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: customerId(), ...(wanted === '' ? {} : { q: wanted }) }),
        keepalive: true,
      }).catch(() => undefined);
    },
  };
}

const CUSTOMER_KEY = 'meeshy.klipy.customerId';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Le `customer_id` que KLIPY demande : tiré au hasard une fois par installation, sans lien avec le compte. */
export function klipyCustomerId(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): string {
  try {
    const known = storage?.getItem(CUSTOMER_KEY) ?? '';
    if (UUID.test(known)) return known;
    const drawn = crypto.randomUUID();
    storage?.setItem(CUSTOMER_KEY, drawn);
    return drawn;
  } catch {
    return crypto.randomUUID();
  }
}
