import '@/styles/conversation-look.css';
import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoAlone } from '@/components/info-hint';
import { useInfiniteQuery } from '@tanstack/react-query';

import { GlyphSvg } from '@/components/glyph';
import { STARRED_GLYPHS } from '@/components/glyphs-starred';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { NoticePill } from '@/components/thread-chrome';
import { MessageExcerpt } from '@/components/message-excerpt';
import { StarredMoreMenu } from '@/components/starred-more-menu';
import { apiDeps } from '@/lib/api/deps';
import { translationDisplayIn } from '@/lib/api/preferences';
import type { StarredPage } from '@/lib/api/starred-messages-cache';
import { STARRED_LIST_PAGE_SIZE, starredListInfiniteOptions } from '@/lib/api/starred-messages-list';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { loadMoreRootMargin, paginationStateOf, showsAllLoadedHint } from '@/lib/lens/pagination';
import { useOnline } from '@/lib/net/online';
import { useFlip } from '@/lib/use-flip';
import { accentInkStyle } from '@/lib/view/author-ink';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { REORDER_FLIP_DURATION_MS, REORDER_FLIP_EASING } from '@/lib/view/list-reorder-flip';
import { starredRowModel, type StarredRowModel } from '@/lib/view/starred-row';
import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { starMessageAction } from '@/lib/view/use-message-star';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useDisplayPrism } from '@/lib/view/use-display-languages';
import { useConversationPreferences } from '@/lib/view/use-conversation-preferences';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { href, Link, navigate } from '@/routes/route-table';
import { PushedScreenHeader } from '@/routes/pushed-screen-header';

/**
 * **LES MESSAGES FAVORIS** (#7286, second lot) — `/me/starred-messages`,
 * miroir de `StarredMessagesView.swift`, lu sur le contrat de #7377.
 *
 * **LA PORTE EST LA SECTION « CONTENU ENREGISTRÉ » DU PROFIL** : le chevron
 * revient à l'origine, `/me` en repli. Le favori se POSE depuis « Plus… » dans le fil
 * (#7378) ; cet écran le RELIT.
 *
 * **UNE LIGNE** : l'auteur, la date du message, l'extrait (quatre lignes au
 * plus) dans la langue du LECTEUR (`starred-row.ts`, le Prisme à la lecture),
 * le nom de la conversation, et la barre à son accent. Un message protégé
 * est un PLACEHOLDER servi par le serveur : l'écran dit « Message protégé »
 * et n'invente rien.
 *
 * **LE TAP OUVRE LA CONVERSATION**, pas encore SUR le message : le fil web ne
 * sait pas s'ouvrir sur un message précis (la fenêtre `?around=` de la
 * passerelle n'y est pas câblée) — #7420. iOS, lui, pose le message à mettre
 * en évidence (`router.pendingHighlightMessageId`).
 *
 * **LE RETRAIT EST LE MÊME GESTE QUE DANS LE FIL** (`starMessageAction`) :
 * optimiste, la ligne part sur-le-champ et l'étoile du fil s'éteint, un refus
 * rend la ligne À SA PLACE. Elle s'efface sur place pendant que les suivantes
 * glissent (#18324). iOS retire par un menu contextuel (appui long) ;
 * le web montre l'étoile PLEINE en bouton — toucher une étoile pleine la
 * retire, sans geste caché, au clavier comme à la souris.
 */

const STARRED_ROW_HEIGHT_ESTIMATE = 128;

export function StarredMessagesHeader({ trailing }: { readonly trailing?: ReactNode } = {}) {
  return <PushedScreenHeader to="profile" title={translate(currentInterfaceLanguage(), 'starred.messages.title')} {...(trailing === undefined ? {} : { trailing })} />;
}

/**
 * **L'ÉTAT VIDE APPREND LE GESTE** — le texte d'iOS (`starred.messages.empty.*`),
 * puis la porte du geste : les conversations. Le bloc d'état du kit (#25761) ;
 * le geste reste appris derrière le (i), sous le bloc. Une liste vide n'est pas
 * une panne : le bloc l'annonce en `status`.
 */
export function StarredMessagesEmpty() {
  const language = currentInterfaceLanguage();
  return (
    <li data-starred-empty className="grid flex-1 content-center justify-items-center gap-3 px-6">
      <MeeshyStateBlock
        kind="empty"
        title={translate(language, 'starred.messages.empty.title')}
        glyph={<GlyphSvg glyph={STARRED_GLYPHS.star} size={28} />}
        primary={{ title: translate(language, 'starred.messages.empty.cta'), perform: () => navigate(href('list')) }}
      />
      <InfoAlone
        hint={{ label: translate(language, 'starred.messages.empty.question'), text: translate(language, 'starred.messages.empty.subtitle'), glyph: SETTINGS_GLYPHS.info }}
      />
    </li>
  );
}

/** À CACHE VIDE seulement — le hors-ligne dit autre chose que la panne, et la reprise reste offerte, occupée pendant l'essai. */
export function StarredMessagesError({ online, onRetry, isPending = false }: { readonly online: boolean; readonly onRetry: () => void; readonly isPending?: boolean | undefined }) {
  const language = currentInterfaceLanguage();
  return (
    <li data-starred-error className="grid flex-1 content-center px-6">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'starred.messages.error.title' : 'feed.offline.title')}
        message={translate(language, online ? 'starred.messages.error.body' : 'starred.messages.offline.body')}
        primary={{ title: translate(language, 'feed.retry'), perform: onRetry, isPending }}
      />
    </li>
  );
}

/** Le squelette d'une ligne — seulement à CACHE VIDE (cache d'abord). */
export function StarredSkeleton({ count }: { readonly count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <MeeshySkeleton key={i} shape={{ kind: 'card', aspect: 3.6, radius: 12 }} />
      ))}
    </>
  );
}

/**
 * **LA LIGNE** — un LIEN (ouvrir la conversation) et un BOUTON (retirer), frères,
 * jamais imbriqués : un bouton dans un lien n'est ni du HTML valide ni un
 * contrôle qu'un lecteur d'écran sait annoncer. Le lien NOMME le message
 * (`?message=`, #7420) : le fil s'ouvre sur lui et le met en évidence, comme
 * `StarredMessagesView.navigate(to:)` iOS — même plus ancien que ses pages.
 */
export function StarredMessageRow({
  model,
  order,
  onRemove,
}: {
  readonly model: StarredRowModel;
  /** L'ordre de la liste : il change, la ligne glisse vers sa nouvelle place. */
  readonly order: string;
  readonly onRemove: (model: StarredRowModel) => void;
}) {
  const row = useRef<HTMLLIElement | null>(null);
  const leaving = useExitMotion(row, 'lift');
  useFlip(row, { key: leaving ? null : order, duration: REORDER_FLIP_DURATION_MS, easing: REORDER_FLIP_EASING });
  const language = currentInterfaceLanguage();
  const hintId = useId();
  const author = model.author ?? translate(language, 'common.unknown_user');
  const ink = accentInkStyle(model.accent);
  return (
    <li
      ref={row}
      data-starred-row={model.messageId}
      className="flex items-stretch rounded-[12px]"
      style={{
        backgroundColor: 'var(--color-ios-card)',
        border: `0.5px solid color-mix(in srgb, ${model.accent} 20%, transparent)`,
      }}
    >
      <Link
        to="thread"
        params={{ conversation: model.conversationId }}
        search={{ [THREAD_ANCHOR_PARAM]: model.messageId }}
        data-starred-open
        aria-describedby={hintId}
        className="flex min-w-0 flex-1 gap-3 p-3 text-start focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <span aria-hidden="true" data-starred-accent className="w-[3px] shrink-0 self-stretch rounded-full" style={{ backgroundColor: model.accent }} />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-baseline gap-2">
            <span data-starred-author className="min-w-0 flex-1 truncate text-caption font-semibold author-ink" style={ink}>
              {author}
            </span>
            <time dateTime={model.sentAt} className="shrink-0 text-mini" style={{ color: 'var(--color-ios-ink-2)' }}>
              {model.dateLabel}
            </time>
          </span>
          <MessageExcerpt excerpt={model.excerpt} marker="data-starred-excerpt" lines={4} />
          <span data-starred-conversation-line className="flex min-w-0 items-center gap-1 text-mini font-medium author-ink" style={ink}>
            <span aria-hidden="true">
              <GlyphSvg glyph={STARRED_GLYPHS.chatsCircle} size={12} />
            </span>
            <span data-starred-conversation className="truncate">
              {model.conversationName}
            </span>
          </span>
        </span>
      </Link>
      <span id={hintId} className="sr-only">
        {translate(language, 'starred.messages.row.hint')}
      </span>
      <button
        type="button"
        data-starred-remove
        aria-label={translate(language, 'starred.messages.remove.a11y', { author })}
        onClick={() => onRemove(model)}
        className="grid w-11 shrink-0 place-items-start justify-center pt-3 focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ minHeight: 44, color: 'var(--color-warning)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <GlyphSvg glyph={STARRED_GLYPHS.starFill} size={18} />
      </button>
    </li>
  );
}

const NOTHING_CLEARING: ReadonlySet<string> = new Set();

const itemsOf = (data: { readonly pages: readonly StarredPage[] } | undefined) => (data?.pages ?? []).flatMap((page) => page.items);

export default function StarredMessagesScreen() {
  const frame = useRef<HTMLUListElement | null>(null);
  useScrollportMemory(frame);
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const displayPrismOf = useDisplayPrism();
  const { text: announcement, announce } = useLiveAnnouncer();
  const preferencesOf = useConversationPreferences();

  const corpus = useInfiniteQuery(starredListInfiniteOptions(apiDeps));
  const [clearing, setClearing] = useState<ReadonlySet<string>>(NOTHING_CLEARING);
  const items = itemsOf(corpus.data).filter((item) => !clearing.has(item.message.id));
  /** CACHE D'ABORD : le squelette n'existe que pour un cache VIDE ; un corpus servi, même périmé, se peint sur-le-champ. */
  const loading = corpus.data === undefined && !corpus.isError;
  const paginationState = paginationStateOf(corpus);

  const models = useMemo(
    () => items.map((item) => starredRowModel(item, { preferredLanguages: displayPrismOf(translationDisplayIn(preferencesOf(item.message.conversationId))), locale: language, preferencesOf })),
    [items, displayPrismOf, language, preferencesOf],
  );

  const order = models.map((model) => model.messageId).join('\n');

  const onRemove = useCallback(
    (model: StarredRowModel) => {
      void starMessageAction({ id: model.messageId, conversationId: model.conversationId }, false).then((result) => {
        if (result.message !== undefined) announce(translate(currentInterfaceLanguage(), result.message));
      });
    },
    [announce],
  );

  const onRemoveAll = useCallback(() => {
    setClearing(new Set(models.map((model) => model.messageId)));
    const removals = models.map((model) => starMessageAction({ id: model.messageId, conversationId: model.conversationId }, false));
    void Promise.all(removals).then((results) => {
      setClearing(NOTHING_CLEARING);
      const refused = results.find((result) => !result.ok);
      if (refused !== undefined) announce(translate(currentInterfaceLanguage(), refused.message));
    });
  }, [models, announce]);

  const { observe: observeTail } = useLoadMoreSentinel({
    root: frame,
    rootMargin: loadMoreRootMargin(STARRED_ROW_HEIGHT_ESTIMATE),
    enabled: paginationState === 'idle' && items.length > 0,
    onReach: () => void corpus.fetchNextPage(),
  });

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <StarredMessagesHeader {...(items.length === 0 ? {} : { trailing: <StarredMoreMenu language={language} onRemoveAll={onRemoveAll} /> })} />
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <NoticePill text={announcement} bottom="calc(env(safe-area-inset-bottom) + 16px)" />
      <ul
        ref={frame}
        id="contenu"
        className="scrollbar-none overscroll-contain relative flex flex-1 flex-col gap-2.5 overflow-y-auto px-4 pt-1 pb-safe"
        {...(loading ? { 'aria-busy': true, 'aria-label': translate(language, 'starred.messages.loading') } : {})}
      >
        {corpus.data === undefined && corpus.isError ? (
          <StarredMessagesError online={online} onRetry={() => void corpus.refetch()} isPending={corpus.isFetching} />
        ) : loading ? (
          <li className="flex flex-col gap-2.5">
            <StarredSkeleton count={3} />
          </li>
        ) : (
          <>
            <ExitPresence scope="starred-messages">
              {models.map((model) => (
                <StarredMessageRow key={model.messageId} model={model} order={order} onRemove={onRemove} />
              ))}
            </ExitPresence>
            {items.length === 0 ? (
              <StarredMessagesEmpty />
            ) : (
              <LensPaginationFooter
                state={paginationState}
                showsAllLoadedHint={showsAllLoadedHint(items.length, STARRED_LIST_PAGE_SIZE)}
                exhaustedLabel={translate(language, 'starred.messages.allLoaded')}
                loadingMoreContent={<StarredSkeleton count={1} />}
                onRetry={() => void corpus.fetchNextPage()}
                sentinelRef={observeTail}
              />
            )}
          </>
        )}
      </ul>
    </div>
  );
}
