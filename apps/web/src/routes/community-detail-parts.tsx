import type { CSSProperties, ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { PopOn } from '@/components/toggle-pop';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import type { CommunitySummary } from '@/lib/api/communities';
import type { MembershipAction } from '@/lib/communities/view';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { CommunityOnline } from '@/routes/communities-parts';
import { Link } from '@/routes/route-table';

/**
 * **LES GESTES ET LES COMPTES DU DÉTAIL** (#21932) — miroir de
 * `CommunityDetailScreen.actionsSection` et de sa carte de compteurs : UNE
 * rangée de tuiles icône + libellé (Membres · Inviter · Ajouter une
 * conversation · Réglages, chacune offerte à qui la passerelle l'accepte) au
 * lieu de trois cartes empilées qui repoussaient les conversations sous la
 * ligne de flottaison ; puis Membres | Conversations et « N en ligne ». Le
 * nombre de membres ne se dit qu'ici.
 *
 * Le geste d'adhésion d'un non-membre vit DANS la rangée, à droite de
 * « Membres », comme `joinAction` d'iOS : Rejoindre ou Demander, puis les
 * tuiles d'état « Demande envoyée » et « Demande refusée ».
 */

export type TileMembership = {
  readonly action: MembershipAction;
  readonly pending: 'join' | 'leave' | null;
  readonly online: boolean;
  readonly onJoin: () => void;
};

const BRAND = 'var(--color-ios-brand)';
const TILE_CLASS = `grid content-center justify-items-center gap-1 rounded-card px-1 py-2 text-center focus-visible:outline-2 focus-visible:outline-offset-2`;
const TILE_STYLE = { ...SECTION_CARD_STYLE, minHeight: 64, color: SECTION_INK, outlineColor: BRAND, containerType: 'inline-size' } as const;
const TILE_LABEL_STYLE = { fontSize: 'clamp(9px, calc(100cqi / (var(--tile-chars) * 0.66)), var(--text-caption))' } as const;
const TILE_MIN_CHARS = 5;

const tileStyle = (label: string, extra: CSSProperties = {}): CSSProperties => {
  const chars = Math.max([...label].length, TILE_MIN_CHARS);
  return { ...TILE_STYLE, flexGrow: chars, flexBasis: 0, minWidth: 0, '--tile-chars': String(chars), ...extra } as CSSProperties;
};

function TileFace({ icon, label }: { readonly icon: ReactNode; readonly label: string }) {
  return (
    <>
      <span aria-hidden="true" className="grid h-5 place-items-center" style={{ color: BRAND }}>
        {icon}
      </span>
      <span className="max-w-full overflow-hidden whitespace-nowrap font-semibold leading-tight" style={TILE_LABEL_STYLE}>
        {label}
      </span>
    </>
  );
}

function AddConversationGlyph() {
  return (
    <span className="relative block" style={{ width: 20, height: 20 }}>
      <GlyphSvg glyph={COMMUNITIES_GLYPHS.chatCircle} size={20} />
      <span data-tile-glyph-badge className="absolute grid place-items-center rounded-full" style={{ backgroundColor: SECTION_CARD_STYLE.backgroundColor, width: 12, height: 12, insetInlineEnd: -3, bottom: -2 }}>
        <GlyphSvg glyph={COMMUNITIES_GLYPHS.plusCircle} size={10} />
      </span>
    </span>
  );
}

export function CommunityActionTiles({
  language,
  communityId,
  canInvite,
  onAddConversation,
  canEditSettings,
  membership,
}: {
  readonly language: InterfaceLanguage;
  readonly communityId: string;
  readonly canInvite: boolean;
  readonly onAddConversation: (() => void) | null;
  readonly canEditSettings: boolean;
  readonly membership?: TileMembership;
}) {
  const labels = {
    members: translateMembership(language, 'community.members.open'),
    invite: translateMembership(language, 'community.invite.open'),
    addConversation: translateMembership(language, 'community.conversations.add.short'),
    settings: translateMembership(language, 'community.settings.open'),
  };
  return (
    <div data-community-tiles className="flex gap-2">
      <Link to="communityMembers" params={{ community: communityId }} data-community-tile="members" data-community-members-link className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={tileStyle(labels.members)}>
        <TileFace icon={<Glyph name="users" size={20} />} label={labels.members} />
      </Link>
      {membership === undefined ? null : <MembershipTile language={language} membership={membership} />}
      {canInvite ? (
        <Link to="communityInvite" params={{ community: communityId }} data-community-tile="invite" data-community-invite-open className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={tileStyle(labels.invite)}>
          <TileFace icon={<Glyph name="userPlus" size={20} />} label={labels.invite} />
        </Link>
      ) : null}
      {onAddConversation === null ? null : (
        <button
          type="button"
          onClick={onAddConversation}
          aria-label={translateMembership(language, 'community.conversations.add')}
          data-community-tile="add-conversation"
          data-community-add-conversation-open
          className={`${PRESS_FEEDBACK} ${TILE_CLASS}`}
          style={tileStyle(labels.addConversation)}
        >
          <TileFace icon={<AddConversationGlyph />} label={labels.addConversation} />
        </button>
      )}
      {canEditSettings ? (
        <Link to="communitySettings" params={{ community: communityId }} data-community-tile="settings" data-community-settings-link className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={tileStyle(labels.settings)}>
          <TileFace icon={<Glyph name="key" size={20} />} label={labels.settings} />
        </Link>
      ) : null}
    </div>
  );
}

function MembershipTile({ language, membership }: { readonly language: InterfaceLanguage; readonly membership: TileMembership }) {
  const { action, pending, online, onJoin } = membership;
  if (action === 'join' || action === 'request') {
    const joining = pending === 'join';
    const inert = pending !== null || !online;
    const label = translateMembership(language, action === 'join' ? 'community.membership.join' : 'community.membership.request');
    return (
      <button
        type="button"
        onClick={onJoin}
        disabled={inert}
        aria-disabled={inert}
        aria-busy={joining}
        data-community-tile="join"
        data-community-join
        className={`${PRESS_FEEDBACK} ${TILE_CLASS}`}
        style={tileStyle(label, { opacity: inert ? 0.55 : 1 })}
      >
        <TileFace icon={<GlyphSvg glyph={COMMUNITIES_GLYPHS.plusCircle} size={20} />} label={label} />
      </button>
    );
  }
  if (action !== 'requested' && action !== 'declined') return null;
  const marker = action === 'requested' ? { 'data-community-join-requested': '' } : { 'data-community-join-declined': '' };
  const label = translateMembership(language, action === 'requested' ? 'community.membership.requested' : 'community.membership.declined');
  return (
    <div role="status" data-community-tile={action} {...marker} className={TILE_CLASS} style={tileStyle(label, { color: SECTION_INK_2 })}>
      <TileFace icon={<GlyphSvg glyph={action === 'requested' ? COMMUNITIES_GLYPHS.clock : COMMUNITIES_GLYPHS.xCircle} size={20} />} label={label} />
    </div>
  );
}

function Stat({ icon, value, label, marker }: { readonly icon: ReactNode; readonly value: string; readonly label: string; readonly marker: `data-${string}` }) {
  return (
    <div className="grid flex-1 justify-items-center gap-0.5 py-3">
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" style={{ color: BRAND }}>
          {icon}
        </span>
        <PopOn value={value} className="inline-block">
          <span {...{ [marker]: '' }} className="text-body font-bold tabular-nums" style={{ color: SECTION_INK }}>
            {value}
          </span>
        </PopOn>
      </span>
      <span className="text-chip" style={{ color: SECTION_INK_2 }}>
        {label}
      </span>
    </div>
  );
}

export function CommunityStats({ language, community }: { readonly language: InterfaceLanguage; readonly community: CommunitySummary }) {
  const count = (value: number) => new Intl.NumberFormat(language).format(value);
  return (
    <div data-community-stats className="grid rounded-card px-3.5" style={SECTION_CARD_STYLE}>
      <div className="flex items-stretch">
        <Stat icon={<Glyph name="users" size={16} />} value={count(community.memberCount)} label={translateMembership(language, 'community.members.open')} marker="data-community-members-count" />
        <span aria-hidden="true" className="my-2.5 w-px" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 30%, transparent)' }} />
        <Stat
          icon={<GlyphSvg glyph={COMMUNITIES_GLYPHS.chatCircle} size={16} />}
          value={count(community.conversationCount)}
          label={translateMembership(language, 'community.posts.tab.channels')}
          marker="data-community-conversations-count"
        />
      </div>
      {community.onlineMemberCount === undefined || community.onlineMemberCount === null || community.onlineMemberCount <= 0 ? null : (
        <div className="flex justify-center pb-3">
          <CommunityOnline language={language} count={community.onlineMemberCount} />
        </div>
      )}
    </div>
  );
}

/**
 * **« PLUS », EN HAUT À DROITE DU DÉTAIL** (#21975) — le pendant du chevron
 * de retour, sur le verre de la bannière, comme le menu « … » d'Android
 * (#21976) et d'iOS. Il n'est monté que s'il mène quelque part : aujourd'hui
 * « Signaler la communauté », offert à tout lecteur sauf le créateur (loi 4).
 */
export function CommunityMoreButton({ language, onOpen }: { readonly language: InterfaceLanguage; readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={translate(language, 'action.more')}
      aria-haspopup="dialog"
      data-community-more
      className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ outlineColor: BRAND }}
    >
      <MeeshyGlassButtonFace glyph={<GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={18} />} size={44} tone="deep" />
    </button>
  );
}
