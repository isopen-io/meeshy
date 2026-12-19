import { useRef, type CSSProperties, type ReactNode } from 'react';

import { RingedAvatar } from '@/components/peer-avatar';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { MeeshySkeleton, meeshySkeletonLineRatio } from '@/components/kit/meeshy-skeleton';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { ROW_MENU_GLYPHS } from '@/components/glyphs-row-menu';
import { PopOn } from '@/components/toggle-pop';
import type { CommunityMember, CommunityMemberRole, CommunityMemberSectionRole, MemberGestures } from '@/lib/api/community-members';
import { communityAccent } from '@/lib/communities/view';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { useExitMotion } from '@/lib/view/exit-presence';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { Link } from '@/routes/route-table';

/**
 * **LES PIÈCES DE L'ÉCRAN MEMBRES** (#6375) — miroir `CommunityMembersScreen`
 * et `MemberRow` (`packages/MeeshySDK/Sources/MeeshyUI/Community/`) : une
 * section par rôle, titre et compte ; chaque ligne porte l'avatar, le nom et
 * le rôle, coloré comme iOS (administrateur rouge, modérateur indigo, membre
 * gris).
 *
 * Le menu « ⋯ » d'iOS devient ici une DIVULGATION (`aria-expanded`) qui
 * déplie les gestes sous la ligne : chaque geste reste un vrai bouton de 44,
 * atteignable au clavier et nommé, sans couche flottante qu'une liste qui
 * défile couperait. Il n'existe que si un geste existe (`memberGesturesOf`).
 *
 * Le panneau entre et sort en fondu (`useLayerPresence`), la ligne d'un membre
 * retiré se replie avant de partir, et la section qu'il vide avec elle
 * (`useExitMotion`, sous les `ExitPresence` de l'écran) : la liste ne saute
 * plus (#18318, M1).
 *
 * La présence est celle que la passerelle SERT : un point vert pour un membre
 * dit en ligne, rien sinon — jamais un gris d'« hors ligne » sur un avatar.
 */

const INK = SECTION_INK;
const INK_2 = SECTION_INK_2;
const ERROR_INK = 'var(--color-error)';
/** Le panneau descend de sous la ligne qui l'ouvre, sans grandir : il pousse les lignes du dessous, il ne flotte pas. */
const PANEL_SHIFT = { '--layer-shift': '0 -6px', '--layer-scale': '1' } as CSSProperties;
const ROW_SEPARATOR = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';

const SECTION_KEY = {
  creator: 'community.members.section.creator',
  admin: 'community.members.section.admin',
  moderator: 'community.members.section.moderator',
  member: 'community.members.section.member',
} as const;

const ROLE_KEY = {
  admin: 'community.members.role.admin',
  moderator: 'community.members.role.moderator',
  member: 'community.members.role.member',
} as const;

const MAKE_KEY = {
  admin: 'community.members.make.admin',
  moderator: 'community.members.make.moderator',
  member: 'community.members.make.member',
} as const;

const ROLE_GLYPH: Readonly<Record<CommunityMemberSectionRole, ReactNode>> = {
  creator: (
    <span aria-hidden="true" style={{ color: 'var(--color-warning)' }}>
      <GlyphSvg glyph={ROW_MENU_GLYPHS.starFill} size={12} />
    </span>
  ),
  admin: <GlyphSvg glyph={COMMUNITIES_GLYPHS.shieldCheck} size={12} />,
  moderator: <GlyphSvg glyph={COMMUNITIES_GLYPHS.shield} size={12} />,
  member: <Glyph name="user" size={12} />,
};

const ROLE_GESTURE_GLYPH: Readonly<Record<CommunityMemberRole, ReactNode>> = {
  admin: <GlyphSvg glyph={COMMUNITIES_GLYPHS.shieldCheck} size={18} />,
  moderator: <GlyphSvg glyph={COMMUNITIES_GLYPHS.shield} size={18} />,
  member: <Glyph name="user" size={18} />,
};

export function SectionCount({ count, marker }: { readonly count: string; readonly marker: `data-${string}` }) {
  return (
    <span>
      {' · '}
      <PopOn value={count} className="inline-block">
        <span {...{ [marker]: '' }} className="tabular-nums">
          {count}
        </span>
      </PopOn>
    </span>
  );
}

export function MemberSection({
  language,
  role,
  count,
  children,
}: {
  readonly language: InterfaceLanguage;
  readonly role: CommunityMemberSectionRole;
  readonly count: number;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useExitMotion(ref);
  return (
    <div ref={ref} data-community-member-section-host={role}>
      <GroupedSection
        id={`community-members-${role}`}
        title={translateMembership(language, SECTION_KEY[role])}
        trail={<SectionCount count={new Intl.NumberFormat(language).format(count)} marker="data-community-member-section-count" />}
        icon={ROLE_GLYPH[role]}
      >
        <ul data-community-member-section={role}>{children}</ul>
      </GroupedSection>
    </div>
  );
}

export type RowFailure = { readonly text: string; readonly urgent: boolean };

export function RowFailureNote({ failure }: { readonly failure: RowFailure | null | undefined }) {
  const presence = useLayerPresence(failure ?? null);
  const shown = presence.value;
  if (shown === null) return null;
  return (
    <p
      role={shown.urgent ? 'alert' : 'status'}
      data-community-members-failure={shown.urgent ? 'error' : 'offline'}
      className="px-3.5 pb-3 text-center text-caption"
      {...layerMotion(presence.leaving, { ...INFORM_FADE, color: shown.urgent ? ERROR_INK : INK_2 })}
    >
      {shown.text}
    </p>
  );
}

export function MemberRow({
  language,
  member,
  isViewer,
  gestures,
  expanded,
  pending,
  onToggle,
  onRole,
  onRemove,
  first,
  failure,
}: {
  readonly language: InterfaceLanguage;
  readonly member: CommunityMember;
  readonly isViewer: boolean;
  readonly gestures: MemberGestures;
  readonly expanded: boolean;
  readonly pending: boolean;
  readonly onToggle: () => void;
  readonly onRole: (role: CommunityMemberRole) => void;
  readonly onRemove: () => void;
  readonly first: boolean;
  readonly failure?: RowFailure | null;
}) {
  const manageable = gestures.canRemove || gestures.roles.length > 0;
  const panelId = `community-member-${member.id}-gestures`;
  const panel = useLayerPresence(manageable && expanded ? true : null);
  const ref = useRef<HTMLLIElement>(null);
  useExitMotion(ref);
  return (
    <li ref={ref} data-community-member={member.userId} data-row={member.id} style={first ? undefined : { borderTop: ROW_SEPARATOR }}>
      <div className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 60 }}>
        <span aria-hidden="true" className="shrink-0">
          <RingedAvatar
            ringRef={member.ring ?? null}
            initials={initialsOf(member.name)}
            color={communityAccent(member.name)}
            size={40}
            {...(member.avatar === null ? {} : { src: member.avatar })}
            {...(member.online ? { presence: 'online' as const } : {})}
          />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-body font-semibold" style={{ color: INK }}>
            {member.name}
            {isViewer ? <span style={{ color: INK_2 }}>{` · ${translateMembership(language, 'community.members.you')}`}</span> : null}
          </span>
          <span
            data-community-member-role={member.role}
            className="sr-only"
          >
            {translateMembership(language, ROLE_KEY[member.role])}
          </span>
        </span>
        {manageable ? (
          <button
            type="button"
            data-community-member-manage
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={translateMembership(language, 'community.members.manage', { name: member.name })}
            disabled={pending}
            onClick={onToggle}
            className={`${PRESS_FEEDBACK} grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2`}
            style={{ color: INK_2, opacity: pending ? 0.55 : 1 }}
          >
            <Glyph name="dotsThreeVertical" size={20} />
          </button>
        ) : null}
      </div>
      {panel.value === null ? null : (
        <div id={panelId} data-community-member-gestures className="grid gap-1 px-3.5 pb-3" {...layerMotion(panel.leaving, PANEL_SHIFT)}>
          {gestures.roles.map((role) => (
            <button
              key={role}
              type="button"
              data-community-member-make={role}
              disabled={pending}
              onClick={() => onRole(role)}
              className={`${PRESS_FEEDBACK} flex min-h-11 w-full items-center gap-3 rounded-chip px-3 text-start text-body font-medium focus-visible:outline-2 focus-visible:-outline-offset-2`}
              style={{ color: INK, backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 10%, transparent)' }}
            >
              {ROLE_GESTURE_GLYPH[role]}
              {translateMembership(language, MAKE_KEY[role])}
            </button>
          ))}
          {gestures.canRemove ? (
            <button
              type="button"
              data-community-member-remove
              disabled={pending}
              onClick={onRemove}
              className={`${PRESS_FEEDBACK} flex min-h-11 w-full items-center gap-3 rounded-chip px-3 text-start text-body font-medium focus-visible:outline-2 focus-visible:-outline-offset-2`}
              style={{ color: ERROR_INK, backgroundColor: 'color-mix(in srgb, var(--color-error) 10%, transparent)' }}
            >
              <GlyphSvg glyph={ROW_MENU_GLYPHS.signOut} size={18} className="rtl:-scale-x-100" />
              {translateMembership(language, 'community.members.remove')}
            </button>
          ) : null}
        </div>
      )}
      <RowFailureNote failure={failure} />
    </li>
  );
}

export function MembersSkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-community-members-skeleton aria-busy="true" aria-label={translateMembership(language, 'community.members.loading')} className="grid">
      {Array.from({ length: 4 }, (_, index) => (
        <span key={index} className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 60 }}>
          <MeeshySkeleton shape={{ kind: 'circle', diameter: 40 }} />
          <span className="min-w-0 flex-1">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: meeshySkeletonLineRatio(index) }} />
          </span>
        </span>
      ))}
    </div>
  );
}

export function MembersEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-community-members-empty className="grid justify-items-center gap-3 px-3.5 py-6 text-center">
      <p className="text-caption" style={{ color: INK_2 }}>
        {translateMembership(language, 'community.members.empty')}
      </p>
    </div>
  );
}

/** « Inviter » en action principale de l'en-tête (miroir `person.badge.plus` de `CommunityMembersScreen`). */
export function MembersInviteAction({ language, communityId }: { readonly language: InterfaceLanguage; readonly communityId: string }) {
  return (
    <Link
      to="communityInvite"
      params={{ community: communityId }}
      aria-label={translateMembership(language, 'community.invite.open')}
      data-community-members-invite
      className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} ms-auto focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
    >
      <ChromeActionDisc>
        <Glyph name="userPlus" size={18} />
      </ChromeActionDisc>
    </Link>
  );
}

export function MembersLoadError({ language, onRetry }: { readonly language: InterfaceLanguage; readonly onRetry: () => void }) {
  return (
    <div role="alert" data-community-members-error className="grid justify-items-center gap-3 px-6 py-6 text-center">
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translateMembership(language, 'community.members.error')}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className={`${PRESS_FEEDBACK} grid place-items-center rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ minHeight: 44, backgroundColor: 'var(--ios-indigo-600)', color: 'var(--color-ios-on-brand)' }}
      >
        {translateMembership(language, 'community.members.retry')}
      </button>
    </div>
  );
}
