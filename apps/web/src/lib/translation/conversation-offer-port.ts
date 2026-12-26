import type { ComponentType } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import type { ConversationTranslationOfferInput, ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';

import type { Message } from '../api/types';
import type { InterfaceLanguage } from '../interface-language';

/** Ce que la personne fait devant la bande, ou dans le champ sous elle. */
export type ConversationOfferGesture = 'activate' | 'undo' | 'typed' | 'sent' | 'closed';

export type ConversationOfferSettings = Pick<ConversationTranslationOfferInput, 'conversationDisplay' | 'accountDisplay'>;
export type TranslatedSuite = ConversationOfferSettings & Pick<ConversationTranslationOfferInput, 'engine'> & { readonly suite: readonly string[] };

/** Ce que le fil sait de sa conversation et de son lecteur au moment d'un geste. */
export type ConversationOfferReader = ConversationOfferSettings & {
  readonly conversationId: string;
  readonly viewerId: string;
  readonly hasAccount: boolean;
  readonly messages: readonly Message[];
  readonly encryptionMode: string | null;
  readonly deviceTranslates: boolean;
  readonly isOnline: boolean;
};

export type ConversationOfferVisit = {
  /** Un geste vient de traduire tout ou partie de cette suite, dite par ses messages. */
  readonly translated: (gesture: TranslatedSuite) => void;
  readonly settingsChanged: (settings: ConversationOfferSettings) => void;
  readonly tell: (gesture: ConversationOfferGesture) => void;
  readonly leave: () => void;
};

/**
 * L'offre « Toujours traduire cette conversation » (#26427), telle que le composeur la reçoit du fil : elle arrive avec
 * ses vues au premier geste de traduction, et rien d'elle n'existe avant.
 */
export type ConversationOffer = Pick<ConversationOfferVisit, 'settingsChanged' | 'tell' | 'leave'> & {
  readonly state: StoreApi<ConversationTranslationOfferState>;
  /** Le composeur vient de paraître (l'offre a-t-elle où se montrer ?) ou de partir (`null`). */
  readonly placeIs: (isOnScreen: (() => boolean) | null) => void;
  readonly Band: ComponentType<{ readonly offer: ConversationOffer; readonly language: InterfaceLanguage; readonly returnFocusTo: () => HTMLElement | null }>;
  readonly Place: ComponentType<{
    readonly offer: ConversationOffer;
    readonly language: InterfaceLanguage;
    readonly text: string;
    /** La bande est à l'offre : sa phrase se dit. */
    readonly isShown: boolean;
    readonly onOffered: (isOffered: boolean) => void;
  }>;
};
