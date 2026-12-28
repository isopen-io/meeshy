import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError, unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { GIFS_UNAVAILABLE, GIFS_UPSTREAM, gifFileOf, gifsQueryKey, loadGifs, type GifItem, type GifPage } from '@/lib/api/gifs';
import type { ApiResult } from '@/lib/api/http';
import { retryDelay, shouldRetry } from '@/lib/api/query-retry';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * **LES GIF, PUCE « GIF » DE LA FEUILLE DES STICKERS** (#22997, puis #23058) —
 * tendances à l'ouverture, recherche au fil de la frappe, grille sans espace.
 * Décision du porteur du 2026-12-09 (décision S5 de
 * `docs/product/panneau-d-ajout-vue-finale.md`) : le GIF n'a ni tuile ni feuille
 * à lui, il est une puce de la feuille des stickers, qui monte ce panneau.
 *
 * Les GIF viennent du relais KLIPY de la passerelle (#22996), et l'attribution
 * que KLIPY exige est en pied de panneau. Le GIF choisi est téléchargé puis
 * rendu à l'hôte comme un fichier, qui part comme une pièce jointe animée —
 * jusqu'à ce que #23223 le fasse partir par référence, sans réhébergement.
 *
 * Une passerelle sans clé répond `GIFS_UNAVAILABLE` : le panneau le dit,
 * jamais une erreur brute.
 */

type LoadGifs = (params: { readonly query: string; readonly page: number; readonly signal: AbortSignal }) => Promise<ApiResult<GifPage>>;

const defaultLoad: LoadGifs = ({ query, page, signal }) => loadGifs({ ...apiDeps, signal }, { query, page });

const SEARCH_DEBOUNCE_MS = 300;

/** Le relais répond lui-même : sans clé, rien ne changera ; fournisseur en panne, une relance puis l'écran le dit. */
const isUnavailable = (error: unknown): boolean => error instanceof ApiError && error.code === GIFS_UNAVAILABLE;
const isProviderDown = (error: unknown): boolean => error instanceof ApiError && error.code === GIFS_UPSTREAM;

export function GifPanel({
  onPick,
  load = defaultLoad,
  fileOf = gifFileOf,
  debounceMs = SEARCH_DEBOUNCE_MS,
}: {
  readonly onPick: (file: File) => void;
  /** TÉMOIN : la lecture d'une page de GIF. */
  readonly load?: LoadGifs;
  /** TÉMOIN : le téléchargement du GIF choisi. */
  readonly fileOf?: (item: GifItem) => Promise<File | null>;
  readonly debounceMs?: number;
}) {
  const language = currentInterfaceLanguage();
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), debounceMs);
    return () => clearTimeout(timer);
  }, [typed, debounceMs]);

  const gifs = useInfiniteQuery({
    queryKey: gifsQueryKey(query),
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => unwrap(await load({ query, page: pageParam, signal })),
    getNextPageParam: (last) => (last.hasNext ? last.page + 1 : undefined),
    staleTime: 5 * 60 * 1000,
    retry: (count, error) => (isProviderDown(error) ? count < 1 : !isUnavailable(error) && shouldRetry(count, error)),
    retryDelay: (count, error) => (isProviderDown(error) ? 1000 : retryDelay(count, error)),
  });
  const items = gifs.data?.pages.flatMap((page) => page.items) ?? [];
  const unavailable = isUnavailable(gifs.error);

  const pick = async (item: GifItem) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const file = await fileOf(item);
    setBusy(false);
    if (file === null) {
      setNotice(translate(language, 'composer.gif.downloadFailed'));
      return;
    }
    onPick(file);
  };

  const muted = { color: 'var(--color-ios-ink-2)' } as const;

  return (
    <div data-gif-panel>
      <div className="px-4 pb-3">
        <input
          type="search"
          data-gif-search
          value={typed}
          onInput={(event) => setTyped(event.currentTarget.value)}
          onChange={() => undefined}
          placeholder={translate(language, 'composer.gif.search')}
          aria-label={translate(language, 'composer.gif.search')}
          enterKeyHint="search"
          className="min-h-11 w-full rounded-full px-4 text-body"
          style={{ backgroundColor: 'var(--color-ios-fill)', color: 'var(--color-ios-ink)' }}
        />
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {notice ?? ''}
      </p>
      {notice !== null ? (
        <p data-gif-notice className="px-4 pb-2 text-caption" style={muted}>
          {notice}
        </p>
      ) : null}
      {unavailable ? (
        <p data-gif-unavailable className="px-6 py-8 text-center text-body" style={muted}>
          {translate(language, 'composer.gif.unavailable')}
        </p>
      ) : gifs.isError ? (
        <div data-gif-failed className="flex flex-col items-center gap-3 px-6 py-8 text-center text-body" style={muted}>
          <p>{translate(language, 'composer.gif.failed')}</p>
          <MeeshyButton title={translate(language, 'composer.gif.retry')} kind="text" size={44} tint="var(--accent, var(--color-ios-brand))" onPress={() => void gifs.refetch()} data={{ 'data-gif-retry': '' }} />
        </div>
      ) : gifs.isPending ? (
        <ul data-gif-loading aria-busy="true" aria-label={translate(language, 'composer.gif.loading')} className="grid grid-cols-3">
          {Array.from({ length: 9 }, (_, index) => (
            <li key={index} className="aspect-square" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink) 6%, transparent)' }} />
          ))}
        </ul>
      ) : items.length === 0 ? (
        <p data-gif-empty className="px-6 py-8 text-center text-body" style={muted}>
          {translate(language, 'composer.gif.empty', { query: `⁨${query}⁩` })}
        </p>
      ) : (
        <>
          <ul data-gif-grid className="grid grid-cols-3">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-gif-item={item.id}
                  disabled={busy}
                  onClick={() => void pick(item)}
                  aria-label={item.title === '' ? translate(language, 'composer.gif.untitled') : item.title}
                  className="block aspect-square w-full overflow-hidden focus-visible:outline-2 active:opacity-80 disabled:opacity-60"
                >
                  <img src={item.preview.url} alt="" width={item.preview.width} height={item.preview.height} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                </button>
              </li>
            ))}
          </ul>
          {gifs.hasNextPage ? (
            <div className="my-3 flex justify-center">
              <MeeshyButton
                title={translate(language, 'composer.gif.more')}
                kind="text"
                size={44}
                tint="var(--accent, var(--color-ios-brand))"
                isPending={gifs.isFetchingNextPage}
                onPress={() => void gifs.fetchNextPage()}
                data={{ 'data-gif-more': '' }}
              />
            </div>
          ) : null}
        </>
      )}
      <p data-gif-attribution className="px-4 pb-4 pt-2 text-center text-caption" style={{ color: 'var(--color-ios-ink-3)' }}>
        {translate(language, 'composer.gif.attribution')}
      </p>
    </div>
  );
}
