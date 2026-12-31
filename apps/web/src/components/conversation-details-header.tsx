import '@/styles/details-compact-bar.css';

import type { RefObject } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import type { Conversation } from '@/lib/api/types';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { translateConversationManage } from '@/lib/i18n-conversation-manage-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { bannerBackground, entityBannerAvatarOverlap, entityBannerBox } from '@/lib/view/entity-banner';

import { ConversationDetailsAvatar, DETAILS_AVATAR } from './conversation-details-avatar';
import { Glyph } from './glyph';

type TypeKey = Extract<InterfaceCatalogKey, `conversation.details.type.${string}`>;

const TYPE_KEYS: Readonly<Record<Conversation['type'], TypeKey>> = {
  direct: 'conversation.details.type.direct',
  group: 'conversation.details.type.group',
  public: 'conversation.details.type.public',
  global: 'conversation.details.type.global',
  broadcast: 'conversation.details.type.broadcast',
};

/**
 * **L'EN-TÊTE DE LA FICHE** (#17909) — `ConversationInfoSheet+Header.swift` : la bannière, le visage qui la chevauche,
 * le nom, la description, le type et le nombre de membres. Il défile avec le reste de la fiche.
 */
export function ConversationDetailsHeader({
  conversation,
  viewerId,
  title,
  accent,
  language,
  countLabel,
  manageReady,
  muted,
  nameRef,
}: {
  readonly conversation: Conversation;
  readonly viewerId: string;
  readonly title: string;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly countLabel: string;
  readonly manageReady: boolean;
  readonly muted: boolean;
  /** Le nom : passé en haut, la barre compacte prend sa suite. */
  readonly nameRef: RefObject<HTMLHeadingElement | null>;
}) {
  const description = conversation.description?.trim() ?? '';
  const createdOn = createdOnOf(conversation.createdAt, language);
  const banner = conversation.banner ?? '';
  return (
    <header className="pb-6">
      <div aria-hidden="true" className="relative overflow-hidden" style={{ ...entityBannerBox('card'), background: bannerBackground(accent) }} data-conversation-details-banner>
        {banner === '' ? null : <img src={attachmentSrc(banner)} alt="" className="absolute inset-0 size-full object-cover" />}
      </div>
      <div className="relative flex flex-col items-center gap-2 px-4 text-center" style={{ marginTop: -entityBannerAvatarOverlap(DETAILS_AVATAR) }}>
        <ConversationDetailsAvatar conversation={conversation} viewerId={viewerId} title={title} accent={accent} />
        <h3 ref={nameRef} className="text-section font-bold" style={{ color: 'var(--color-ios-ink)' }} data-conversation-details-name>
          {title}
        </h3>
        {description === '' ? null : (
          <p className="text-body" style={{ color: 'var(--color-ios-ink-2)' }} data-conversation-details-description>
            {description}
          </p>
        )}
        <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }} data-conversation-details-meta>
          {translate(language, TYPE_KEYS[conversation.type])} · {countLabel}
        </p>
        {manageReady && createdOn !== null ? (
          <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }} data-conversation-details-created>
            {translateConversationManage(language, 'conversationManage.header.created_on', { date: createdOn })}
          </p>
        ) : null}
        {manageReady && muted ? (
          <p className="flex items-center gap-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }} data-conversation-details-muted>
            <Glyph name="bellSlash" size={14} />
            {translateConversationManage(language, 'conversationManage.header.muted')}
          </p>
        ) : null}
      </div>
    </header>
  );
}

/**
 * **LA BARRE COMPACTE** (#17909) — dans l'en-tête fixe de la feuille : son titre au repos, puis le visage, le nom et le
 * type de la conversation une fois l'en-tête passé dessous. Un double muet du nom de l'en-tête (`aria-hidden`), comme
 * le titre de `CollapsingHeader` ; ce qui la montre est l'attribut `data-shown` (`styles/details-compact-bar.css`).
 */
export function ConversationDetailsCompactTitle({
  conversation,
  viewerId,
  title,
  accent,
  language,
  barRef,
}: {
  readonly conversation: Conversation;
  readonly viewerId: string;
  readonly title: string;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly barRef: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <span ref={barRef} className="details-compact" data-details-compact="">
      <span className="details-compact-rest">{translate(language, 'conversation.details.title')}</span>
      <span aria-hidden="true" className="details-compact-bar flex items-center gap-2">
        <ConversationDetailsAvatar conversation={conversation} viewerId={viewerId} title={title} accent={accent} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-bold leading-tight" data-details-compact-name="">
            {title}
          </span>
          <span className="block truncate text-caption font-normal leading-tight" style={{ color: 'var(--color-ios-ink-2)' }} data-details-compact-type="">
            {translate(language, TYPE_KEYS[conversation.type])}
          </span>
        </span>
      </span>
    </span>
  );
}

/** « Créé le … » (iOS `conversation.info.created-on`) — la date dans la langue d'interface, ou rien si elle est illisible. */
function createdOnOf(createdAt: Date | string | undefined, language: string): string | null {
  if (createdAt === undefined) return null;
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}
