import * as z from 'zod/mini';

import * as gifsEndpoints from '@meeshy/shared/api/endpoints/gifs';

import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';

/**
 * **LE RELAIS DE LA RECHERCHE DE GIF** (#22997), repli de `gif-source.ts` depuis #26642 — `gifs.trending` et
 * `gifs.search` (`services/gateway/src/routes/gifs.ts`), le relais KLIPY de la
 * passerelle (#22996). La clé du fournisseur ne vient jamais jusqu'ici ; la
 * forme servie est indépendante du fournisseur.
 *
 * En données de démonstration, la recherche n'est pas branchée : le port rend
 * `GIFS_UNAVAILABLE`, l'état que la feuille dessine quand le serveur n'a pas
 * de clé.
 */

export const GIFS_UNAVAILABLE = 'GIFS_UNAVAILABLE';
/** Le fournisseur n'a pas répondu ; la passerelle, elle, est là. */
export const GIFS_UPSTREAM = 'GIFS_UPSTREAM';

const mediaSchema = z.object({ url: z.string(), width: z.number(), height: z.number() });
const itemSchema = z.object({ id: z.string(), title: z.string(), preview: mediaSchema, full: mediaSchema });
const pageSchema = z.object({ items: z.array(z.unknown()), page: z.number(), hasNext: z.boolean() });

export type GifMedia = z.infer<typeof mediaSchema>;
export type GifItem = z.infer<typeof itemSchema>;
export type GifPage = {
  readonly items: readonly GifItem[];
  readonly page: number;
  readonly hasNext: boolean;
  /** Servie par KLIPY lui-même (`klipy.ts`) : ses GIF partent par référence. Absent : le relais, dont le GIF part en fichier. */
  readonly direct?: boolean;
};

export const gifsQueryKey = (query: string) => ['gifs', query.trim().toLowerCase()] as const;

export async function loadGifs(
  deps: ConversationsDeps & { readonly signal?: AbortSignal },
  params: { readonly query: string; readonly page: number; readonly locale?: string },
): Promise<ApiResult<GifPage>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 503, error: 'GIF search is not configured', code: GIFS_UNAVAILABLE };
  const query = params.query.trim();
  const search = new URLSearchParams({
    page: String(params.page),
    ...(query === '' ? {} : { q: query }),
    ...(params.locale === undefined ? {} : { locale: params.locale }),
  });
  const result = await deps.transport.request<unknown>({
    method: 'GET',
    path: `${query === '' ? gifsEndpoints.trending : gifsEndpoints.search}?${search.toString()}`,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  });
  if (!result.ok) return result;
  const page = pageSchema.safeParse(result.data);
  if (!page.success) return { ok: true, data: { items: [], page: params.page, hasNext: false } };
  const items = page.data.items.flatMap((raw) => {
    const item = itemSchema.safeParse(raw);
    return item.success && item.data.full.url.startsWith('https://') && item.data.preview.url.startsWith('https://') ? [item.data] : [];
  });
  return { ok: true, data: { items, page: page.data.page, hasNext: page.data.hasNext } };
}

/** Le GIF choisi, téléchargé pour partir comme une pièce jointe ; `null` s'il ne se télécharge pas. */
export async function gifFileOf(
  item: Pick<GifItem, 'id' | 'full'>,
  fetchImpl: (url: string) => Promise<Response> = (url) => fetch(url),
): Promise<File | null> {
  try {
    const response = await fetchImpl(item.full.url);
    if (!response.ok) return null;
    const blob = await response.blob();
    const type = blob.type === '' ? 'image/gif' : blob.type;
    if (!type.startsWith('image/')) return null;
    return new File([blob], `gif-${item.id.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'klipy'}.gif`, { type });
  } catch {
    return null;
  }
}
