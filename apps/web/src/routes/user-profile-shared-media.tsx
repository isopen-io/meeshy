import { useInfiniteQuery } from '@tanstack/react-query';
import { memo, useCallback, useMemo, useRef } from 'react';

import { MeeshyMediaGrid, type MeeshyMediaGridItem } from '@/components/kit/meeshy-media-grid';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { apiDeps } from '@/lib/api/deps';
import type { InCommonMedia } from '@/lib/api/in-common';
import { sharedMediaMoreOptions } from '@/lib/api/in-common-media';
import { attachmentSrc } from '@/lib/api/media-url';
import { appQueryClient } from '@/lib/api/query-client';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { href, navigate } from '@/routes/route-table';

/**
 * **NOS MÉDIAS PARTAGÉS, PAR SIX** (#20539) — deux rangées de trois et le BOUT de la suivante : la grille défile DANS son
 * cadre, comme sur iOS (`ProfileInCommonMediaGrid`), et les publications restent à leur place juste dessous. La page
 * suivante se demande une rangée avant la fin, jamais à l'ouverture d'une grille pleine ; aucun indicateur ne remplace
 * ce qui est déjà peint, et un échec se rejoue au défilement suivant, jamais en boucle.
 */

const COLUMNS = 3;
const FULL_TILES = 6;
/** Trois cases de large pour deux rangées et quatre dixièmes : la troisième rangée se coupe, donc elle s'annonce. */
const FRAME_ASPECT = '5 / 4';

export const ProfileSharedMedia = memo(function ProfileSharedMedia({
  language,
  userId,
  media,
  total,
  cursor,
}: {
  readonly language: InterfaceLanguage;
  readonly userId: string;
  readonly media: readonly InCommonMedia[];
  readonly total: number;
  readonly cursor: string | null;
}) {
  const title = translate(language, 'userProfile.inCommon.media');
  const online = useOnline();
  const frame = useRef<HTMLDivElement | null>(null);
  const more = useInfiniteQuery(sharedMediaMoreOptions({ ...apiDeps, userId, cursor: cursor ?? '' }), appQueryClient);
  const byId = useMemo(() => {
    const held = new Map<string, InCommonMedia>();
    for (const item of [...media, ...(more.data?.pages.flatMap((page) => page.items) ?? [])]) if (!held.has(item.id)) held.set(item.id, item);
    return held;
  }, [media, more.data]);
  const items = useMemo(
    (): readonly MeeshyMediaGridItem[] =>
      [...byId.values()].map((item) => ({
        id: item.id,
        kind: 'media',
        label: item.name === '' ? translate(language, item.kind === 'image' ? 'userProfile.inCommon.photo' : 'userProfile.inCommon.video') : item.name,
      })),
    [byId, language],
  );
  const hasMore = cursor !== null && (more.data === undefined || more.hasNextPage);
  const scrolls = items.length > FULL_TILES;
  const { fetchNextPage } = more;
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const isReady = hasMore && online && !more.isFetching;
  const { observe } = useLoadMoreSentinel({
    root: frame,
    rootMargin: '0px 0px 40% 0px',
    enabled: isReady && !more.isError,
    onReach: loadMore,
  });
  const onOpen = useCallback(
    (id: string) => {
      const item = byId.get(id);
      if (item !== undefined) navigate(href('thread', { conversation: item.conversationId }));
    },
    [byId],
  );
  return (
    <section data-in-common-media="" className="grid gap-3">
      <MeeshySectionHeader title={title} count={total} level={3} />
      {items.length === 0 && !hasMore ? null : (
        <div
          ref={frame}
          {...(isReady && more.isError ? { onScroll: loadMore } : {})}
          data-shared-media-frame={scrolls ? 'scrolls' : 'whole'} className={scrolls ? 'overflow-y-auto rounded-card' : ''} style={scrolls ? { aspectRatio: FRAME_ASPECT } : undefined}>
          <MeeshyMediaGrid
            label={title}
            items={items}
            columns={COLUMNS}
            onOpen={onOpen}
            content={(tile) => {
              const src = byId.get(tile.id)?.src ?? null;
              return src === null ? null : <img src={attachmentSrc(src)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />;
            }}
          />
          {hasMore ? <span ref={observe} data-shared-media-more="" aria-hidden="true" className="block h-px" /> : null}
        </div>
      )}
    </section>
  );
});
