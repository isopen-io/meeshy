import { useEffect, useMemo } from 'react';

import { LoadMore, MessageSearchRow, SearchStatus } from '@/components/global-search-results';
import { searchableQuery } from '@/lib/api/global-search';
import { globalSearchText, useGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { SearchState } from '@/lib/view/global-search-state';
import { messageSearchRowModel, type MessageSearchRowModel } from '@/lib/view/message-search-row';
import { useEverywhereMessages } from '@/lib/view/use-global-search';
import { useMinute } from '@/lib/view/use-minute';

import type { MessageSearchReport } from './list-search-mounts';

/**
 * **LA SECTION « MESSAGES » DE LA RECHERCHE DE LA LISTE** (#14619) — sous les
 * conversations filtrées par leur nom, la liste montre les MESSAGES qui
 * contiennent la requête, dans toutes les conversations du lecteur (la
 * passerelle porte seule les lois de lecture). Temporisée, muette sous deux
 * caractères ; chaque ligne ouvre le fil SUR le message. La recherche
 * générale (posts et personnes) n'a pas de seconde entrée ici : la barre de
 * recherche la porte en permanence, comme iOS (`list-search-bar.tsx`, #21704).
 *
 * Vide terminé, elle ne se monte pas du tout : le vide de la liste répond seul,
 * comme `ConversationSearchNoResultsGate` sur iOS. Elle dit à l'écran, requête
 * par requête, si elle se montre, pour que ce vide ne la contredise jamais.
 */
export const messageSearchShows = ({ state, hitCount }: { readonly state: SearchState; readonly hitCount: number }): boolean =>
  state === 'loading' || (state !== 'idle' && hitCount > 0);


export function MessageSearchSection({
  language,
  state,
  rows,
  hasMore,
  busy,
  onMore,
  onRetry,
  query = '',
}: {
  readonly language: InterfaceLanguage;
  readonly query?: string;
  readonly state: SearchState;
  readonly rows: readonly MessageSearchRowModel[];
  readonly hasMore: boolean;
  readonly busy: boolean;
  readonly onMore: () => void;
  readonly onRetry: () => void;
}) {
  if (state === 'idle' || (state === 'ready' && rows.length === 0)) return null;
  return (
    <li data-list-message-search className="mx-2 mt-4 grid gap-1">
      <section aria-label={globalSearchText(language, 'section.messages')} className="grid gap-1">
        <h2 className="px-4 text-body font-bold" style={{ color: 'var(--color-ios-ink)' }}>
          {globalSearchText(language, 'section.messages')}
        </h2>
        {rows.length > 0 ? (
          <ul className="grid gap-0.5">
            {rows.map((model) => (
              <MessageSearchRow key={model.messageId} model={model} language={language} query={query} />
            ))}
          </ul>
        ) : null}
        <SearchStatus language={language} state={state} isEmpty={rows.length === 0} emptyKey="messages.empty" onRetry={onRetry} />
        {hasMore ? <LoadMore language={language} busy={busy} onMore={onMore} /> : null}
      </section>
    </li>
  );
}

export function ListMessageSearch({
  language,
  query,
  onReport,
}: {
  readonly language: InterfaceLanguage;
  readonly query: string;
  readonly onReport: (report: MessageSearchReport) => void;
}) {
  const ready = useGlobalSearchCatalog(language);
  const search = useEverywhereMessages(query);
  const minute = useMinute();
  const now = useMemo(() => new Date(), [minute]);
  const rows = useMemo(() => search.hits.map((hit) => messageSearchRowModel(hit, { locale: language, now })), [search.hits, language, now]);
  const settled = search.query === searchableQuery(query);
  const shows = !ready || !settled || messageSearchShows({ state: search.state, hitCount: search.hits.length });
  useEffect(() => {
    onReport({ query, shows });
  }, [onReport, query, shows]);
  if (!ready) return null;
  return (
    <MessageSearchSection
      language={language}
      state={search.state}
      rows={rows}
      hasMore={search.hasMore}
      busy={search.busy}
      onMore={search.more}
      onRetry={search.retry}
      query={search.query ?? ''}
    />
  );
}
