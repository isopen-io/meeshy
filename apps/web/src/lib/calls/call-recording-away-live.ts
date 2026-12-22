import { callStore } from './call-store';
import { bindCallRecordingAway, type CallRecordingAwayNotice } from './call-recording-away';
import { callRecording } from './call-recording-live';
import { callRecordingQuestion } from './call-recording-question';
import { callRecordingStore } from './call-recording-store';
import { translateCallRecording as translate } from '@/lib/i18n-call-recording-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/** Le service worker inscrit, ou `null` : sans lui (ou sans permission), aucune notification — la carte reste seule. */
const registration = async (): Promise<ServiceWorkerRegistration | null> => {
  if (typeof navigator === 'undefined' || navigator.serviceWorker === undefined) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
};

const granted = (): boolean => typeof Notification !== 'undefined' && Notification.permission === 'granted';

/** `actions` manque au `NotificationOptions` de `lib.dom` ; `showNotification` d'un worker inscrit les accepte. */
type NotificationOptionsWithActions = NotificationOptions & { readonly actions: CallRecordingAwayNotice['actions'] };

const show = async (notice: CallRecordingAwayNotice): Promise<void> => {
  if (!granted()) return;
  const worker = await registration();
  if (worker === null) return;
  const options: NotificationOptionsWithActions = { tag: notice.tag, requireInteraction: true, data: notice.data, actions: notice.actions };
  await worker.showNotification(notice.title, options);
};

const remove = async (tag: string): Promise<void> => {
  const worker = await registration();
  (await worker?.getNotifications({ tag }))?.forEach((notification) => notification.close());
};

/** Monté par la couche d'enregistrement tant qu'elle existe : la demande qui attend ce viewer sort aussi d'un onglet masqué. */
export function bindCallRecordingAwayInBrowser(): () => void {
  return bindCallRecordingAway({
    store: callRecordingStore,
    visible: () => document.visibilityState === 'visible',
    onVisibilityChange: (listener) => {
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
    onWorkerMessage: (listener) => {
      const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
      const handle = (event: MessageEvent): void => listener(event.data);
      container?.addEventListener('message', handle);
      return () => container?.removeEventListener('message', handle);
    },
    question: (ask) =>
      callRecordingQuestion({ language: currentInterfaceLanguage(), recordingKind: ask.recordingKind, requesterName: callStore.getState().call?.members[ask.requesterId]?.name ?? null }),
    labels: () => ({ accept: translate(currentInterfaceLanguage(), 'callRecording.accept'), refuse: translate(currentInterfaceLanguage(), 'callRecording.refuse') }),
    show,
    remove,
    answer: (accepted) => void callRecording.answer(accepted),
  });
}
