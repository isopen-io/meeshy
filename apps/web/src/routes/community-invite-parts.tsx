import type { InfiniteData } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { Glyph } from '@/components/glyph';
import { PeerAvatar } from '@/components/peer-avatar';
import type { CommunitySummary } from '@/lib/api/communities';
import type { CommunityActionDeps } from '@/lib/api/community-actions';
import { performInviteMembers } from '@/lib/api/community-invite';
import { communityMembersQueryKey, type CommunityMemberPage } from '@/lib/api/community-members';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { inviteStatusOf } from '@/lib/communities/invite-status';
import { usePeopleCandidates, type PeopleCandidates } from '@/lib/communities/use-people-candidates';
import { communityAccent } from '@/lib/communities/view';
import { translateMembership as t } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { initialsOf } from '@/lib/view/conversation';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { ChosenPeopleChips } from '@/routes/community-new-members';

/**
 * **LE CHOIX DES PERSONNES À INVITER, PARTAGÉ** (#6376, #18318 N5) — un seul
 * état et une seule liste pour les deux hôtes de l'invitation : l'ÉCRAN poussé
 * depuis le détail (`community-invite-screen.tsx`, miroir de la route iOS
 * `CommunityInviteView`) et la FEUILLE ouverte depuis les Membres
 * (`community-invite.tsx`, miroir de la feuille de `CommunityMembersView`).
 *
 * Les AMIS d'abord, servis par le cache persisté avant toute frappe, puis la
 * recherche de personnes dès deux lettres. Une personne déjà membre — connue
 * du cache de la liste des membres — est dite « Déjà membre » et ne se choisit
 * pas. La présence est celle du magasin de présence : rien d'inventé.
 */

const ROW_MIN_HEIGHT = 56;

type MembersData = InfiniteData<CommunityMemberPage, number>;

export type InviteChoice = {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly chosen: ReadonlyMap<string, PersonSummary>;
  readonly toggle: (person: PersonSummary) => void;
  readonly view: PeopleCandidates;
  readonly memberIds: ReadonlySet<string>;
  readonly online: boolean;
  readonly canSubmit: boolean;
  readonly submitLabel: string;
  /** Lance l'invitation (optimiste) et rend la phrase du bilan, dans la langue du lecteur. */
  readonly invite: () => Promise<string> | null;
};

export function useInviteChoice({
  community,
  deps,
  language,
}: {
  readonly community: CommunitySummary;
  readonly deps: CommunityActionDeps;
  readonly language: InterfaceLanguage;
}): InviteChoice {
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

  const canSubmit = chosen.size > 0 && online;
  const invite = () =>
    canSubmit ? performInviteMembers({ community, people: [...chosen.values()], deps }).then((outcome) => inviteStatusOf(language, outcome)) : null;

  const submitLabel =
    chosen.size === 0
      ? t(language, 'community.invite.submit.none')
      : chosen.size === 1
        ? t(language, 'community.invite.submit.one')
        : t(language, 'community.invite.submit.other', { count: String(chosen.size) });

  return { query, setQuery, chosen, toggle, view, memberIds, online, canSubmit, submitLabel, invite };
}

export function InviteSubmitButton({ choice, onSubmit }: { readonly choice: InviteChoice; readonly onSubmit: () => void }) {
  return (
    <button
      type="button"
      disabled={!choice.canSubmit}
      onClick={onSubmit}
      data-community-invite-submit
      className={`${PRESS_FEEDBACK} shrink-0 rounded-chip px-3 text-body font-bold disabled:opacity-50`}
      style={{ minHeight: 44, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--color-ios-brand)' }}
    >
      {choice.submitLabel}
    </button>
  );
}

/** Les lignes `<li>` de la liste : à poser dans un `<ul>` de l'hôte. */
export function InviteCandidates({ choice, language }: { readonly choice: InviteChoice; readonly language: InterfaceLanguage }) {
  const { chosen, toggle, view, memberIds } = choice;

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
    <>
      {choice.online ? null : (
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
    </>
  );
}
