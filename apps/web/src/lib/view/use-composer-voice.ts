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
 */
export type ComposerVoice = {
  readonly hold: ReturnType<typeof useVoiceHold>;
  readonly mark: VoiceMark;
  readonly sendNow: () => void;
  readonly stopToTray: () => void;
};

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
  /* Un second Envoyer (ou Entrée) pendant l'arrêt ne relance pas un arrêt : il n'y a qu'une prise, donc qu'un message. */
  const stopping = useRef(false);
  const sendNow = () => {
    if (stopping.current) return;
    stopping.current = true;
    void recorder
      .stop()
      .then(sendWith)
      .finally(() => {
        stopping.current = false;
      });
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
      if (decision === 'cancel') recorder.cancel();
      if (decision === 'send') sendNow();
    },
  });
  return {
    hold,
    mark: voiceMark(fingerDown),
    sendNow,
    /** ARRÊTER → JOINDRE — le vocal rejoint le tiroir, la composition continue (`stopRecordingToAttachment`, iOS). */
    stopToTray: () => {
      void recorder.stop().then((attachment) => {
        if (attachment !== null) attach(attachment);
      });
    },
  };
}
