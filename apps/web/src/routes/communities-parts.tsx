import type { ReactNode } from 'react';
import { entityBannerAvatarOverlap, entityBannerBox } from '@/lib/view/entity-banner';

import { Avatar, avatarPhotoEvents } from '@/components/avatar';
import { ConversationAvatar, PeekSpoken } from '@/components/conversation-avatar';
import '@/styles/avatar.css';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { COMMUNITIES_GLYPHS, type CommunitiesGlyphName } from '@/components/glyphs-communities';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoNoted } from '@/components/info-hint';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { MeeshySkeleton, meeshySkeletonLineRatio } from '@/components/kit/meeshy-skeleton';
import { IosSwitch } from '@/components/ios-switch';
import type { CommunityConversation, CommunityDraft, CommunitySummary } from '@/lib/api/communities';
import { attachmentSrc } from '@/lib/api/media-url';
import { communityCardBlurb } from '@/lib/communities/card-blurb';
import { communityAccent, compactCount, conversationTitleOf } from '@/lib/communities/view';
import { initialsOf } from '@/lib/view/conversation';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';
import { returnToOrigin } from '@/lib/view/header-back';
import { Link } from '@/routes/route-table';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

/**
 * **LES PIÈCES DES ÉCRANS DE COMMUNAUTÉ** (#6364) — miroir de
 * `CommunityListView.swift` (en-tête, recherche, grille de cartes, état vide),
 * `CommunityDetailView.swift` (bannière, avatar, confidentialité, compteurs,
 * conversations) et `CommunityCreateView.swift` (aperçu, confidentialité).
 *
 * Chaque pièce est PURE (primitives en props, aucun magasin global) :
 * `routes/communities.test.tsx` les rend sans DOM ni TanStack Query, et les
 * trois écrans ne font que les composer.
 *
 * **Les textes blancs sur une bannière** tiennent AA quelle que soit la teinte
 * de la communauté : le repli de bannière est la teinte ASSOMBRIE (80 % puis
 * 40 % de la couleur, le reste en noir) et un voile descend sous le texte. iOS
 * pose la teinte à 80 % puis 40 % d'OPACITÉ, si bien qu'un nom blanc sur une
 * communauté jaune y descend sous 2:1 ; `scripts/check-communities.mjs` mesure
 * le pixel le plus clair sous chaque texte.
 */

export const COMMUNITIES_HEADER_HEIGHT = 64;
export const COMMUNITIES_SEARCH_HEIGHT = 56;
/** Au repos, la première carte commence sous les disques flottants (`floating-corridor.ts`). */
export const COMMUNITIES_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - COMMUNITIES_HEADER_HEIGHT - COMMUNITIES_SEARCH_HEIGHT;
export const COMMUNITY_CARD_HEIGHT = 180;
/** L'empreinte de l'avatar d'une communauté, qui mord sur sa bannière. */
export const ENTITY_AVATAR_SIDE = 72;

const INK = SECTION_INK;
const INK_2 = SECTION_INK_2;
const CARD_STYLE = SECTION_CARD_STYLE;
const BRAND = 'var(--color-ios-brand)';
const BRAND_BUTTON_STYLE = {
  backgroundColor: 'var(--ios-indigo-600)',
  backgroundImage: 'linear-gradient(90deg, var(--ios-indigo-600), color-mix(in srgb, var(--ios-indigo-600) 78%, var(--color-media-backdrop)))',
  color: 'var(--color-ios-on-brand)',
  outlineColor: BRAND,
} as const;
const CARD_SCRIM = 'linear-gradient(to bottom, transparent 30%, var(--color-scrim-strong))';

export const bannerBackground = (accent: string): string =>
  `linear-gradient(135deg, color-mix(in srgb, ${accent} 80%, var(--color-media-backdrop)), color-mix(in srgb, ${accent} 40%, var(--color-media-backdrop)))`;

export function ScreenGlyph({ name, size }: { readonly name: CommunitiesGlyphName; readonly size: number }) {
  return <GlyphSvg glyph={COMMUNITIES_GLYPHS[name]} size={size} {...(name === 'caretRight' ? { className: 'rtl:-scale-x-100' } : {})} />;
}

const membersLabel = (language: InterfaceLanguage, count: number): string =>
  translate(language, count === 1 ? 'community.members.one' : 'community.members.other', { count: compactCount(count, language) });

const conversationsLabel = (language: InterfaceLanguage, count: number): string =>
  translate(language, count === 1 ? 'community.conversations.one' : 'community.conversations.other', { count: compactCount(count, language) });

const privacyKey = (isPrivate: boolean) => (isPrivate ? 'community.privacy.private' : 'community.privacy.public');

function PrivacyGlyph({ isPrivate, size }: { readonly isPrivate: boolean; readonly size: number }) {
  return isPrivate ? <Glyph name="lock" size={size} /> : <ScreenGlyph name="globe" size={size} />;
}

export function BackLink({
  to,
  label,
  overMedia = false,
}: {
  readonly to: 'list' | 'communities';
  readonly label: string;
  readonly overMedia?: boolean;
}) {
  return (
    <Link
      to={to}
      replace
      onClick={returnToOrigin}
      aria-label={label}
      data-community-back
      className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={overMedia ? { outlineColor: BRAND } : { color: BRAND, outlineColor: BRAND }}
    >
      {overMedia ? (
        <MeeshyGlassButtonFace glyph={<Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />} size={44} tone="deep" />
      ) : (
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      )}
    </Link>
  );
}

export function CommunitiesHeader({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: COMMUNITIES_HEADER_HEIGHT }}>
      <BackLink to="list" label={translate(language, 'pending.back')} />
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'root.menu.communities')}
      </h1>
      <Link
        to="communityNew"
        aria-label={translate(language, 'community.list.create.accessibilityLabel')}
        data-community-create
        className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        <ChromeActionDisc>
          <ScreenGlyph name="plusCircle" size={20} />
        </ChromeActionDisc>
      </Link>
    </header>
  );
}

export function CommunityBanner({ accent, banner }: { readonly accent: string; readonly banner: string | null }) {
  return (
    <>
      <span aria-hidden="true" className="absolute inset-0" style={{ background: bannerBackground(accent) }} />
      {banner === null ? null : (
        <img
          /* Une RÉFÉRENCE de média, jamais une adresse (#6388) — cf. `media-url.ts`. */
          src={attachmentSrc(banner)}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
        />
      )}
    </>
  );
}

function Count({ icon, value, label }: { readonly icon: ReactNode; readonly value: string; readonly label: string }) {
  return (
    <span className="flex items-center">
      <span aria-hidden="true" className="flex items-center gap-1">
        {icon}
        {value}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

const COMMUNITY_CARD_PRESS_FEEDBACK = 'group transition-transform active:scale-[0.95] motion-reduce:active:scale-100 motion-reduce:active:opacity-80';
const COMMUNITY_MEDALLION_PRESS = 'transition-transform group-active:-rotate-[8deg] motion-reduce:group-active:rotate-0';
const SPRING_TRANSITION = { transitionDuration: 'var(--motion-morph-duration)', transitionTimingFunction: 'var(--motion-morph)' } as const;

/** Miroir `VibrantCommunityCard` — la carte entière est le LIEN vers le détail. */
export function CommunityCard({ language, community }: { readonly language: InterfaceLanguage; readonly community: CommunitySummary }) {
  const accent = communityAccent(community.name);
  const blurb = communityCardBlurb(community.description ?? '');
  return (
    <Link
      to="community"
      params={{ community: community.id }}
      data-community-card={community.id}
      className={`${COMMUNITY_CARD_PRESS_FEEDBACK} relative block overflow-hidden rounded-hero focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ ...SPRING_TRANSITION, height: COMMUNITY_CARD_HEIGHT, outlineColor: BRAND, boxShadow: `0 4px 8px color-mix(in srgb, ${accent} 30%, transparent)` }}
    >
      <CommunityBanner accent={accent} banner={community.banner} />
      <span aria-hidden="true" className="absolute inset-0" style={{ background: CARD_SCRIM }} />
      <span
        data-community-privacy
        className="absolute start-2.5 top-2.5 flex items-center rounded-chip px-1.5 py-1"
        style={{ backgroundColor: 'var(--color-scrim-soft)', color: 'var(--color-on-media-2)' }}
      >
        <PrivacyGlyph isPrivate={community.isPrivate} size={10} />
        <span className="sr-only">{translate(language, privacyKey(community.isPrivate))}</span>
      </span>
      <span
        aria-hidden="true"
        className={`${COMMUNITY_MEDALLION_PRESS} absolute end-2.5 top-2.5 block rounded-full`}
        style={{ ...SPRING_TRANSITION, boxShadow: '0 0 0 2px var(--color-on-media-2), 0 2px 4px var(--color-scrim-soft)' }}
      >
        <Avatar initials={initialsOf(community.name)} color={accent} size={44} {...(community.avatar === null ? {} : { src: community.avatar })} />
      </span>
      <span className="absolute inset-x-0 bottom-0 grid gap-0.5 p-3">
        <span data-community-name className="line-clamp-2 text-secondary leading-tight font-bold" style={{ color: 'var(--color-on-media)' }}>
          {community.name}
        </span>
        {blurb === '' ? null : (
          <span data-community-description className="line-clamp-2 text-chip leading-snug" style={{ color: 'var(--color-on-media-2)' }}>
            {blurb}
          </span>
        )}
        <span data-community-counts className="flex items-center gap-2 text-chip font-semibold" style={{ color: 'var(--color-on-media)' }}>
          <Count icon={<Glyph name="users" size={11} />} value={compactCount(community.memberCount, language)} label={membersLabel(language, community.memberCount)} />
          <Count
            icon={<ScreenGlyph name="chatCircle" size={11} />}
            value={compactCount(community.conversationCount, language)}
            label={conversationsLabel(language, community.conversationCount)}
          />
        </span>
      </span>
    </Link>
  );
}

export function CommunityGridSkeleton({ language, count = 4 }: { readonly language: InterfaceLanguage; readonly count?: number }) {
  return (
    <div data-community-skeleton aria-busy="true" aria-label={translate(language, 'community.list.loading')} className="grid grid-cols-2 gap-3.5">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className="block" style={{ height: COMMUNITY_CARD_HEIGHT }}>
          <MeeshySkeleton shape={{ kind: 'card', aspect: 1, radius: 20 }} className="h-full" />
        </span>
      ))}
    </div>
  );
}

/** Miroir `CommunityListView.emptyState` — nommer, promettre, offrir le geste. */
export function CommunitiesEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-community-empty className="grid justify-items-center gap-4 px-6 py-10 text-center">
      <span aria-hidden="true" style={{ color: BRAND }}>
        <ScreenGlyph name="usersThree" size={48} />
      </span>
      <p className="text-thread font-bold" style={{ color: INK }}>
        {translate(language, 'community.list.empty.title')}
      </p>
      <Link
        to="communityNew"
        data-community-empty-create
        className={`${PRESS_FEEDBACK} flex items-center gap-1.5 rounded-chip px-6 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ ...BRAND_BUTTON_STYLE, minHeight: 44 }}
      >
        <ScreenGlyph name="plusCircle" size={18} />
        {translate(language, 'community.list.create.accessibilityLabel')}
      </Link>
    </div>
  );
}

export function CommunitiesSearchEmpty({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  return (
    <p data-community-search-empty role="status" className="px-6 py-10 text-center text-body" style={{ color: INK_2 }}>
      {translate(language, 'community.list.search.empty', { query })}
    </p>
  );
}

export function CommunitiesLoadError({
  language,
  title,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly title: Extract<InterfaceCatalogKey, 'community.error.title' | 'community.detail.error.title'>;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" data-community-error className="grid justify-items-center gap-3 rounded-card px-6 py-8 text-center" style={CARD_STYLE}>
      <span style={{ color: 'var(--color-error)' }}>
        <Glyph name="warningCircle" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, title)}
      </p>
      <p className="text-caption" style={{ color: INK_2 }}>
        {translate(language, 'community.error.body')}
      </p>
      <button
        type="button"
        data-community-retry
        onClick={onRetry}
        className={`${PRESS_FEEDBACK} grid place-items-center rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ ...BRAND_BUTTON_STYLE, minHeight: 44 }}
      >
        {translate(language, 'community.retry')}
      </button>
    </div>
  );
}

export function CommunitiesOfflineNotice({ language, scope = 'list' }: { readonly language: InterfaceLanguage; readonly scope?: 'list' | 'community' }) {
  return (
    <div role="status" data-community-offline className="flex items-start gap-3 rounded-card px-3.5 py-3" style={CARD_STYLE}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: 'var(--color-warning)' }}>
        <Glyph name="warningCircle" size={18} />
      </span>
      <span className="grid gap-0.5">
        <span className="text-body font-semibold" style={{ color: INK }}>
          {translate(language, 'community.offline.title')}
        </span>
        {scope === 'list' ? (
          <span className="text-caption" style={{ color: INK_2 }}>
            {translate(language, 'community.offline.body')}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * **UN SEUL VISAGE** (#12571) — la photo de la communauté REMPLACE ses
 * initiales, elle ne les recouvre pas : l'`<img>` précède le nœud d'initiales et
 * porte les événements d'`Avatar` (`avatarPhotoEvents`), donc la règle de frère
 * d'`avatar.css` masque le placeholder (et son fond d'accent) dès qu'elle
 * charge. `key` : une nouvelle adresse repart d'une `<img>` neuve, jamais du
 * `display:none` d'un échec précédent.
 */
export function EntityAvatar({ name, avatar, accent }: { readonly name: string; readonly avatar: string | null; readonly accent: string }) {
  const src = avatar === null ? undefined : attachmentSrc(avatar);
  return (
    <span
      aria-hidden="true"
      className="relative block shrink-0 overflow-hidden font-bold"
      style={{ width: ENTITY_AVATAR_SIDE, height: ENTITY_AVATAR_SIDE, borderRadius: 18, boxShadow: '0 0 0 3px var(--color-ios-card)' }}
    >
      {src === undefined ? null : (
        <img
          key={src}
          /* Idem la bannière : la clé (ou l'adresse héritée) passe par la route de flux (#6388). */
          src={src}
          alt=""
          className="absolute inset-0 size-full object-cover"
          {...avatarPhotoEvents}
        />
      )}
      <span
        data-avatar-initials=""
        className="grid size-full place-items-center"
        style={{ background: bannerBackground(accent), color: 'var(--color-on-media)', fontSize: 27 }}
      >
        {initialsOf(name)}
      </span>
    </span>
  );
}

/** Miroir `CommunityDetailView.headerSection` — bannière, avatar qui la chevauche, nom, description, confidentialité. */
export function CommunityHero({ language, community }: { readonly language: InterfaceLanguage; readonly community: CommunitySummary }) {
  const accent = communityAccent(community.name);
  return (
    <div data-community-hero>
      <div className="relative overflow-hidden" style={entityBannerBox('card')}>
        <CommunityBanner accent={accent} banner={community.banner} />
        <span aria-hidden="true" className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, var(--color-scrim-soft), transparent 40%, var(--color-scrim-soft))' }} />
      </div>
      <div className="mx-auto max-w-xl px-4">
        <div style={{ marginTop: -entityBannerAvatarOverlap(ENTITY_AVATAR_SIDE) }}>
          <EntityAvatar name={community.name} avatar={community.avatar} accent={accent} />
        </div>
        <div className="mt-3 flex items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-1.5">
            <h1 data-community-title className="break-words text-thread font-bold" style={{ color: INK }}>
              {community.name}
            </h1>
            {community.description === null ? null : (
              <p className="line-clamp-2 text-caption" style={{ color: INK_2 }}>
                {community.description}
              </p>
            )}
          </div>
          <span
            data-community-privacy
            className="flex shrink-0 items-center gap-1 rounded-chip px-3 py-1 text-chip font-medium"
            style={{ ...CARD_STYLE, color: INK_2 }}
          >
            <PrivacyGlyph isPrivate={community.isPrivate} size={11} />
            {translate(language, privacyKey(community.isPrivate))}
          </span>
        </div>
      </div>
    </div>
  );
}

/** « N en ligne » (#18014) — un AGRÉGAT servi par la passerelle, jamais une liste ; rien quand personne n'y est ou qu'elle se tait. */
export function CommunityOnline({ language, count }: { readonly language: InterfaceLanguage; readonly count: number | null | undefined }) {
  if (count === undefined || count === null || count <= 0) return null;
  return (
    <p data-community-online className="flex items-center gap-1.5 text-chip font-medium" style={{ color: INK_2 }}>
      <span aria-hidden="true" className="inline-block size-2 rounded-full" style={{ backgroundColor: BRAND }} />
      {translate(language, 'community.detail.online', { count: new Intl.NumberFormat(language).format(count) })}
    </p>
  );
}

/** Le panneau de l'onglet Conversations : l'onglet actif porte déjà le nom, aucun titre de section ne le redit (règle 2). */
export function CommunityConversationsSection({ children }: { readonly children: ReactNode }) {
  return (
    <div id="community-conversations" data-community-conversations className="grid overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
      {children}
    </div>
  );
}

/** Une conversation de la communauté — un LIEN vers son fil. */
export function CommunityConversationRow({
  language,
  conversation,
}: {
  readonly language: InterfaceLanguage;
  readonly conversation: CommunityConversation;
}) {
  const title = conversationTitleOf(conversation, translate(language, 'community.detail.untitled'));
  return (
    <Link
      to="thread"
      params={{ conversation: conversation.id }}
      data-community-conversation={conversation.id}
      className={`${PRESS_FEEDBACK} flex items-center gap-3 px-3.5 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2`}
      style={{ minHeight: 60, outlineColor: BRAND }}
    >
      <span aria-hidden="true" className="shrink-0">
        <ConversationAvatar conversationId={conversation.id} initials={initialsOf(title)} color={communityAccent(title)} size={40} {...(conversation.avatar === null ? {} : { src: conversation.avatar })} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body font-semibold" style={{ color: INK }}>
          {title}
        </span>
        <PeekSpoken conversationId={conversation.id} language={language} />
        {conversation.description === null ? null : (
          <span className="line-clamp-1 text-caption" style={{ color: INK_2 }}>
            {conversation.description}
          </span>
        )}
      </span>
      <span className="text-caption tabular-nums" style={{ color: INK_2 }}>
        <span aria-hidden="true">{new Intl.NumberFormat(language).format(conversation.memberCount)}</span>
        <span className="sr-only">{membersLabel(language, conversation.memberCount)}</span>
      </span>
      <span aria-hidden="true" style={{ color: INK_2 }}>
        <ScreenGlyph name="caretRight" size={14} />
      </span>
    </Link>
  );
}

/** Vide : la phrase seule ; « Ajouter une conversation » a sa place stable dans la tuile du détail (D-11, #21932). */
export function CommunityConversationsEmpty({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-community-conversations-empty className="grid justify-items-center gap-3 px-3.5 py-4">
      <p className="text-caption" style={{ color: INK_2 }}>
        {translate(language, 'community.detail.channels.empty')}
      </p>
    </div>
  );
}

export function CommunityRowsSkeleton({ rows = 2 }: { readonly rows?: number }) {
  return (
    <div aria-hidden="true" className="grid">
      {Array.from({ length: rows }, (_, index) => (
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

export function CommunityDetailSkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-community-skeleton aria-busy="true" aria-label={translate(language, 'community.detail.loading')} className="grid gap-4">
      <span className="block" style={entityBannerBox('card')}>
        <MeeshySkeleton shape={{ kind: 'card', aspect: 3, radius: 16 }} className="h-full" />
      </span>
      <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.5, height: 20 }} />
      <span className="block" style={{ height: 72 }}>
        <MeeshySkeleton shape={{ kind: 'card', aspect: 5, radius: 16 }} className="h-full" />
      </span>
      <span className="block rounded-card" style={CARD_STYLE}>
        <CommunityRowsSkeleton />
      </span>
    </div>
  );
}

/** 403 et 404 rendent le MÊME refus : aucun oracle d'existence d'une communauté privée (D-6). */
export function CommunityRefused({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div role="alert" data-community-refused className="grid justify-items-center gap-3 rounded-card px-6 py-8 text-center" style={CARD_STYLE}>
      <span aria-hidden="true" style={{ color: INK_2 }}>
        <ScreenGlyph name="usersThree" size={32} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'community.detail.refused.title')}
      </p>
      <p className="text-caption" style={{ color: INK_2 }}>
        {translate(language, 'community.detail.refused.body')}
      </p>
      <Link
        to="communities"
        className={`${PRESS_FEEDBACK} grid place-items-center rounded-chip px-5 text-caption font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ ...BRAND_BUTTON_STYLE, minHeight: 44 }}
      >
        {translate(language, 'community.detail.back')}
      </Link>
    </div>
  );
}

/** Miroir `CommunityCreateView.communityPreviewCard` — la communauté telle qu'elle se lira. */
export function CommunityPreviewCard({ language, draft }: { readonly language: InterfaceLanguage; readonly draft: CommunityDraft }) {
  const name = draft.name.trim();
  const description = draft.description.trim();
  const accent = communityAccent(name === '' ? 'New' : name);
  return (
    <div data-community-preview aria-hidden="true" className="relative overflow-hidden rounded-hero" style={{ height: 160, boxShadow: `0 6px 12px color-mix(in srgb, ${accent} 35%, transparent)` }}>
      <span className="absolute inset-0" style={{ background: bannerBackground(accent) }} />
      <span className="absolute inset-0" style={{ background: CARD_SCRIM }} />
      <span className="absolute inset-x-0 bottom-0 grid gap-1 p-4">
        <span className="line-clamp-2 font-bold" style={{ color: 'var(--color-on-media)', fontSize: 'var(--text-lg)' }}>
          {name === '' ? translate(language, 'community.create.preview.placeholder') : name}
        </span>
        {description === '' ? null : (
          <span className="line-clamp-2 text-chip" style={{ color: 'var(--color-on-media-2)' }}>
            {description}
          </span>
        )}
        <span className="flex items-center gap-1.5 text-chip font-semibold" style={{ color: 'var(--color-on-media)' }}>
          <PrivacyGlyph isPrivate={draft.isPrivate} size={10} />
          {translate(language, privacyKey(draft.isPrivate))}
        </span>
      </span>
    </div>
  );
}


/** Miroir `CommunityCreateView.privacyToggle` — ce que la bascule change se lit SOUS elle. */
export function PrivacyToggle({
  language,
  isPrivate,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly isPrivate: boolean;
  readonly onToggle: (next: boolean) => void;
}) {
  const captionId = 'community-privacy-caption';
  return (
    <div className="flex items-center gap-3 rounded-card px-3.5 py-2.5" style={CARD_STYLE}>
      <span aria-hidden="true" className="grid w-8 shrink-0 place-items-center" style={{ color: isPrivate ? BRAND : 'var(--color-success)' }}>
        <ScreenGlyph name={isPrivate ? 'shieldCheck' : 'eye'} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <InfoNoted
          noteId={captionId}
          note={{
            label: translate(language, 'community.create.privacy.question'),
            text: translate(language, isPrivate ? 'community.create.privacy.private.description' : 'community.create.privacy.public.description'),
            glyph: SETTINGS_GLYPHS.info,
          }}
        >
          <span className="text-body font-semibold" style={{ color: INK }}>
            {translate(language, 'community.create.privacy.title')}
          </span>
        </InfoNoted>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isPrivate}
        aria-label={translate(language, 'community.create.privacy.title')}
        aria-describedby={captionId}
        data-community-privacy-toggle
        onClick={() => onToggle(!isPrivate)}
        className={`${PRESS_FEEDBACK} grid shrink-0 place-items-center rounded-chip focus-visible:outline-2`}
        style={{ minWidth: 56, minHeight: 44, outlineColor: BRAND }}
      >
        <IosSwitch checked={isPrivate} />
      </button>
    </div>
  );
}

export function SubmitButton({ language, submitting, disabled }: { readonly language: InterfaceLanguage; readonly submitting: boolean; readonly disabled: boolean }) {
  return (
    <button
      type="submit"
      data-community-submit
      disabled={disabled}
      aria-disabled={disabled}
      aria-busy={submitting}
      className={`${PRESS_FEEDBACK} flex w-full items-center justify-center gap-2 rounded-card text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ ...BRAND_BUTTON_STYLE, minHeight: 50, opacity: disabled ? 0.55 : 1 }}
    >
      {submitting ? <MeeshyProgressRing progress={null} label={null} diameter={18} tint={{ solid: 'currentColor' }} /> : <ScreenGlyph name="plusCircle" size={18} />}
      {translate(language, submitting ? 'community.create.inprogress' : 'community.create.button')}
    </button>
  );
}
