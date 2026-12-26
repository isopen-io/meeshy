import type { RefObject } from 'react';
import { createStore } from 'zustand/vanilla';

import type { ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';

import { ConversationOfferBand, ConversationOfferPlace } from '@/components/composer-translation-offer';

import { readingModeScopeOf } from '../reading-mode/scope';

import { deviceConversationOfferMemory } from './conversation-offer-memory';
import type { ConversationOffer, ConversationOfferReader } from './conversation-offer-port';
import { openConversationOfferVisit } from './conversation-offer-visit';
import { writeConversationTranslationDisplay } from './conversation-setting';
import { suiteAround } from './translated-suite';

/** Qui traduirait un message ordinaire de cette conversation : Meeshy quand le serveur la lit, sinon l'appareil s'il sait. */
function conversationEngine({ encryptionMode, deviceTranslates, isOnline }: ConversationOfferReader): TranslationEngineDecision {
  const serverReads = sharedTranslationServerReadsMessage({ conversationEncryptionMode: encryptionMode, messageIsEncrypted: false, messageEncryptionMode: null });
  return resolveTranslationEngine({
    available: false,
    automatic: true,
    encryptionMode: serverReads ? null : 'e2ee',
    isProtected: false,
    isDeleted: false,
    device: !serverReads && deviceTranslates ? 'ready' : 'unsupported',
    isOnline,
  });
}

type OpenOffer = { readonly offer: ConversationOffer; readonly note: (suite: readonly string[]) => void };

function openOffer(reader: RefObject<ConversationOfferReader>): OpenOffer {
  const { conversationId, viewerId } = reader.current;
  const state = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));
  const scope = readingModeScopeOf({ id: viewerId });
  const memory = deviceConversationOfferMemory();
  let isOnScreen: (() => boolean) | null = null;
  let beforeAnyPlace: (() => void) | null = null;
  const visit = openConversationOfferVisit({
    state,
    hasBand: () => isOnScreen?.() === true,
    wasShown: () => memory.wasShown(scope, conversationId),
    remember: () => memory.remember(scope, conversationId),
    write: (display) => writeConversationTranslationDisplay(conversationId, display),
  });
  return {
    offer: {
      state,
      settingsChanged: visit.settingsChanged,
      tell: visit.tell,
      leave: () => {
        beforeAnyPlace = null;
        visit.leave();
      },
      placeIs: (next) => {
        isOnScreen = next;
        if (next === null) return;
        beforeAnyPlace?.();
        beforeAnyPlace = null;
      },
      Band: ConversationOfferBand,
      Place: ConversationOfferPlace,
    },
    note: (suite) => {
      /* Dit avec les réglages du moment : ils ont pu changer pendant que le geste attendait. */
      const tell = () => {
        const now = reader.current;
        if (now.conversationId !== conversationId || now.viewerId !== viewerId) return;
        visit.translated({ suite, engine: conversationEngine(now), conversationDisplay: now.conversationDisplay, accountDisplay: now.accountDisplay });
      };
      tell();
      /* Un geste fait sans composeur (l'offre se chargeait, une sélection l'a remplacé) : elle se propose dès qu'elle a sa place. */
      if (isOnScreen === null) beforeAnyPlace = tell;
    },
  };
}

const opened = new WeakMap<RefObject<ConversationOfferReader>, OpenOffer & { readonly visitOf: string }>();

/** Un geste vient de traduire ce message : la visite du fil s'ouvre au premier, et chacun lui est compté. */
export function noteTranslatedMessage(reader: RefObject<ConversationOfferReader>, messageId: string, show: (offer: ConversationOffer) => void): void {
  const now = reader.current;
  const suite = suiteAround(now.messages, messageId);
  /* La personne a changé de fil pendant le chargement. */
  if (suite.length === 0) return;
  const visitOf = `${now.viewerId}|${now.conversationId}`;
  const known = opened.get(reader);
  const mine = known?.visitOf === visitOf ? known : { ...openOffer(reader), visitOf };
  opened.set(reader, mine);
  show(mine.offer);
  mine.note(suite);
}
