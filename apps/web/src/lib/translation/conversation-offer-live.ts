import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';

import { readingModeScopeOf } from '../reading-mode/scope';

import { deviceConversationOfferMemory } from './conversation-offer-memory';
import type { ConversationOfferSettings, ConversationOfferStage, ConversationOfferVisit } from './conversation-offer-port';
import { openConversationOfferVisit } from './conversation-offer-visit';
import { writeConversationTranslationDisplay } from './conversation-setting';

/** Ce que le fil sait de sa conversation et de son lecteur au moment d'un geste. */
export type ConversationOfferReader = ConversationOfferSettings & {
  readonly encryptionMode: string | null;
  readonly deviceTranslates: boolean;
  readonly isOnline: boolean;
};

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

/** La visite d'un fil sur cet appareil (#26427) : sa mémoire par compte, et la même écriture que la feuille. */
export function openDeviceConversationOffer({ stage, conversationId, viewerId, reader }: {
  readonly stage: ConversationOfferStage;
  readonly conversationId: string;
  readonly viewerId: string;
  readonly reader: () => ConversationOfferReader;
}): { readonly visit: ConversationOfferVisit; readonly note: (suite: readonly string[]) => void } {
  const scope = readingModeScopeOf({ id: viewerId });
  const memory = deviceConversationOfferMemory();
  const visit = openConversationOfferVisit({
    ...stage,
    wasShown: () => memory.wasShown(scope, conversationId),
    remember: () => memory.remember(scope, conversationId),
    write: (display) => writeConversationTranslationDisplay(conversationId, display),
  });
  return {
    visit,
    note: (suite) => {
      const now = reader();
      visit.translated({ suite, engine: conversationEngine(now), conversationDisplay: now.conversationDisplay, accountDisplay: now.accountDisplay });
    },
  };
}
