import { useQuery, type InfiniteData } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import { ChromeActionDisc, CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { ApiError } from '@/lib/api/client';
import { COMMUNITIES_QUERY_PREFIX, communityQueryOptions, type CommunityPage, type CommunitySummary } from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { handInviteStatus } from '@/lib/communities/invite-status';
import { findCachedCommunity } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership as t } from '@/lib/i18n-community-membership-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useParams } from '@/lib/router';
import { leaveToOrigin, returnToOrigin } from '@/lib/view/header-back';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { COMMUNITIES_HEADER_HEIGHT, CommunityRefused } from '@/routes/communities-parts';
import { MembersLoadError, MembersSkeleton } from '@/routes/community-members-parts';
import { InviteCandidates, InviteSubmitButton, useInviteChoice } from '@/routes/community-invite-parts';
import { href, Link } from '@/routes/route-table';

/**
 * **INVITER, POUSSÉ DEPUIS LE DÉTAIL** (#18318 N5) — miroir de la route iOS
 * `Route.communityInvite` (`CommunityInviteView`) : « Inviter » sur le détail
 * POUSSE cet écran, il ne pose pas une feuille modale. L'adresse le porte
 * (`/communities/:id/invite`), le chevron revient à l'écran d'origine, et un
 * lien profond l'ouvre directement.
 *
 * **Cache d'abord** : la fiche vient du cache (le détail ou la liste qui y a
 * mené) et le titre se peint aussitôt ; les amis viennent de leur cache
 * persisté. **Inviter est optimiste** : chacune paraît aussitôt dans les
 * membres, l'écran revient au détail sans attendre, et le bilan s'y dit quand
 * la passerelle a répondu (`handInviteStatus`). 403 et 404 rendent le MÊME
 * refus que le détail (D-6).
 */
export default function CommunityInviteScreen() {
  const { community: communityId } = useParams<'/communities/$community/invite'>();
  const language = currentInterfaceLanguage();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const enabled = apiDeps.source === 'fixtures' || signedIn;

  const detail = useQuery(
    {
      ...communityQueryOptions(apiDeps, communityId),
      enabled,
      initialData: () =>
        findCachedCommunity(
          appQueryClient.getQueriesData<InfiniteData<CommunityPage, number>>({ queryKey: [...COMMUNITIES_QUERY_PREFIX, 'list'] }).map(([, data]) => data),
          communityId,
        ),
    },
    appQueryClient,
  );
  const community = detail.data;
  const refused = community === undefined && detail.error instanceof ApiError && (detail.error.status === 403 || detail.error.status === 404);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden" data-community-invite={communityId}>
      <header className="flex shrink-0 items-center gap-2 px-2 pt-safe" style={{ minHeight: COMMUNITIES_HEADER_HEIGHT }}>
        <Link
          to="community"
          params={{ community: communityId }}
          replace
          onClick={returnToOrigin}
          aria-label={translate(language, 'community.detail.back')}
          data-community-invite-back
          className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
          style={{ color: 'var(--color-ios-brand)' }}
        >
          <ChromeActionDisc>
            <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
          </ChromeActionDisc>
        </Link>
        <h1 className="grid min-w-0 flex-1 text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
          <span>{t(language, 'community.invite.title')}</span>
          {community === undefined ? null : (
            <span className="truncate text-caption font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
              {community.name}
            </span>
          )}
        </h1>
      </header>
      {community === undefined ? (
        <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
          {refused ? (
            <CommunityRefused language={language} />
          ) : detail.isError ? (
            <MembersLoadError language={language} onRetry={() => void detail.refetch()} />
          ) : (
            <MembersSkeleton language={language} />
          )}
        </main>
      ) : (
        <InviteBody community={community} language={language} />
      )}
    </div>
  );
}

function InviteBody({ community, language }: { readonly community: CommunitySummary; readonly language: InterfaceLanguage }) {
  const deps = { ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine };
  const choice = useInviteChoice({ community, deps, language });

  const submit = () => {
    const pending = choice.invite();
    if (pending === null) return;
    void pending.then((status) => handInviteStatus(community.id, status));
    leaveToOrigin(href('community', { community: community.id }));
  };

  return (
    <>
      <div className="shrink-0 px-4 pb-2">
        <div className="flex items-center gap-2 rounded-[14px] px-4" style={{ minHeight: 44, backgroundColor: 'var(--color-ios-card)' }}>
          <Glyph name="magnifyingGlass" size={18} style={{ color: 'var(--color-ios-ink-3)' }} />
          <input
            type="search"
            value={choice.query}
            onInput={(e) => choice.setQuery(e.currentTarget.value)}
            placeholder={t(language, 'community.invite.search')}
            aria-label={t(language, 'community.invite.search')}
            className="w-full bg-transparent py-2 text-body outline-none"
            style={{ color: 'var(--color-ios-ink)' }}
            data-community-invite-search
          />
        </div>
      </div>
      <main id="contenu" className="min-h-0 flex-1 overflow-y-auto">
        <ul className="mx-auto max-w-xl pb-28">
          <InviteCandidates choice={choice} language={language} />
        </ul>
      </main>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-4 pb-safe">
        <div className="pointer-events-auto mb-4">
          <InviteSubmitButton choice={choice} onSubmit={submit} />
        </div>
      </div>
    </>
  );
}
