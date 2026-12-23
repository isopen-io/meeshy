import { appQueryClient } from '@/lib/api/query-client';
import { holdIfMaybeDriving } from '@/lib/motion/maybe-driving';

import { createEngineLoader, gestureRunner } from './call-engine-load';
import { callEngineFailureStore, forgetCallEngineFailure } from './call-engine-failure-store';
import { callsAvailable } from './calls-availability';
import { callStore, reducedDisplay } from './call-store';
import { warmCallScreen } from './call-screen-warm';
import { primeTones } from './call-tones';
import type { CallFeedbackIssue, CallFeedbackRating } from './call-feedback';
import type { CallReactionEmoji } from '@meeshy/shared/types/call-control-law';

import type { DecodedPerson } from './call-decode';
import type { AcceptOptions, CallEngine, JoinCallRequest, StartCallRequest } from './engine';

/**
 * LA MESSAGERIE D'APRÈS-APPEL (#21180) passe par CE module : le moteur, l'écran
 * de fin et le fil la lisent ici, et `voicemail-offer.ts` voyage dans le même
 * morceau que les actions, que tous trois chargent déjà — un module partagé de
 * plus aurait mis un nom de plus dans les dépendances du module d'entrée
 * (`budgets.json` › `first_paint`).
 */
export {
  endedScreenMs,
  forgetVoicemailIntent,
  requestVoicemail,
  voicemailIntentStore,
  voicemailOfferOf,
  voicemailTakeOf,
  type VoicemailOffer,
} from './voicemail-offer';

/**
 * **CE QUE LES ÉCRANS APPELLENT** (#6382) — le fil, le journal et la bulle
 * d'appel importent CE module, jamais le moteur : `engine.ts` (WebRTC,
 * signalisation, sons) n'est chargé qu'au premier geste d'appel ou au premier
 * appel reçu.
 */

export const loadCallEngine: () => Promise<CallEngine> = createEngineLoader(() => import('./engine').then((module) => module.defaultCallEngine()));

/* `primeTones` DANS le geste : un contexte audio ne démarre qu'à l'intérieur
   d'un clic, et le moteur n'arrive qu'après un `import()`. */
const run = gestureRunner({
  load: loadCallEngine,
  prime: primeTones,
  fail: (retry) => callEngineFailureStore.setState({ retry }),
  recovered: forgetCallEngineFailure,
});

/* La rangée des icônes d'état d'un appel qui VIT (#25500) : son chunk part dès l'intention d'appel, AVANT le moteur et l'écran,
   qui ne l'attend plus derrière le sien (`call-overlay.tsx` › `readyForFirstRender`, borné). Même module que `call-screen.tsx`
   › `stateIconRow` : le navigateur ne le charge qu'une fois. Un échec se tait.
   L'ÉCRAN lui-même et son catalogue partent aussi dès l'intention (#25561, `call-screen-warm.ts`), en parallèle du moteur. */
const dial = (fn: (engine: CallEngine) => unknown): void => {
  warmCallScreen();
  void import('@/components/call-state-icon-row').catch(() => undefined);
  run(fn);
};

/* Aucune porte d'appel n'est montée là où les appels sont coupés ; une porte
   oubliée ne compose pas pour autant (`calls-availability.ts`). */
export const callActions = {
  /* « Peut-être au volant » (#18754, ACT-02) : un pair servi `automotive` retient l'appel le temps d'un
     avertissement (`maybe-driving-layer.tsx`) ; toutes les portes d'appel passent ici. */
  start: (request: StartCallRequest): void => {
    if (!callsAvailable() || holdIfMaybeDriving({ request, client: appQueryClient, now: Date.now() })) return;
    dial((engine) => engine.start(request));
  },
  /** « Appeler quand même » : l'appel retenu part, dans le geste, sans second avertissement. */
  startAnyway: (request: StartCallRequest): void => (callsAvailable() ? dial((engine) => engine.start(request)) : undefined),
  join: (request: JoinCallRequest): void => (callsAvailable() ? dial((engine) => engine.join(request)) : undefined),
  accept: (options?: AcceptOptions): void => run((engine) => engine.accept(options)),
  decline: (): void => run((engine) => engine.decline()),
  /** Entendre l'appelant avant de décrocher fait taire la sonnerie (#8627) ; l'appelant apprend le choix (#8796). */
  hearPreview: (audible: boolean): void => run((engine) => engine.hearPreview(audible)),
  /** L'appelant décide si l'appelé l'entend / le voit avant de décrocher (#8796). */
  setPreviewAudio: (sends: boolean): void => run((engine) => engine.setPreviewAudio(sends)),
  setPreviewVideo: (sends: boolean): void => run((engine) => engine.setPreviewVideo(sends)),
  hangup: (): void => run((engine) => engine.hangup()),
  toggleMic: (): void => run((engine) => engine.toggleMic()),
  toggleCamera: (): void => run((engine) => engine.toggleCamera()),
  switchCamera: (): void => run((engine) => engine.switchCamera()),
  selectCamera: (deviceId: string): void => run((engine) => engine.selectCamera(deviceId)),
  /** Partager l'écran ou arrêter (#8063) — le sélecteur du navigateur s'ouvre dans le geste. */
  toggleScreen: (): void => run((engine) => engine.toggleScreen()),
  /** Réduire : la forme que porte l'appel (`reducedDisplay`, #24161). */
  minimize: (): void => run((engine) => engine.setDisplay(reducedDisplay(callStore.getState().call))),
  /** La vignette poussée contre le bord haut devient le bandeau, vidéo ou non. */
  dock: (): void => run((engine) => engine.setDisplay('pill')),
  expand: (): void => run((engine) => engine.setDisplay('full')),
  /** La pastille repliée en bulle déplaçable (#8046, `CallBubbleView.swift`). */
  collapse: (): void => run((engine) => engine.setDisplay('bubble')),
  toggleCaptions: (): void => run((engine) => engine.toggleCaptions()),
  /** Un effet de ma vidéo a changé (#8442) : la piste envoyée le suit. */
  refreshEffects: (): void => run((engine) => engine.refreshEffects()),
  answerWaiting: (): void => run((engine) => engine.answerWaiting()),
  declineWaiting: (): void => run((engine) => engine.declineWaiting()),
  retry: (): void => run((engine) => engine.retry()),
  dismiss: (): void => run((engine) => engine.dismiss()),
  /** La note d'après-appel (#8072). */
  rate: (rating: CallFeedbackRating, issues: readonly CallFeedbackIssue[]): void => run((engine) => engine.rate(rating, issues)),
  skipRating: (): void => run((engine) => engine.skipRating()),
  /** Faire sonner un ami dans l'appel en cours (#8433). */
  invite: (person: DecodedPerson): void => run((engine) => engine.invite(person)),
  /** Couper le micro d'un participant (#8438). */
  muteParticipant: (userId: string): void => run((engine) => engine.muteParticipant(userId)),
  /** Réagir (#8439). */
  react: (emoji: CallReactionEmoji): void => run((engine) => engine.react(emoji)),
};
