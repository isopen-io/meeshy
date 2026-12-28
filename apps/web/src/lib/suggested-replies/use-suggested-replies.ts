import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { Conversation, Message } from '@/lib/api/types';
import { isEndToEndMode } from '@/lib/end-to-end-regime-ledger';
import { isGroup } from '@/lib/view/conversation';

import { chromeSuggestedReplyEngine } from './chrome-engine';
import { createSuggestedRepliesCoordinator, type SuggestedRepliesRow } from './coordinator';
import { unavailableSuggestedReplyEngine, type SuggestedReplyEngine } from './engine';
import { forgetShownProtected, shownProtectedAt, shownProtectedSnapshot, subscribeShownProtected } from './shown-protected';
import { suggestedReplyItemsOf, suggestedReplyWitnessOf } from './thread-items';

/**
 * CE QUE LE FIL CONFIE AUX RÉPONSES SUGGÉRÉES (#22910) — tout est déjà dans l'écran :
 * les messages vivants, la langue de réponse (rang 1 du Prisme du lecteur, D1 #22883),
 * les langues que les bulles servent, et le bas du fil à l'écran.
 */
export type SuggestedRepliesSource = {
  readonly conversation: Conversation | undefined;
  readonly messages: readonly Message[];
  readonly viewer: { readonly id: string | null; readonly handle: string | null };
  readonly readerLanguage: string | undefined;
  readonly displayLanguages: readonly string[];
  readonly chosenOf?: ((messageId: string) => string | undefined) | undefined;
  readonly anchorShown: boolean;
  readonly encryptionMode: string | null;
  /** Le réglage du compte (#22911, D4 #22886) — lu HORS de ce dossier (#26795), jamais ici. */
  readonly enabled: boolean;
};

const FLAMES: ReadonlySet<string> = new Set(['timed-flame', 'after-read-flame']);
/** La queue que l'adaptateur lit : la langue choisie au geste n'est relue que là. */
const CHOICE_TAIL = 48;

let engine: SuggestedReplyEngine | null = null;
const localEngine = (): SuggestedReplyEngine => {
  engine ??= 'LanguageModel' in globalThis ? chromeSuggestedReplyEngine() : unavailableSuggestedReplyEngine;
  return engine;
};

type Displayed = { readonly conversationId: string; readonly ids: ReadonlySet<string> };

export type DeadlineOf = (message: Message, isMine: boolean, now: number) => number | null;

export function useSuggestedReplies({
  source,
  composerEmpty,
  deadlineOf,
}: {
  readonly source: SuggestedRepliesSource;
  readonly composerEmpty: boolean;
  readonly deadlineOf?: DeadlineOf | undefined;
}): SuggestedRepliesRow | null {
  const { conversation, messages, viewer, readerLanguage, displayLanguages, chosenOf, anchorShown, encryptionMode, enabled } = source;
  const conversationId = conversation?.id ?? '';
  const [coordinator] = useState(() => createSuggestedRepliesCoordinator({ engine: localEngine() }));
  useEffect(() => () => coordinator.dispose(), [coordinator]);
  useEffect(() => () => forgetShownProtected(), [conversationId]);
  const shown = useSyncExternalStore(subscribeShownProtected, shownProtectedSnapshot, shownProtectedSnapshot);

  /* La langue choisie au geste se relit par un rappel neuf à chaque rendu de l'hôte : sa
     SIGNATURE, primitive, garde l'adaptateur au repos tant que rien n'a changé. */
  const chosen = useRef(chosenOf);
  chosen.current = chosenOf;
  const choices = messages.slice(-CHOICE_TAIL).map((message) => chosenOf?.(message.id) ?? '').join('|');
  const endToEndConversation = isEndToEndMode(encryptionMode);
  const items = useMemo(
    () =>
      suggestedReplyItemsOf({
        messages,
        viewer: { id: viewer.id, handle: viewer.handle },
        displayLanguages,
        chosenOf: (id) => chosen.current?.(id),
        endToEndConversation,
        now: Date.now(),
        deadlineOf,
      }),
    [messages, viewer.id, viewer.handle, displayLanguages, choices, endToEndConversation, deadlineOf],
  );

  /* UNE FLAMME N'ENTRE QU'AFFICHÉE : l'ancre l'est quand le bas du fil est à l'écran, et
     le reste pour la visite — jusqu'à ce que la flamme brûle et quitte le fil. */
  const [displayed, setDisplayed] = useState<Displayed>(() => ({ conversationId, ids: new Set() }));
  const anchor = items.at(-1);
  const flameShown = anchorShown && anchor !== undefined && FLAMES.has(anchor.nature ?? 'ordinary') ? anchor.id : null;
  useEffect(() => {
    setDisplayed((current) => {
      const ids = current.conversationId === conversationId ? current.ids : new Set<string>();
      if (flameShown === null || ids.has(flameShown)) return ids === current.ids ? current : { conversationId, ids };
      return { conversationId, ids: new Set(ids).add(flameShown) };
    });
  }, [conversationId, flameShown]);
  const displayedIds = displayed.conversationId === conversationId ? displayed.ids : null;

  useEffect(() => {
    const now = Date.now();
    coordinator.update({
      scope: `${conversationId}|${encryptionMode ?? ''}`,
      items,
      witness: suggestedReplyWitnessOf({ shown: shownProtectedAt(now), displayed: displayedIds ?? new Set() }),
      now,
      readerLanguage: readerLanguage ?? null,
      enabled,
      composerEmpty,
      anchorDisplayed: anchorShown,
      readOnly: false,
      isGroup: conversation !== undefined && isGroup(conversation),
      ...(conversation === undefined ? {} : { activeMembers: conversation.memberCount }),
    });
  }, [coordinator, conversationId, encryptionMode, items, shown, displayedIds, readerLanguage, enabled, composerEmpty, anchorShown, conversation]);

  return useSyncExternalStore(coordinator.subscribe, coordinator.row, coordinator.row);
}
