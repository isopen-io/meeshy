import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { ChromeActionDisc } from '@/components/chrome-action';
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
import { translate } from '@/lib/i18n-catalog';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { buildCreatedList, type CreatedLinkFilter } from '@/lib/links/created-list';
import { hubFigure, hubFigureCaption, type CountedFamily } from '@/lib/links/hub-face';
import { useUrlSharing } from '@/lib/links/use-url-sharing';
import { openSendSheet } from '@/lib/send/send-sheet-store';
import { profileSendRequest } from '@/lib/view/profile-share';
import { HUB_FAMILIES, LINK_FAMILIES, RowMore, type LinkFamily } from '@/routes/link-families-parts';
import { LinksAddresses } from '@/routes/links-addresses';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { LinksCreated } from '@/routes/links-created';
import { LINKS_HUB_TOP_RESERVE, LinksGlyph, LinksHeader } from '@/routes/links-parts';
import { LinksProfileTicket } from '@/routes/links-profile-ticket';
import { href, navigate } from '@/routes/route-table';

const isCounted = (family: LinkFamily): family is CountedFamily => family !== 'affiliate';

/**
 * **MES LIENS — LA FACE LIENS** (#6361, #6408–#6410, #18880) — premier barreau de l'échelle,
 * planche `Moi-Liens` (#19341) : en-tête avec retour et « + », le billet de MON LIEN DE PROFIL
 * (adresse courte, visites, QR, copier / QR / envoyer), « Mes adresses » quand le serveur en sert,
 * puis « Liens créés » (`LinksCreated`), une seule liste filtrée par famille. « + » offre les trois
 * créations ; la communauté n'en a pas, on y administre des communautés.
 *
 * **Cache d'abord, rien ne bloque.** Chaque lecture (les quatre familles, visites, adresses) est
 * persistée et se revalide en fond ; un chiffre qui manque ne s'écrit pas (jamais un zéro
 * inventé), une section d'adresses vide n'apparaît pas, et la panne d'une lecture ne touche
 * pas les autres.
 *
 * **Le couloir des disques flottants.** L'en-tête (64) finit au-dessus ; la
 * première carte commence SOUS le couloir 126 → 178 au repos (`LINKS_HUB_TOP_RESERVE`).
 * `scripts/check-links.mjs` le mesure.
 */
export default function LinksScreen() {
  const language = currentInterfaceLanguage();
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
  const creations = HUB_FAMILIES.flatMap((family) => {
    const spec = LINK_FAMILIES[family];
    const create = spec.create;
    return create === null ? [] : [{ name: `create-${family}`, label: create.label(language), glyph: spec.glyph, tint: spec.tint, onSelect: () => navigate(href(create.to)) }];
  });

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <LinksHeader language={language} back="list" backLabel={translate(language, 'pending.back')} title={translate(language, 'root.menu.links')}
        more={
          <RowMore
            label={translateLinkFamilies(language, 'links.created.create')}
            items={creations}
            trigger={
              <ChromeActionDisc>
                <LinksGlyph name="plusCircle" size={20} />
              </ChromeActionDisc>
            }
          />
        }
      />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div className="mx-auto grid max-w-xl grid-cols-[minmax(0,1fr)] gap-4 pb-24" style={{ paddingTop: LINKS_HUB_TOP_RESERVE }}>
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
            isPending={enabled && shownReads.some((read) => read.isPending)}
            isError={failedReads.length > 0}
            onRetry={() => failedReads.forEach((read) => void read.refetch())}
            retrying={failedReads.some((read) => read.isFetching)}
          />
        </div>
      </main>
      {handle !== null && codeOpen ? <LinksCodeSheet language={language} url={profileShortUrl(handle)} onClose={closeCode} /> : null}
      <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} marker="links" />
    </div>
  );
}
