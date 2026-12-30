import { memo, useCallback, useMemo, type ReactNode } from 'react';

import type { ContentTrackingLink } from '@meeshy/shared/types/post';
import type { ContentLinkTarget } from '@meeshy/shared/utils/content-link';

import { linkEmbedOf, type ContentLinkCandidates } from '@/lib/links/content-link';
import { useEmbeddedLinkPublisher } from '@/lib/links/embedded-link-channel';
import { isAppPath } from '@/routes/app-paths';

import { ContentLinkCards } from './content-link-cards';
import { ConversationCardsHost, pageOrigins } from './conversation-link-cards';
import { EmbeddedLinkText } from './embedded-link-text';

/**
 * **LA CARTE D'UN LIEN SOUS LE TEXTE D'UN MESSAGE** (#8099, #19334) — posée par
 * les deux peaux du fil (bulle et rangée plate) : même geste, même effet
 * (dimension 6). UNE carte par message, par préséance (`linkEmbedOf`) : la
 * carte de conversation, puis celle du premier lien de contenu.
 *
 * Le texte lu est l'ORIGINAL (`message.content`), jamais la traduction servie.
 * Les hôtes ne la montent pas pour un expéditeur sans compte (ses adresses
 * restent du texte, #10286) ni pour un sticker ou un emoji seul ; un message
 * scellé de bout en bout ne rend jamais son contenu, carte comprise. Mémoïsé :
 * un fil qui se re-rend sans changer le texte ne repasse pas par les cartes.
 */
export const MessageLinkCards = memo(function MessageLinkCards({
  text,
  trackingLinks,
  messageId,
  chosenLanguage,
}: {
  readonly text: string;
  readonly trackingLinks?: readonly ContentTrackingLink[] | undefined;
  /** Le message qui porte la carte : le flux ouvert depuis le fil y revient, sur lui (#21339). */
  readonly messageId?: string | undefined;
  /** La langue choisie sur le message par ses drapeaux : la description de la carte la suit (#21305). */
  readonly chosenLanguage?: string | undefined;
}) {
  const embed = useMemo(() => linkEmbedOf(text, { origins: pageOrigins(), isAppPath, trackingLinks }), [text, trackingLinks]);
  if (embed === null) return null;
  return embed.kind === 'conversation' ? (
    <ConversationCardsHost targets={embed.targets} />
  ) : (
    <ContentLinkCards candidates={embed.candidates} returnToMessage={messageId} chosenLanguage={chosenLanguage} />
  );
});

const NO_CANDIDATES: ContentLinkCandidates = [];

/**
 * LE TEXTE D'UN MESSAGE SANS L'ADRESSE QUE SA CARTE REPRÉSENTE (#21307) — les
 * candidats sont ceux de `MessageLinkCards` (même préséance : une carte de
 * conversation garde son lien), lus sur l'ORIGINAL ; l'adresse part du texte
 * SERVI. `enabled` faux (expéditeur sans compte, sticker, emoji seul) : aucune
 * carte, donc rien ne part.
 */
export function MessageEmbeddedLinkText({
  messageId,
  original,
  served,
  trackingLinks,
  enabled,
  children,
}: {
  readonly messageId: string;
  readonly original: string;
  readonly served: string;
  readonly trackingLinks?: readonly ContentTrackingLink[] | undefined;
  readonly enabled: boolean;
  readonly children: (text: string) => ReactNode;
}) {
  const candidates = useMemo(() => {
    if (!enabled) return NO_CANDIDATES;
    const embed = linkEmbedOf(original, { origins: pageOrigins(), isAppPath, trackingLinks });
    return embed?.kind === 'content' ? embed.candidates : NO_CANDIDATES;
  }, [enabled, original, trackingLinks]);
  const publish = useEmbeddedLinkPublisher();
  const onElected = useCallback((target: ContentLinkTarget | null) => publish(messageId, target), [messageId, publish]);
  return (
    <EmbeddedLinkText onElected={onElected} candidates={candidates} served={served} trackingLinks={trackingLinks}>
      {children}
    </EmbeddedLinkText>
  );
}
