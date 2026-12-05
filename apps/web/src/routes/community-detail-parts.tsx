import type { ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import type { CommunitySummary } from '@/lib/api/communities';
import { translateMembership, type CommunityMembershipCatalogKey } from '@/lib/i18n-community-membership-catalog';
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
 */

const BRAND = 'var(--color-ios-brand)';
const TILE_CLASS = `grid content-center justify-items-center gap-1 rounded-card px-1.5 py-2 text-center focus-visible:outline-2 focus-visible:outline-offset-2`;
const TILE_STYLE = { ...SECTION_CARD_STYLE, minHeight: 64, color: SECTION_INK, outlineColor: BRAND } as const;

function TileFace({ icon, label }: { readonly icon: ReactNode; readonly label: string }) {
  return (
    <>
      <span aria-hidden="true" style={{ color: BRAND }}>
        {icon}
      </span>
      <span className="line-clamp-2 text-caption font-semibold leading-tight">{label}</span>
    </>
  );
}

export function CommunityActionTiles({
  language,
  communityId,
  onInvite,
  onAddConversation,
  canEditSettings,
}: {
  readonly language: InterfaceLanguage;
  readonly communityId: string;
  readonly onInvite: (() => void) | null;
  readonly onAddConversation: (() => void) | null;
  readonly canEditSettings: boolean;
}) {
  const t = (key: CommunityMembershipCatalogKey) => translateMembership(language, key);
  return (
    <div data-community-tiles className="grid auto-cols-fr grid-flow-col gap-3">
      <Link to="communityMembers" params={{ community: communityId }} data-community-tile="members" data-community-members-link className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={TILE_STYLE}>
        <TileFace icon={<Glyph name="users" size={20} />} label={t('community.members.open')} />
      </Link>
      {onInvite === null ? null : (
        <button type="button" onClick={onInvite} data-community-tile="invite" data-community-invite-open className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={TILE_STYLE}>
          <TileFace icon={<Glyph name="userPlus" size={20} />} label={t('community.invite.open')} />
        </button>
      )}
      {onAddConversation === null ? null : (
        <button type="button" onClick={onAddConversation} data-community-tile="add-conversation" data-community-add-conversation-open className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={TILE_STYLE}>
          <TileFace icon={<GlyphSvg glyph={COMMUNITIES_GLYPHS.chatsCircle} size={20} />} label={t('community.conversations.add')} />
        </button>
      )}
      {canEditSettings ? (
        <Link to="communitySettings" params={{ community: communityId }} data-community-tile="settings" data-community-settings-link className={`${PRESS_FEEDBACK} ${TILE_CLASS}`} style={TILE_STYLE}>
          <TileFace icon={<Glyph name="key" size={20} />} label={t('community.settings.open')} />
        </Link>
      ) : null}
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
        <span {...{ [marker]: '' }} className="text-body font-bold tabular-nums" style={{ color: SECTION_INK }}>
          {value}
        </span>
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
        <span aria-hidden="true" className="my-3 w-px" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 30%, transparent)' }} />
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
