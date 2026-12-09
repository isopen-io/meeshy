import { z } from 'zod';

import { guardedTimeout } from '../../utils/guarded-timer';
import { logger } from '../../utils/logger';

/**
 * **LE RELAIS KLIPY** (#22996, décision porteur du 2026-12-07) — la recherche
 * de GIF passe par la passerelle : la clé KLIPY ne quitte jamais le serveur,
 * aucun identifiant de compte n'est envoyé au fournisseur, et les clients
 * reçoivent une forme INDÉPENDANTE du fournisseur (GIPHY pourra s'y brancher).
 *
 * La réponse amont est relue avec Zod : un élément sans URL https du CDN de KLIPY, une
 * publicité ou un élément malformé est écarté, jamais transmis tel quel.
 * Un cache mémoire borné sert la même requête pendant cinq minutes ; un
 * fournisseur qui ne répond pas en quatre secondes rend une erreur.
 */

export type GifMedia = { readonly url: string; readonly width: number; readonly height: number };

export type GifItem = {
  readonly id: string;
  readonly title: string;
  /** Petite version animée, pour la grille. */
  readonly preview: GifMedia;
  /** Version GIF envoyée dans la conversation. */
  readonly full: GifMedia;
};

export type GifPage = { readonly items: readonly GifItem[]; readonly page: number; readonly hasNext: boolean };

export type GifQuery = { readonly page: number; readonly locale?: string };

export interface GifProvider {
  trending(query: GifQuery): Promise<GifPage>;
  search(query: GifQuery & { readonly q: string }): Promise<GifPage>;
}

export class GifProviderError extends Error {
  constructor(readonly reason: 'status' | 'timeout' | 'shape' | 'network', message: string) {
    super(message);
    this.name = 'GifProviderError';
  }
}

export const KLIPY_BASE_URL = 'https://api.klipy.com/api/v1';
export const GIF_PAGE_SIZE = 24;
export const GIF_CONTENT_RATING = 'pg';

/** Les clients chargent ces URL directement : seul le CDN de KLIPY, en https, est servi. */
const isKlipyMediaUrl = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && (url.hostname === 'klipy.com' || url.hostname.endsWith('.klipy.com'));
  } catch {
    return false;
  }
};

const mediaSchema = z.object({
  url: z.string().refine(isKlipyMediaUrl),
  width: z.coerce.number().int().positive(),
  height: z.coerce.number().int().positive(),
});

const formatsSchema = z.record(z.string(), z.unknown());
const sizesSchema = z.record(z.string(), formatsSchema);

const itemSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  slug: z.string().min(1).max(200),
  title: z.string().max(300).optional().nullable(),
  type: z.string().optional(),
  file: sizesSchema.optional(),
  files: sizesSchema.optional(),
});

const pageSchema = z.object({
  data: z.object({
    data: z.array(z.unknown()),
    current_page: z.coerce.number().int().optional(),
    has_next: z.boolean().optional(),
  }),
});

const PREVIEW_ORDER: readonly (readonly [string, string])[] = [
  ['sm', 'webp'],
  ['sm', 'gif'],
  ['xs', 'webp'],
  ['xs', 'gif'],
  ['md', 'webp'],
  ['md', 'gif'],
];
const FULL_ORDER: readonly (readonly [string, string])[] = [
  ['md', 'gif'],
  ['hd', 'gif'],
  ['sm', 'gif'],
];

const firstMedia = (sizes: z.infer<typeof sizesSchema>, order: readonly (readonly [string, string])[]): GifMedia | null => {
  for (const [size, format] of order) {
    const parsed = mediaSchema.safeParse(sizes[size]?.[format]);
    if (parsed.success) return parsed.data;
  }
  return null;
};

/** Un élément amont, ramené à la forme servie ; `null` s'il ne se sert pas. */
export function gifItemFromKlipy(raw: unknown): GifItem | null {
  const parsed = itemSchema.safeParse(raw);
  if (!parsed.success || parsed.data.type === 'ad') return null;
  const sizes = parsed.data.file ?? parsed.data.files;
  if (sizes === undefined) return null;
  const preview = firstMedia(sizes, PREVIEW_ORDER);
  const full = firstMedia(sizes, FULL_ORDER);
  if (preview === null || full === null) return null;
  return { id: parsed.data.slug, title: (parsed.data.title ?? '').trim(), preview, full };
}

type Fetch = (url: string, init: { readonly signal: AbortSignal }) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

export type KlipyProviderOptions = {
  readonly apiKey: string;
  readonly fetch?: Fetch;
  readonly baseUrl?: string;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly cacheMax?: number;
};

export function klipyGifProvider({
  apiKey,
  fetch: fetchImpl = (url, init) => fetch(url, init),
  baseUrl = KLIPY_BASE_URL,
  now = () => Date.now(),
  timeoutMs = 4000,
  cacheTtlMs = 5 * 60 * 1000,
  cacheMax = 500,
}: KlipyProviderOptions): GifProvider {
  const cache = new Map<string, { readonly at: number; readonly page: GifPage }>();

  const remember = (key: string, page: GifPage): GifPage => {
    cache.delete(key);
    cache.set(key, { at: now(), page });
    while (cache.size > cacheMax) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return page;
  };

  const load = async (path: string, params: Readonly<Record<string, string>>): Promise<GifPage> => {
    const query = new URLSearchParams({ ...params, per_page: String(GIF_PAGE_SIZE), rating: GIF_CONTENT_RATING });
    const key = `${path}?${query.toString()}`;
    const known = cache.get(key);
    if (known !== undefined && now() - known.at < cacheTtlMs) return known.page;

    const controller = new AbortController();
    const timer = guardedTimeout({ name: 'gifs-provider-timeout', afterMs: timeoutMs, logger, run: () => controller.abort() });
    try {
      const response = await fetchImpl(`${[baseUrl, encodeURIComponent(apiKey), 'gifs', path].join('/')}?${query.toString()}`, { signal: controller.signal });
      if (!response.ok) throw new GifProviderError('status', `KLIPY ${response.status}`);
      const body = pageSchema.safeParse(await response.json());
      if (!body.success) throw new GifProviderError('shape', 'KLIPY response shape');
      const items = body.data.data.data.flatMap((raw) => {
        const item = gifItemFromKlipy(raw);
        return item === null ? [] : [item];
      });
      return remember(key, { items, page: body.data.data.current_page ?? Number(params['page'] ?? 1), hasNext: body.data.data.has_next ?? false });
    } catch (error) {
      if (error instanceof GifProviderError) throw error;
      if (controller.signal.aborted) throw new GifProviderError('timeout', 'KLIPY timeout');
      throw new GifProviderError('network', 'KLIPY unreachable');
    } finally {
      clearTimeout(timer);
    }
  };

  const common = (query: GifQuery): Record<string, string> => ({
    page: String(query.page),
    ...(query.locale === undefined ? {} : { locale: query.locale }),
  });

  return {
    trending: (query) => load('trending', common(query)),
    search: (query) => load('search', { q: query.q, ...common(query) }),
  };
}
