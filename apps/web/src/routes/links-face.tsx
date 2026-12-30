import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { affiliateTokensQueryOptions } from '@/lib/api/affiliate-tokens';
import { communityLinksQueryOptions, summarizeCommunityLinks } from '@/lib/api/community-links';
import { apiDeps } from '@/lib/api/deps';
import { shareLinksQueryOptions } from '@/lib/api/links';
import { myAddressesQueryOptions } from '@/lib/api/my-addresses';
import { trackingLinksQueryOptions, trackingLinksSummaryQueryOptions } from '@/lib/api/my-tracking-links';
import { profileLinkStatsQueryOptions } from '@/lib/api/profile-link-stats';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { profileShortUrl } from '@/lib/feed/share-url';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { buildCreatedList, type CreatedLinkFilter } from '@/lib/links/created-list';
import { hubFigure, hubFigureCaption, type CountedFamily } from '@/lib/links/hub-face';
import { useUrlSharing } from '@/lib/links/use-url-sharing';
import { openSendSheet } from '@/lib/send/send-sheet-store';
import { profileSendRequest } from '@/lib/view/profile-share';
import { HUB_FAMILIES, type LinkFamily } from '@/routes/link-families-parts';
import { LinksAddresses } from '@/routes/links-addresses';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { LinksCreated } from '@/routes/links-created';
import { LinksProfileTicket } from '@/routes/links-profile-ticket';

const isCounted = (family: LinkFamily): family is CountedFamily => family !== 'affiliate';

/**
 * **LA FACE LIENS, SANS SON ÉCRAN** (#19341, #19345) — le billet de mon lien de profil, mes adresses et mes liens
 * créés, avec leurs lectures et leurs feuilles. L'écran `/links` la pose sous son en-tête ; sur grand écran, `/me` la
 * pose en deuxième colonne. Une seule écriture : les deux lisent les mêmes caches.
 *
 * **Cache d'abord, rien ne bloque.** Chaque lecture (les quatre familles, visites, adresses) est persistée et se
 * revalide en fond ; un chiffre qui manque ne s'écrit pas, une section d'adresses vide n'apparaît pas, et la panne
 * d'une lecture ne touche pas les autres.
 */
export function LinksFace({ language }: { readonly language: InterfaceLanguage }) {
  const session = useStore(sessionStore, (state) => state.session);
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  const enabled = !viewer.isAnonymous;
  const profileId = viewer.isAnonymous ? null : viewer.id;
  const handle = viewer.isAnonymous ? null : viewer.handle;
  const share = useInfiniteQuery({ ...shareLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const tracking = useInfiniteQuery({ ...trackingLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const trackingSummary = useQuery({ ...trackingLinksSummaryQueryOptions(apiDeps), enabled }, appQueryClient);
  const communities = useQuery({ ...communityLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const affiliate = useInfiniteQuery({ ...affiliateTokensQueryOptions(apiDeps), enabled }, appQueryClient);
  const visits = useQuery({ ...profileLinkStatsQueryOptions(apiDeps), enabled }, appQueryClient);
  const addresses = useQuery({ ...myAddressesQueryOptions(apiDeps), enabled }, appQueryClient);
  const sharing = useUrlSharing(language);
  const [codeOpen, setCodeOpen] = useState(false);
  const [allShown, setAllShown] = useState(false);
  const [filter, setFilter] = useState<CreatedLinkFilter>('all');
  const closeCode = useCallback(() => setCodeOpen(false), []);

  const counts: Readonly<Record<CountedFamily, number | null>> = {
    share: share.data?.pages[0]?.summary?.totalUses ?? null,
    tracking: trackingSummary.data?.totalClicks ?? null,
    community: communities.data === undefined ? null : summarizeCommunityLinks(communities.data).communities,
  };
  const figureOf = (family: LinkFamily) => {
    if (!isCounted(family)) return undefined;
    const count = counts[family];
    const value = hubFigure(language, count);
    return value === null || count === null ? undefined : { value, caption: hubFigureCaption(language, family, count) };
  };

  const tickets = useMemo(
    () =>
      buildCreatedList(
        {
          share: share.data?.pages.flatMap((page) => page.links) ?? null,
          tracking: tracking.data?.pages.flatMap((page) => page.links) ?? null,
          community: communities.data ?? null,
          affiliate: affiliate.data?.pages.flatMap((page) => page.tokens) ?? null,
        },
        filter,
        sharing.origin,
      ),
    [share.data, tracking.data, communities.data, affiliate.data, filter, sharing.origin],
  );
  const reads = { share, tracking, community: communities, affiliate } as const;
  const shownReads = (filter === 'all' ? HUB_FAMILIES : [filter]).map((family) => reads[family]);
  const failedReads = shownReads.filter((read) => read.isError && read.data === undefined);

  return (
    <>
      <div data-links-face="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {profileId === null || handle === null ? null : (
          <LinksProfileTicket
            language={language}
            username={handle}
            visits={visits.data ?? null}
            onCopy={() => sharing.copy('profile', profileShortUrl(handle))}
            onOpenCode={() => setCodeOpen(true)}
            onSend={() => openSendSheet(profileSendRequest({ id: profileId, username: handle, name: viewer.displayName, avatar: viewer.avatar ?? null }))}
          />
        )}
        <LinksAddresses language={language} addresses={addresses.data ?? null} />
        <LinksCreated
          language={language}
          tickets={tickets}
          filter={filter}
          onFilter={setFilter}
          figureOf={figureOf}
          expanded={allShown}
          onExpand={() => setAllShown(true)}
          isPending={enabled && shownReads.some((read) => read.isPending)}
          isError={failedReads.length > 0}
          onRetry={() => failedReads.forEach((read) => void read.refetch())}
          retrying={failedReads.some((read) => read.isFetching)}
        />
      </div>
      {handle !== null && codeOpen ? <LinksCodeSheet language={language} url={profileShortUrl(handle)} visitsToday={visits.data?.today} onClose={closeCode} /> : null}
      <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} marker="links" />
    </>
  );
}
