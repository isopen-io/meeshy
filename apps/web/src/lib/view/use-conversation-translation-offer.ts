import { useCallback, useEffect, useMemo, useRef } from 'react';

import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import type { ConversationTranslationDisplay } from '@meeshy/shared/utils/translation-display';
import { resolveTranslationEngine, type TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';

import { readingModeScopeOf } from '@/lib/reading-mode/scope';
import { deviceConversationOfferMemory } from '@/lib/translation/conversation-offer-memory';
import { openConversationOfferVisit, type ConversationOfferPort } from '@/lib/translation/conversation-offer-visit';
import { writeConversationTranslationDisplay } from '@/lib/translation/conversation-setting';

type ConversationReader = {
  readonly conversationId: string;
  readonly viewerId: string;
  readonly hasAccount: boolean;
  readonly conversationDisplay?: unknown;
  readonly accountDisplay?: unknown;
  readonly encryptionMode: string | null;
  readonly deviceTranslates: boolean;
  readonly isOnline: boolean;
};

/** Qui traduirait un message ordinaire de cette conversation : Meeshy quand le serveur la lit, sinon l'appareil s'il sait. */
function conversationEngine({ encryptionMode, deviceTranslates, isOnline }: ConversationReader): TranslationEngineDecision {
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

/**
 * « TOUJOURS TRADUIRE CETTE CONVERSATION », DANS UN FIL OUVERT (#26427, #26428) — l'écriture du réglage, la même pour
 * la feuille et pour l'offre, et l'offre elle-même : une visite par conversation et par compte.
 */
export function useConversationTranslationOffer(reader: ConversationReader): {
  readonly port: ConversationOfferPort | undefined;
  readonly noteTranslated: (suite: readonly string[]) => void;
  readonly setConversationDisplay: (display: ConversationTranslationDisplay) => void;
} {
  const { conversationId, viewerId, hasAccount, conversationDisplay, accountDisplay } = reader;
  const visit = useMemo(() => {
    const scope = readingModeScopeOf({ id: viewerId });
    const memory = deviceConversationOfferMemory();
    return openConversationOfferVisit({
      wasShown: () => memory.wasShown(scope, conversationId),
      remember: () => memory.remember(scope, conversationId),
      write: (display) => writeConversationTranslationDisplay(conversationId, display),
    });
  }, [conversationId, viewerId]);

  const latest = useRef(reader);
  latest.current = reader;
  useEffect(() => visit.leave, [visit]);
  useEffect(() => visit.settingsChanged({ conversationDisplay, accountDisplay }), [visit, conversationDisplay, accountDisplay]);

  const noteTranslated = useCallback(
    (suite: readonly string[]): void => {
      const current = latest.current;
      if (!current.hasAccount) return;
      visit.translated({ suite, engine: conversationEngine(current), conversationDisplay: current.conversationDisplay, accountDisplay: current.accountDisplay });
    },
    [visit],
  );
  const setConversationDisplay = useCallback((display: ConversationTranslationDisplay): void => void writeConversationTranslationDisplay(conversationId, display), [conversationId]);
  return { port: hasAccount ? visit.port : undefined, noteTranslated, setConversationDisplay };
}
