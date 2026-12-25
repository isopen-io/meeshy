import { createStore, type StoreApi } from 'zustand/vanilla';

import type { ConversationTranslationOfferInput, ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';

/** Ce que la personne fait devant la bande, ou dans le champ sous elle. */
export type ConversationOfferGesture = 'activate' | 'undo' | 'typed' | 'sent' | 'closed';

/** L'offre « Toujours traduire cette conversation » (#26427), telle que le composeur la reçoit du fil. */
export type ConversationOfferPort = {
  readonly state: StoreApi<ConversationTranslationOfferState>;
  /** Une bande sait montrer l'offre, jusqu'à l'appel de ce qui est rendu. */
  readonly attach: () => () => void;
  readonly tell: (gesture: ConversationOfferGesture) => void;
};

export type ConversationOfferSettings = Pick<ConversationTranslationOfferInput, 'conversationDisplay' | 'accountDisplay'>;
export type TranslatedSuite = ConversationOfferSettings & Pick<ConversationTranslationOfferInput, 'engine'> & { readonly suite: readonly string[] };

export type ConversationOfferVisit = {
  /** Un geste vient de traduire tout ou partie de cette suite, dite par ses messages. */
  readonly translated: (gesture: TranslatedSuite) => void;
  readonly settingsChanged: (settings: ConversationOfferSettings) => void;
  readonly tell: (gesture: ConversationOfferGesture) => void;
  readonly leave: () => void;
};

export type ConversationOfferStage = Pick<ConversationOfferPort, 'state'> & { readonly hasBand: () => boolean };

/**
 * LA VISITE NE SE CHARGE QU'AU PREMIER GESTE DE TRADUCTION : la loi, la mémoire et l'écriture ne pèsent pas sur
 * l'ouverture d'un fil que personne ne traduit. Avant elle, il n'y a rien à retirer ni à annuler.
 */
export function lazyConversationOffer<Suite>(open: (stage: ConversationOfferStage) => Promise<{ readonly visit: ConversationOfferVisit; readonly note: (suite: Suite) => void }>) {
  const state = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));
  let bands = 0;
  let opening: ReturnType<typeof open> | null = null;
  let visit: ConversationOfferVisit | null = null;
  const port: ConversationOfferPort = {
    state,
    attach: () => {
      bands += 1;
      return () => void (bands -= 1);
    },
    tell: (gesture) => visit?.tell(gesture),
  };
  return {
    port,
    noteTranslated: (suite: Suite): void => {
      opening ??= open({ state, hasBand: () => bands > 0 });
      const mine = opening;
      mine.then(
        (opened) => {
          if (opening !== mine) return;
          visit = opened.visit;
          opened.note(suite);
        },
        () => {
          if (opening === mine) opening = null;
        },
      );
    },
    settingsChanged: (settings: ConversationOfferSettings): void => visit?.settingsChanged(settings),
    leave: (): void => {
      visit?.leave();
      visit = null;
      opening = null;
    },
  };
}
