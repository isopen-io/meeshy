import type { CallRecordingState, CallRecordingStoreApi, CallRecordingView } from './call-recording';

/**
 * **LA DEMANDE D'ACCORD D'ENREGISTREMENT, QUAND L'ONGLET EST MASQUÉ** (#24264, jumelle web de
 * `CallRecordingConsentAway.swift` d'iOS et de `CallRecordingConsentAway` d'Android, #24265).
 *
 * La question d'accord (plaque de la pilule, ou feuille de `components/call-recording-layer.tsx`) se pose déjà au-dessus de l'écran d'appel comme de sa
 * pastille : tant que l'onglet se VOIT, elle suffit, et aucune seconde question n'est posée (D-11). Quand l'onglet est
 * masqué, rien ne la porte : la notification à deux actions, « Refuser » et « Accepter », la remplace.
 *
 * **Fail-closed, comme la plaque d'iOS.** Fermer la notification ne répond RIEN, et sans réponse rien ne
 * s'enregistre. Une même demande (`recordingId`) n'est annoncée qu'UNE fois ; une nouvelle demande revient. La
 * notification est retirée dès que la demande n'attend plus la réponse de ce viewer (réponse, expiration, arrêt, ou une
 * nouvelle demande qui la remplace) ou que l'onglet redevient visible (la plaque reprend la question). Le clic d'une action n'est honoré que s'il vise la
 * demande COURANTE : une notification périmée ne répond à rien.
 *
 * Le worker (`public/sw-push-call-recording.js`) ne répond jamais lui-même : il remet l'intention à la page, qui
 * seule porte la connexion.
 */

/** JUMEAUX de `public/sw-push-call-recording.js`. */
export const CALL_RECORDING_ASK_TYPE = 'call_recording_ask';
export const CALL_RECORDING_ANSWER_MESSAGE = 'CALL_RECORDING_ANSWER';
export const CALL_RECORDING_TAG_PREFIX = 'call-recording:';
export const CALL_RECORDING_ACCEPT_ACTION = 'call-recording-accept';
export const CALL_RECORDING_REFUSE_ACTION = 'call-recording-refuse';

export const callRecordingTag = (recordingId: string): string => `${CALL_RECORDING_TAG_PREFIX}${recordingId}`;

export type CallRecordingAwayNotice = {
  readonly tag: string;
  readonly title: string;
  readonly actions: readonly { readonly action: string; readonly title: string }[];
  readonly data: { readonly type: typeof CALL_RECORDING_ASK_TYPE; readonly recordingId: string };
};

export type CallRecordingAwayDeps = {
  readonly store: CallRecordingStoreApi;
  readonly visible: () => boolean;
  readonly onVisibilityChange: (listener: () => void) => () => void;
  readonly onWorkerMessage: (listener: (message: unknown) => void) => () => void;
  /** La question, avec le nom du demandeur, dans la langue de l'interface. */
  readonly question: (view: PendingAsk) => string;
  readonly labels: () => { readonly accept: string; readonly refuse: string };
  readonly show: (notice: CallRecordingAwayNotice) => Promise<void>;
  readonly remove: (tag: string) => Promise<void>;
  readonly answer: (accepted: boolean) => void;
};

export type PendingAsk = Extract<CallRecordingView, { readonly kind: 'pending' }>;

const askOf = (state: CallRecordingState): PendingAsk | null => (state.view.kind === 'pending' && state.view.mustAnswer ? state.view : null);

const answerOf = (message: unknown): { readonly recordingId: string; readonly accepted: boolean } | null => {
  if (message === null || typeof message !== 'object') return null;
  const { type, recordingId, accepted } = message as { readonly type?: unknown; readonly recordingId?: unknown; readonly accepted?: unknown };
  if (type !== CALL_RECORDING_ANSWER_MESSAGE || typeof recordingId !== 'string' || recordingId === '' || typeof accepted !== 'boolean') return null;
  return { recordingId, accepted };
};

/** Branche la notification d'absence ; rend le débranchement, qui retire aussi la notification affichée. */
export function bindCallRecordingAway(deps: CallRecordingAwayDeps): () => void {
  const announced = new Set<string>();
  let shown: string | null = null;

  const withdraw = (): void => {
    if (shown === null) return;
    const tag = callRecordingTag(shown);
    shown = null;
    void deps.remove(tag).catch(() => undefined);
  };

  const sync = (): void => {
    const ask = askOf(deps.store.getState());
    if (ask === null || deps.visible()) {
      withdraw();
      return;
    }
    if (shown !== ask.recordingId) withdraw();
    if (announced.has(ask.recordingId)) return;
    announced.add(ask.recordingId);
    shown = ask.recordingId;
    const { accept, refuse } = deps.labels();
    void deps
      .show({
        tag: callRecordingTag(ask.recordingId),
        title: deps.question(ask),
        actions: [
          { action: CALL_RECORDING_REFUSE_ACTION, title: refuse },
          { action: CALL_RECORDING_ACCEPT_ACTION, title: accept },
        ],
        data: { type: CALL_RECORDING_ASK_TYPE, recordingId: ask.recordingId },
      })
      .catch(() => undefined);
  };

  const onMessage = (message: unknown): void => {
    const reply = answerOf(message);
    const ask = askOf(deps.store.getState());
    if (reply === null || ask === null || ask.recordingId !== reply.recordingId) return;
    deps.answer(reply.accepted);
  };

  const unsubscribe = [deps.store.subscribe(sync), deps.onVisibilityChange(sync), deps.onWorkerMessage(onMessage)];
  sync();
  return () => {
    unsubscribe.forEach((off) => off());
    withdraw();
  };
}
