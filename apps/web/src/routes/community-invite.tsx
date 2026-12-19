import { useQuery, type InfiniteData } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { ChromeActionDisc, CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { PeerAvatar } from '@/components/peer-avatar';
import { ApiError } from '@/lib/api/client';
import { COMMUNITIES_QUERY_PREFIX, communityQueryOptions, type CommunityPage, type CommunitySummary } from '@/lib/api/communities';
import type { CommunityActionDeps } from '@/lib/api/community-actions';
import { performInviteMembers } from '@/lib/api/community-invite';
import { communityMembersQueryKey, type CommunityMemberPage } from '@/lib/api/community-members';
import { apiDeps } from '@/lib/api/deps';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { handInviteStatus, inviteStatusOf } from '@/lib/communities/invite-status';
import { usePeopleCandidates } from '@/lib/communities/use-people-candidates';
import { communityAccent, findCachedCommunity } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { initialsOf } from '@/lib/view/conversation';
import { leaveToOrigin, returnToOrigin } from '@/lib/view/header-back';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { COMMUNITIES_HEADER_HEIGHT, CommunitiesOfflineNotice, CommunityRefused } from '@/routes/communities-parts';
import { ChosenPeopleChips } from '@/routes/community-new-members';
import { href, Link } from '@/routes/route-table';

/**
 * **INVITER DANS UNE COMMUNAUTÉ** (#6376) — miroir `CommunityInviteScreen`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Community/`) : les AMIS d'abord,
 * servis par le cache persisté avant toute frappe, puis la recherche de
 * personnes dès deux lettres. On choisit plusieurs personnes ; l'écran se
 * referme au geste, chacune paraît aussitôt dans les membres
 * (`performInviteMembers`), celle que la passerelle refuse en repart, et le
 * bilan se dit chez l'écran d'origine (`onSent`) quand la passerelle a répondu.
 *
 * **UN ÉCRAN POUSSÉ, COMME SUR iOS** (#18318, constat N5) — iOS pousse
 * `Route.communityInvite(id)` depuis le détail et depuis les Membres. Le web
 * fait de même (`/communities/:id/invite`) au lieu d'une feuille modale :
 * l'adresse porte l'invitation, le chevron revient à l'écran d'origine
 * (`returnToOrigin`), et l'envoi y revient aussi (`leaveToOrigin`), où le
 * bilan est remis par `handInviteStatus`.
 *
 * Une personne déjà membre — connue du cache de la liste des membres — est
 * dite « Déjà membre » et ne se choisit pas. La présence est celle du magasin
 * de présence, qui ne tient que ce que la passerelle a servi : rien d’inventé.
 */

const ROW_MIN_HEIGHT = 56;

type MembersData = InfiniteData<CommunityMemberPage, number>;

export function CommunityInvitePanel({
  community,
  deps,
  language,
  onClose,
  onDone,
}: {
  readonly community: CommunitySummary;
  readonly deps: CommunityActionDeps;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  readonly onDone: (status: string) => void;
}) {
  const t = translateMembership;
  const online = useOnline();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<ReadonlyMap<string, PersonSummary>>(new Map());
  const view = usePeopleCandidates({ deps, query });
  const members = deps.queryClient.getQueryData<MembersData>(communityMembersQueryKey(community.id));
  const memberIds = useMemo(() => new Set(members?.pages.flatMap((page) => page.members.map((member) => member.userId)) ?? []), [members]);

  const toggle = (person: PersonSummary) =>
    setChosen((current) => {
      const next = new Map(current);
      if (next.has(person.id)) next.delete(person.id);
      else next.set(person.id, person);
      return next;
    });

  const submit = () => {
    if (chosen.size === 0 || !online) return;
    onClose();
    void performInviteMembers({ community, people: [...chosen.values()], deps }).then((outcome) => onDone(inviteStatusOf(language, outcome)));
  };

  const submitLabel =
    chosen.size === 0
      ? t(language, 'community.invite.submit.none')
      : chosen.size === 1
        ? t(language, 'community.invite.submit.one')
        : t(language, 'community.invite.submit.other', { count: String(chosen.size) });

  const row = (person: PersonSummary) => {
    const already = memberIds.has(person.id);
    const selected = chosen.has(person.id);
    const name = person.displayName ?? person.username;
    return (
      <li key={person.id}>
        <button
          type="button"
          role="checkbox"
          aria-checked={selected || already}
          disabled={already}
          onClick={() => toggle(person)}
          data-community-invite-candidate={person.id}
          className={`${PRESS_FEEDBACK} flex w-full items-center gap-3 px-4 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-60`}
          style={{ minHeight: ROW_MIN_HEIGHT, outlineColor: 'var(--color-ios-brand)' }}
        >
          <PeerAvatar presenceKey={person.id} ringRef={person.ring ?? null} initials={initialsOf(name)} color={communityAccent(name)} size={40} {...(person.avatar === null ? {} : { src: person.avatar })} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
              {name}
            </span>
            <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {already ? t(language, 'community.invite.member') : `@${person.username}`}
            </span>
          </span>
          <span
            aria-hidden
            className="grid shrink-0 place-items-center rounded-chip"
            style={{
              width: 26,
              height: 26,
              color: 'var(--color-ios-on-brand)',
              backgroundColor: selected || already ? 'var(--color-ios-brand)' : 'transparent',
              border: selected || already ? 0 : '1.5px solid var(--color-ios-ink-3)',
            }}
          >
            {selected || already ? <Glyph name="check" size={16} /> : null}
          </span>
        </button>
      </li>
    );
  };

  const heading = (label: string) => (
    <li className="px-4 pt-3 pb-1 text-caption font-semibold uppercase" style={{ color: 'var(--color-ios-ink-2)' }} aria-hidden>
      {label}
    </li>
  );

  const nobody = view.friends.length === 0 && view.others.length === 0;

  return (
    <div className="grid gap-3" data-community-invite={community.id}>
      <label className="flex items-center gap-2 rounded-card px-3" style={{ backgroundColor: 'var(--color-ios-fill)', color: 'var(--color-ios-ink-2)' }}>
        <Glyph name="magnifyingGlass" size={18} style={{ color: 'var(--color-ios-ink-3)' }} />
        <input
          type="search"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          placeholder={t(language, 'community.invite.search')}
          aria-label={t(language, 'community.invite.search')}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onChange={() => undefined}
          data-community-invite-search
          className="w-0 min-w-0 flex-1 bg-transparent text-body outline-none"
          style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}
        />
      </label>
      <button
        type="button"
        disabled={chosen.size === 0 || !online}
        onClick={submit}
        data-community-invite-submit
        className={`${PRESS_FEEDBACK} rounded-chip px-3 text-body font-bold disabled:opacity-50`}
        style={{ minHeight: 44, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--color-ios-brand)' }}
      >
        {submitLabel}
      </button>
      <ul className="overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        {online ? null : (
          <li role="status" className="px-4 py-2 text-caption" style={{ color: 'var(--color-ios-ink-2)' }} data-community-invite-offline>
            {t(language, 'community.invite.offline')}
          </li>
        )}
        {chosen.size > 0 ? (
          <li className="px-4 pt-3" data-community-invite-chosen>
            <ChosenPeopleChips language={language} chosen={chosen} onToggle={toggle} />
          </li>
        ) : null}
        {view.friends.length > 0 ? heading(t(language, 'community.invite.friends')) : null}
        {view.friends.map(row)}
        {view.others.length > 0 ? heading(t(language, 'community.invite.others')) : null}
        {view.others.map(row)}
        {view.fetching && view.others.length === 0 ? (
          <li role="status" className="px-4 py-4 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
            {t(language, 'community.invite.searching')}
          </li>
        ) : nobody ? (
          <li className="px-4 py-6 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }} data-community-invite-empty>
            {t(language, 'community.invite.empty')}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export default function CommunityInviteScreen() {
  const { community: communityId } = useParams<'/communities/$community/invite'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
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
  const refused = detail.error instanceof ApiError && (detail.error.status === 403 || detail.error.status === 404);
  const parentUrl = href('community', { community: communityId });
  const deps: CommunityActionDeps = { ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine };

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      <header className="flex shrink-0 items-center gap-2 px-2 pt-safe">
        <div className="flex items-center gap-2" style={{ height: COMMUNITIES_HEADER_HEIGHT }}>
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
          <h1 className="grid min-w-0 text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            <span>{translateMembership(language, 'community.invite.title')}</span>
            {community === undefined ? null : (
              <span className="truncate text-caption font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
                {community.name}
              </span>
            )}
          </h1>
        </div>
      </header>
      <main id="contenu" className="flex-1 overflow-y-auto overscroll-contain pb-safe">
        <div className="mx-auto grid max-w-xl gap-4 px-4 pb-24 pt-2">
          {online ? null : <CommunitiesOfflineNotice language={language} scope="community" />}
          {refused ? (
            <CommunityRefused language={language} />
          ) : community === undefined ? null : (
            <CommunityInvitePanel
              community={community}
              deps={deps}
              language={language}
              onClose={() => leaveToOrigin(parentUrl)}
              onDone={(status) => handInviteStatus(community.id, status)}
            />
          )}
        </div>
      </main>
    </div>
  );
}
