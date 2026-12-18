import { useRef, useState } from 'react';

import type { PendingAttachment } from '@/lib/send/attachments';
import { voiceMark, voiceRelease, type VoiceMark } from '@/lib/send/composer-voice-band';

import { impact } from './haptics';
import type { useRecorder } from './use-recorder';
import { useVoiceHold } from './use-voice-hold';

/**
 * LA PRISE VOCALE DU COMPOSEUR (#24424, § I) — le micro tenu, ■ qui joint, et l'envoi qui emporte la prise.
 *
 * UN SEUL CHEMIN D'ENVOI pendant une prise : le bouton Envoyer, la touche Entrée et le relâcher du micro tenu
 * appellent `sendNow`, qui arrête la prise puis remet l'audio à `sendWith` (I8, iOS `UniversalComposerBar+Send.swift` :
 * « Envoyer (ou Retour) emporte l'audio, les images et le texte ENSEMBLE »). L'arrêt d'un `MediaRecorder` rend son
 * audio APRÈS coup : `sendWith` lit le brouillon du MOMENT où l'audio arrive, jamais celui du clic.
 *
 * UN SEUL ARRÊT EN VOL, ET LA DERNIÈRE INTENTION DÉCIDE (revue de #24570) : Envoyer, ■ et × pendant la latence de
 * l'arrêt ne relancent rien, ils CHANGENT le sort de la prise — envoyer, joindre au tiroir, ou annuler. × libère le
 * vol sur-le-champ : la prise suivante ne dépend jamais de l'arrêt de la précédente.
 */
export type ComposerVoice = {
  readonly hold: ReturnType<typeof useVoiceHold>;
  readonly mark: VoiceMark;
  readonly sendNow: () => void;
  readonly stopToTray: () => void;
  readonly cancel: () => void;
};

type StopIntent = 'send' | 'attach';
type StopFlight = { readonly id: number; readonly intent: StopIntent };

export function useComposerVoice({
  recorder,
  attach,
  sendWith,
}: {
  readonly recorder: ReturnType<typeof useRecorder>;
  readonly attach: (attachment: PendingAttachment) => void;
  readonly sendWith: (attachment: PendingAttachment | null) => void;
}): ComposerVoice {
  const [fingerDown, setFingerDown] = useState(false);
  const flight = useRef<StopFlight | null>(null);
  const flights = useRef(0);
  const settle = (id: number, attachment: PendingAttachment | null) => {
    const current = flight.current;
    if (current === null || current.id !== id) return;
    flight.current = null;
    if (current.intent === 'send') return sendWith(attachment);
    if (attachment !== null) attach(attachment);
  };
  const stopAs = (intent: StopIntent) => {
    const current = flight.current;
    if (current !== null) {
      flight.current = { id: current.id, intent };
      return;
    }
    flights.current += 1;
    const id = flights.current;
    flight.current = { id, intent };
    void recorder.stop().then(
      (attachment) => settle(id, attachment),
      () => settle(id, null),
    );
  };
  const sendNow = () => stopAs('send');
  const cancel = () => {
    flight.current = null;
    recorder.cancel();
  };
  const hold = useVoiceHold({
    start: () => {
      setFingerDown(true);
      impact('medium');
      recorder.start();
    },
    release: ({ heldMs, movedPx, interrupted }) => {
      setFingerDown(false);
      const decision = interrupted ? 'cancel' : voiceRelease({ heldMs, durationMs: recorder.state.durationMs, movedPx });
      if (decision === 'cancel') cancel();
      if (decision === 'send') sendNow();
    },
  });
  return {
    hold,
    mark: voiceMark(fingerDown),
    sendNow,
    /** ARRÊTER → JOINDRE — le vocal rejoint le tiroir, la composition continue (`stopRecordingToAttachment`, iOS). */
    stopToTray: () => stopAs('attach'),
    cancel,
  };
}
