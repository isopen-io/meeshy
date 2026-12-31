import '@/styles/discover-rows.css';
import '@/styles/list-search-bar.css';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type SyntheticEvent } from 'react';
import { useStore } from 'zustand/react';

import { CommunitySearchRow, CommunitySearchStatus, LoadMore, MessageSearchRow, PersonSearchRow, PostSearchRow, SearchStatus } from '@/components/global-search-results';
import { Glyph } from '@/components/glyph';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { RevalidatingPill } from '@/components/revalidating-pill';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { globalSearchText, useGlobalSearchCatalog, type GlobalSearchCatalogKey } from '@/lib/i18n-global-search-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { forgetRecentSearch, readRecentSearches, rememberRecentSearch, writeRecentSearches } from '@/lib/search/recent-searches';
import { layerMotion, leaveDialogAsGhost } from '@/lib/view/dialog-exit';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { impact } from '@/lib/view/haptics';
import { messageSearchRowModel } from '@/lib/view/message-search-row';
import { useEverywhereCommunities, useEverywhereMessages, useEverywherePeople, useEverywherePosts } from '@/lib/view/use-global-search';
import { useMinute } from '@/lib/view/use-minute';
import { useSettled } from '@/lib/view/use-settled';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';

/**
 * **LA RECHERCHE GÉNÉRALE** (#14619, #14620) — miroir de `GlobalSearchView`
 * (iOS), PRÉSENTÉE PAR-DESSUS LA LISTE comme sur iOS : `/chats?search=<q>`
 * l'ouvre (`GlobalSearchOverlay`, `list-message-search.tsx`), le retour la
 * ferme. Pas d'adresse à elle : la table des routes est dans la première
 * peinture, et chaque route y paie sa carte de préchargement. Un champ, quatre onglets — MESSAGES (toutes les
 * conversations du lecteur), POSTS (posts, réels et stories que la loi
 * d'audience du fil lui laisse voir ; l'onglet « Conversations » d'autrefois
 * est remplacé, la liste filtrant déjà les conversations par leur nom) et
 * PERSONNES, puis COMMUNAUTÉS en dernier comme sur iOS (#25788 : les miennes
 * depuis le cache, puis les publiques servies). On y arrive par « Recherche globale », au bout de la barre de recherche de la liste, et `?tab=`
 * choisit l'onglet ouvert.
 *
 * Chaque onglet ne lit que lorsqu'il est visible ; une requête déjà faite se
 * repeint depuis le cache, sans attendre le réseau.
 *
 * ELLE COUVRE TOUT, COMME LE `fullScreenCover` D'iOS (#25904) : un `<dialog>`
 * ouvert par `showModal()`, donc dans la couche supérieure du navigateur. Le
 * bandeau du haut (`top-band.tsx`), monté après elle dans le document, ne se
 * peint plus par-dessus et devient inerte au doigt comme au clavier ; l'appel
 * passe au-dessus d'elle par son propre chemin (`use-call-presentation.ts`),
 * comme la fenêtre d'appel d'iOS. Le retour à l'adresse reste à l'hôte : Échap
 * l'appelle au lieu de fermer le dialogue, et la sortie ferme la modale tout de
 * suite, un fantôme jouant le geste de la couche (`leaveDialogAsGhost`). Le
 * bandeau étant couvert, la hauteur que la coquille lui réserve
 * (`--top-band`) ne descend pas l'en-tête : son haut est l'encoche nue. Dès 768 px, elle est une fenêtre centrée,
 * comme la feuille plein écran de `Sheet`, et son voile la ferme (#18334).
 */

export const SEARCH_TABS = ['messages', 'posts', 'people', 'communities'] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];

/** Où en est la recherche : ce que l'hôte garde dans l'adresse (#18334). */
export type SearchPlace = { readonly query: string; readonly tab: SearchTab };

const PLACE_SETTLE_MS = 300;

const noPlace = (): void => undefined;

const TAB_KEY: Readonly<Record<SearchTab, GlobalSearchCatalogKey>> = { messages: 'tab.messages', posts: 'tab.posts', people: 'tab.people', communities: 'tab.communities' };

export const searchTabOf = (raw: string | null): SearchTab => (SEARCH_TABS as readonly string[]).includes(raw ?? '') ? (raw as SearchTab) : 'messages';

function MessagesTab({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  const search = useEverywhereMessages(query);
  const minute = useMinute();
  const now = useMemo(() => new Date(), [minute]);
  const rows = useMemo(() => search.hits.map((hit) => messageSearchRowModel(hit, { locale: language, now })), [search.hits, language, now]);
  return (
    <div className="relative">
      <RevalidatingPill shown={search.revalidating} label={globalSearchText(language, 'search.loading')} />
      <ul data-discover-rise className="grid gap-0.5">
        {rows.map((model) => (
          <MessageSearchRow key={model.messageId} model={model} language={language} query={search.query ?? ''} />
        ))}
      </ul>
      <SearchStatus language={language} state={search.state} isEmpty={rows.length === 0} emptyKey="messages.empty" onRetry={search.retry} />
      {search.hasMore ? <LoadMore language={language} busy={search.busy} onMore={search.more} /> : null}
    </div>
  );
}

function PostsTab({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  const search = useEverywherePosts(query);
  const languages = useDisplayLanguages();
  const minute = useMinute();
  const now = useMemo(() => new Date(), [minute]);
  return (
    <div className="relative">
      <RevalidatingPill shown={search.revalidating} label={globalSearchText(language, 'search.loading')} />
      <ul data-discover-rise className="grid gap-0.5">
        {search.posts.map((post) => (
          <PostSearchRow key={post.id} post={post} language={language} preferredLanguages={languages} query={search.query ?? ''} now={now} />
        ))}
      </ul>
      <SearchStatus language={language} state={search.state} isEmpty={search.posts.length === 0} emptyKey="posts.empty" onRetry={search.retry} />
      {search.hasMore ? <LoadMore language={language} busy={search.busy} onMore={search.more} /> : null}
    </div>
  );
}

function PeopleTab({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  const search = useEverywherePeople(query);
  return (
    <div className="relative">
      <RevalidatingPill shown={search.revalidating} label={globalSearchText(language, 'search.loading')} />
      <ul data-discover-rise className="grid gap-0.5">
        {search.people.map((person) => (
          <PersonSearchRow key={person.id} person={person} />
        ))}
      </ul>
      <SearchStatus language={language} state={search.state} isEmpty={search.people.length === 0} emptyKey="people.empty" onRetry={search.retry} />
    </div>
  );
}

function CommunitiesTab({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  const search = useEverywhereCommunities(query);
  return (
    <div className="relative">
      <RevalidatingPill shown={search.revalidating} label={globalSearchText(language, 'search.loading')} />
      <ul data-discover-rise className="grid gap-0.5">
        {search.communities.map((result) => (
          <CommunitySearchRow key={result.id} result={result} language={language} />
        ))}
      </ul>
      <CommunitySearchStatus language={language} state={search.state} isEmpty={search.communities.length === 0} onRetry={search.retry} />
    </div>
  );
}

type TabPanelProps = { readonly language: InterfaceLanguage; readonly query: string };

const TAB_PANEL: Readonly<Record<SearchTab, (props: TabPanelProps) => ReturnType<typeof MessagesTab>>> = {
  messages: MessagesTab,
  posts: PostsTab,
  people: PeopleTab,
  communities: CommunitiesTab,
};

function RecentEntry({
  language,
  entry,
  onPick,
  onForget,
}: {
  readonly language: InterfaceLanguage;
  readonly entry: string;
  readonly onPick: (query: string) => void;
  readonly onForget: (query: string) => void;
}) {
  const rowRef = useRef<HTMLLIElement | null>(null);
  useExitMotion(rowRef);
  return (
    <li ref={rowRef} className="flex items-center gap-1">
      <button
        type="button"
        data-search-recent-query
        onClick={() => onPick(entry)}
        className="btn-press flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-chip px-2 text-start text-body focus-visible:outline-2"
        style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <span aria-hidden="true" className="grid shrink-0 place-items-center" style={{ color: 'var(--color-ios-ink-2)' }}>
          <Glyph name="clock" size={16} />
        </span>
        <span className="truncate">{entry}</span>
      </button>
      <button
        type="button"
        onClick={() => onForget(entry)}
        aria-label={`${globalSearchText(language, 'search.recent.remove')}, ${entry}`}
        className="btn-press grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2"
        style={{ color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="x" size={12} />
      </button>
    </li>
  );
}

function RecentSearches({
  language,
  recent,
  onPick,
  onForget,
  onClear,
}: {
  readonly language: InterfaceLanguage;
  readonly recent: readonly string[];
  readonly onPick: (query: string) => void;
  readonly onForget: (query: string) => void;
  readonly onClear: () => void;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  useExitMotion(sectionRef);
  return (
    <section ref={sectionRef} data-search-recent aria-labelledby="global-search-recent-title" className="grid gap-1 px-3 py-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 id="global-search-recent-title" className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
          {globalSearchText(language, 'search.recent')}
        </h2>
        <button
          type="button"
          data-search-recent-clear
          onClick={onClear}
          className="btn-press grid min-h-11 place-items-center rounded-chip px-2 text-caption font-semibold focus-visible:outline-2"
          style={{ color: 'var(--color-error)', outlineColor: 'var(--color-ios-brand)' }}
        >
          {globalSearchText(language, 'search.recent.clear')}
        </button>
      </div>
      <ul className="grid">
        <ExitPresence scope="recent">
          {recent.map((entry) => (
            <RecentEntry key={entry} language={language} entry={entry} onPick={onPick} onForget={onForget} />
          ))}
        </ExitPresence>
      </ul>
    </section>
  );
}

/** La croix d'effacement entre en pop et fond sur place en partant, comme sur iOS (#18334). */
function ClearQuery({ label, onClear }: { readonly label: string; readonly onClear: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useExitMotion(ref, 'lift');
  return (
    <button
      ref={ref}
      type="button"
      data-search-clear=""
      onClick={onClear}
      className="btn-press -me-2 grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2"
      style={{ outlineColor: 'var(--color-ios-brand)' }}
      aria-label={label}
    >
      <Glyph name="x" size={14} style={{ color: 'var(--color-ios-ink-2)' }} />
    </button>
  );
}

/** Le voile d'une fenêtre centrée est le `<dialog>` lui-même, hors de sa boîte ; un plein écran n'en laisse aucun. */
const isOnVeil = (event: MouseEvent<HTMLDialogElement>): boolean => {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
};

export default function GlobalSearchScreen({
  initialQuery,
  initialTab,
  onClose,
  onPlace = noPlace,
  leaving = false,
}: {
  readonly initialQuery: string;
  readonly initialTab: string | null;
  readonly onClose: () => void;
  readonly onPlace?: (place: SearchPlace) => void;
  readonly leaving?: boolean;
}) {
  const language = currentInterfaceLanguage();
  const ready = useGlobalSearchCatalog(language);
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<SearchTab>(() => searchTabOf(initialTab));
  const viewerId = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const [recent, setRecent] = useState<readonly string[]>(() => readRecentSearches(viewerId));
  const input = useRef<HTMLInputElement | null>(null);
  const panelId = useId();
  const short = query.trim().length < 2;
  const TabPanel = TAB_PANEL[tab];
  const settled = useSettled(query, PLACE_SETTLE_MS);
  useEffect(() => {
    if (!leaving) onPlace({ query: settled, tab });
  }, [settled, tab, leaving, onPlace]);
  const clearQuery = () => {
    setQuery('');
    input.current?.focus();
  };
  const keep = (next: readonly string[]) => {
    setRecent(next);
    writeRecentSearches(viewerId, next);
  };
  const forget = (entry: string) => {
    impact('light');
    keep(forgetRecentSearch(recent, entry));
  };
  const clearRecent = () => {
    impact('light');
    keep([]);
  };
  const remember = () => keep(rememberRecentSearch(recent, query));
  const rememberOnOpen = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a') !== null) {
      remember();
      onPlace({ query, tab });
    }
  };
  const dialog = useCoverDialog(leaving);
  /* Le catalogue arrive après le dialogue, qui a pris le focus faute de champ : le champ le reprend, sans l'ôter à qui
     l'aurait déjà ailleurs. */
  useLayoutEffect(() => {
    if (ready && document.activeElement === dialog.current) input.current?.focus();
  }, [ready, dialog]);
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    onClose();
  };
  const cover = {
    ref: dialog,
    'data-global-search': '',
    onCancel,
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      if (isOnVeil(event)) onClose();
    },
    className:
      'fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 p-0 pt-safe backdrop:bg-transparent open:flex open:flex-col md:m-auto md:w-[min(40rem,calc(100%-4rem))] md:h-[min(85dvh,calc(100%-4rem))] md:rounded-card md:pt-0 md:backdrop:bg-veil',
    ...layerMotion(false, {
      '--layer-shift': '0 24px',
      '--safe-top': 'env(safe-area-inset-top, 0px)',
      backgroundColor: 'var(--color-ios-surface)',
      color: 'var(--color-ios-ink)',
    } as CSSProperties),
  };
  if (!ready) return <dialog {...cover} aria-busy="true" />;

  return (
    <dialog {...cover} aria-label={globalSearchText(language, 'search.title')}>
      <header className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <MeeshyGlassButton
          label={translate(language, 'common.close')}
          glyph={<Glyph name="x" size={14} />}
          size={36}
          tone="theme"
          tint="card"
          onPress={onClose}
          data={{ 'data-global-search-close': '' }}
        />
        <label
          className="field-box glass-card relative flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-chip px-3 focus-within:outline-2 focus-within:outline-offset-2"
          style={{ outlineColor: 'var(--color-ios-brand)' }}
        >
          <Glyph name="magnifyingGlass" size={16} style={{ color: 'var(--color-ios-ink-2)' }} />
          <input
            ref={input}
            type="search"
            value={query}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => event.key === 'Enter' && remember()}
            placeholder={globalSearchText(language, 'search.placeholder')}
            aria-label={globalSearchText(language, 'search.title')}
            autoFocus
            className="min-w-0 flex-1 bg-transparent text-body outline-none [&::-webkit-search-cancel-button]:appearance-none"
            style={{ color: 'var(--color-ios-ink)' }}
          />
          <ExitPresence scope="clear">{query ? <ClearQuery key="clear" label={globalSearchText(language, 'search.clear')} onClear={clearQuery} /> : null}</ExitPresence>
        </label>
      </header>
      <div className="shrink-0 px-3 pb-2">
        <MeeshySegmented
          role="tabs"
          tone="theme"
          label={globalSearchText(language, 'search.title')}
          value={tab}
          onChange={setTab}
          options={SEARCH_TABS.map((id) => ({
            id,
            title: globalSearchText(language, TAB_KEY[id]),
            controls: panelId,
            marker: { name: 'data-search-tab', value: id },
          }))}
        />
      </div>
      <div id={panelId} role="tabpanel" onClickCapture={rememberOnOpen} className="scrollbar-none flex flex-1 flex-col gap-2 overflow-y-auto pb-safe">
        {short ? (
          <ExitPresence
            scope="recent-section"
            fallback={
              <p data-search-state="hint" className="px-6 py-8 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                {globalSearchText(language, 'search.hint')}
              </p>
            }
          >
            {recent.length > 0 ? <RecentSearches key="recent" language={language} recent={recent} onPick={setQuery} onForget={forget} onClear={clearRecent} /> : null}
          </ExitPresence>
        ) : (
          <TabPanel language={language} query={query} />
        )}
      </div>
    </dialog>
  );
}

/**
 * La modale de la recherche : ouverte avant la première peinture, refermée dès que l'hôte la fait sortir
 * — le bandeau revient au premier toucher, pendant qu'un fantôme joue la sortie de la couche.
 */
function useCoverDialog(leaving: boolean) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog === null || typeof dialog.showModal !== 'function') return;
    if (!leaving) {
      if (!dialog.open) dialog.showModal();
      return;
    }
    leaveDialogAsGhost(dialog, 'layer');
    if (dialog.open) dialog.close();
  }, [leaving]);
  return ref;
}
