import { href, navigate } from '@/routes/route-table';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { translationContentId, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { apiDeps } from '../api/deps';
import { findCachedThreadMessage } from '../api/messages';
import { appQueryClient } from '../api/query-client';
import { sessionStore } from '../api/session';
import { askThreadLanguage } from '../api/thread-languages';
import { watchRealtime } from '../api/watch-realtime';
import { loadTranslationSheetCatalog, translateTranslationSheet } from '../i18n-translation-sheet-catalog';
import { currentInterfaceLanguage } from '../interface-language';
import { isOpenToTranslation } from '@/lib/device-translation/may-travel';
import { showFeedbackPill } from '../view/feedback-pill';
import { spokenLanguageName } from '../view/language-name';
import { THREAD_ANCHOR_PARAM } from '../view/thread-anchor';

import { createTranslationAnnouncer, GROUPING_MS } from './announcer';
import { chooseContentLanguage, clearTranslationChoices } from './choices';
import { translationRequestStore } from './request-store';
import { createTranslationRequests } from './requests';
import { closeTranslationSheet, openTranslationSheet } from './sheet-opener';

/**
 * LES DEMANDES DE TRADUCTION, BRANCHÉES À L'APP (#26314) — le compte ouvert, le
 * socket, le retour au premier plan et la pilule. Chargé après la première
 * peinture, ou au premier geste qui demande une traduction.
 */
const isOnScreen = (contentId: string): boolean => {
  if (document.visibilityState !== 'visible') return false;
  const shown = document.querySelectorAll(`[data-message="${CSS.escape(contentId)}"], [data-content-translation="${CSS.escape(contentId)}"]`);
  return [...shown].some((element) => {
    const { top, bottom, height } = element.getBoundingClientRect();
    return height > 0 && bottom > 0 && top < window.innerHeight;
  });
};

const isClosedToReader = ({ place }: TranslationEntry): boolean => {
  if (place?.kind !== 'message') return false;
  const message = findCachedThreadMessage(appQueryClient, place.conversationId, place.messageId);
  return message !== undefined && !isOpenToTranslation(message);
};

const goTo = ({ place }: TranslationEntry): (() => void) | null => {
  if (place === null) return null;
  if (place.kind === 'message') return () => navigate(href('thread', { conversation: place.conversationId }, { [THREAD_ANCHOR_PARAM]: place.messageId }));
  if (place.kind === 'story') return () => navigate(href('story', { post: place.storyId }));
  return () => navigate(href('post', { post: place.postId }));
};

/** Lire ce qu'une demande a livré : la version demandée est choisie, et le fil d'un message la demande avec ses fenêtres (#26651). */
export const readDelivered = (entry: TranslationEntry): void => {
  chooseContentLanguage(translationContentId(entry), entry.request.targetLanguage);
  if (entry.place?.kind === 'message') askThreadLanguage(entry.place.conversationId, entry.request.targetLanguage);
};

const announceNow = createTranslationAnnouncer({
  isVisible: (entry) => isOnScreen(translationContentId(entry)),
  isProtected: isClosedToReader,
  say: (key) => translateTranslationSheet(currentInterfaceLanguage(), key),
  languageName: spokenLanguageName,
  formatCount: (count) => new Intl.NumberFormat(currentInterfaceLanguage()).format(count),
  openContent: (entry) => {
    const go = goTo(entry);
    return go === null
      ? null
      : () => {
          readDelivered(entry);
          go();
        };
  },
  openSheet: (entry) => {
    const go = goTo(entry);
    return go === null
      ? null
      : () => {
          openTranslationSheet(translationContentId(entry));
          go();
        };
  },
  show: showFeedbackPill,
  schedule: (run) => void setTimeout(run, GROUPING_MS),
});

const announce = (entry: TranslationEntry): void =>
  void loadTranslationSheetCatalog(currentInterfaceLanguage()).then(
    () => announceNow(entry),
    () => undefined,
  );

export const translationRequests = createTranslationRequests({
  requests: translationRequestStore,
  transport: apiDeps.transport,
  queryClient: appQueryClient,
  announce,
  refreshPublication: async (entry) =>
    (await import('./refresh-publication')).refreshTranslatedPublication(entry, { source: apiDeps.source, transport: apiDeps.transport, queryClient: appQueryClient }),
});

const followAccount = (): void => {
  const { session } = sessionStore.getState();
  const identity = session.status === 'authenticated' ? session.user.id : null;
  if (translationRequestStore.store.getState().identity === identity) return;
  translationRequestStore.bind(identity);
  clearTranslationChoices();
  closeTranslationSheet();
};

const SYNC_AT_MOST_EVERY_MS = 15_000;
let lastSync = 0;
const sync = (): void => {
  if (apiDeps.source !== 'gateway' || Date.now() - lastSync < SYNC_AT_MOST_EVERY_MS) return;
  lastSync = Date.now();
  void translationRequests.sync();
};

followAccount();
sessionStore.subscribe(followAccount);
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sync());

watchRealtime((socket) => {
  socket.on<unknown>(SERVER_EVENTS.TRANSLATION_REQUEST_UPDATED, translationRequests.receive);
  socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, sync);
  return () => {
    socket.off<unknown>(SERVER_EVENTS.TRANSLATION_REQUEST_UPDATED, translationRequests.receive);
    socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, sync);
  };
});
sync();
