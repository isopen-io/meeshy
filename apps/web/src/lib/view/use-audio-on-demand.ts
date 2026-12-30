import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';

import { transcriptTranslationTracks } from '@meeshy/shared/types/attachment-audio';

import { requestAttachmentTranscription } from '@/lib/api/attachment-processing';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import {
  TRANSCRIPTION_STAGE,
  failedStagesOf,
  mediaProcessingFailures,
  type MediaProcessingFailuresApi,
} from '@/lib/api/media-processing-failures';
import type { Attachment } from '@/lib/api/types';

import { withSupplied, type SuppliedTranscription } from './audio-on-demand';
import { useMountedState } from '@/lib/view/use-mounted-state';

/**
 * TRANSCRIRE DEPUIS LE LECTEUR (#9256) — l'état de la demande, miroir de
 * `requestServerTranscription` (`AudioFullscreenView` iOS). Une TRADUCTION se
 * demande par la feuille unique du message (#26318), jamais d'ici.
 *
 * `served` est la pièce ENRICHIE de ce que le lecteur a obtenu — c'est elle,
 * et elle seule, que la page remet à `electAudio` : une descente du Prisme
 * pour le texte et la piste. Une demande « en cours » le reste jusqu'à ce que
 * la pièce porte le résultat, qu'il vienne de la réponse ou du temps réel
 * (`message:attachment-updated`).
 */
export type AudioOnDemandNotice = 'media.audio.transcribe_failed';

/**
 * LE PLAFOND D'UNE DEMANDE MISE EN FILE (#10629) — la passerelle répond
 * `processing` et le résultat n'arrive que par le temps réel. S'il n'arrive
 * pas (traducteur arrêté, socket coupée), l'attente se lève au lieu de figer
 * le bouton, et la demande se refait. 90 s (#10759) : un plafond de SILENCE
 * réel, jamais de latence — Whisper met ~25 s sur staging pour un vocal de
 * 4 s, et l'ancien plafond de 20 s rendait « Transcrire » pendant que la tâche
 * tournait encore. L'arrivée du résultat (`audio:transcription-ready`, greffé
 * sur la pièce) lève l'attente dès qu'elle arrive.
 */
export const ON_DEMAND_STALL_MS = 90_000;

export type AudioOnDemand = {
  readonly served: Attachment;
  /** La langue de la pièce : celle de sa transcription, sinon celle du message. */
  readonly originalLanguage: string;
  /** Les versions qu'on peut ÉCOUTER : l'original et chaque traduction qui porte une piste. */
  readonly versions: readonly string[];
  readonly transcribing: boolean;
  /** La zone « Transcrire » a un effet : pas de transcription servie, et le serveur lit le vocal. */
  readonly canTranscribe: boolean;
  /** « Retranscrire » a un effet (#21749) : une transcription est servie, et le serveur lit le vocal. */
  readonly canRetranscribe: boolean;
  readonly notice: AudioOnDemandNotice | null;
  readonly transcribe: () => void;
};

const TRANSCRIPTION_KEY = '#transcription';

export function useAudioOnDemand({
  attachment,
  fallbackLanguage,
  deps,
  stallAfterMs = ON_DEMAND_STALL_MS,
  transcribable = true,
  failures = mediaProcessingFailures,
}: {
  readonly attachment: Attachment;
  readonly fallbackLanguage: string;
  readonly deps?: ConversationsDeps;
  readonly stallAfterMs?: number;
  /** Le serveur peut lire ce vocal (#10700) ; faux ⇒ « Transcrire » n'est pas offert. */
  readonly transcribable?: boolean;
  /** Les pannes DITES par le temps réel (#18537) — injectable, le défaut est le magasin du processus. */
  readonly failures?: MediaProcessingFailuresApi;
}): AudioOnDemand {
  const [supplied, setSupplied] = useMountedState<SuppliedTranscription>(null);
  /**
   * LA TRANSCRIPTION QU'ON A DEMANDÉ DE REMPLACER (#21749) — `undefined` tant que
   * rien n'est demandé, `null` pour une première transcription, la transcription
   * servie pour une retranscription. L'attente dure tant que la pièce sert
   * encore celle-là.
   */
  const [transcribeAskedOver, setTranscribeAskedOver] = useMountedState<NonNullable<Attachment['transcription']> | null | undefined>(undefined);
  const [notice, setNotice] = useMountedState<AudioOnDemandNotice | null>(null);
  const [stalled, setStalled] = useState<readonly string[]>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const stallLater = (key: string): void => {
    timers.current = [...timers.current, setTimeout(() => setStalled((current) => [...current.filter((k) => k !== key), key]), stallAfterMs)];
  };
  const unstall = (key: string): void => setStalled((current) => current.filter((k) => k !== key));

  /**
   * LES PANNES QUE LA PASSERELLE A DITES (#18537). Abonnement par PIÈCE, sur une
   * référence stable à vide (`failedStagesOf`) : un sélecteur qui rendrait un
   * tableau neuf à chaque rendu rendrait sans fin.
   */
  const failedStages = useStore(failures, (state) => failedStagesOf(state, attachment.id));
  const transcriptionFailed = failedStages.includes(TRANSCRIPTION_STAGE);

  const served = useMemo(() => withSupplied(attachment, supplied), [attachment, supplied]);
  const originalLanguage = served.transcription?.language ?? fallbackLanguage;
  const versions = useMemo(
    () => [...new Set([originalLanguage, ...Object.keys(transcriptTranslationTracks(served.translations))])].filter((code) => code !== ''),
    [originalLanguage, served.translations],
  );
  /**
   * L'ATTENTE SE LÈVE SUR DEUX FAITS DISJOINTS, et il faut les tenir tous les
   * deux : une PREUVE de panne (le temps réel, en ~1 s) ou son ABSENCE prolongée
   * (`stalled`, le plafond de 90 s — socket coupée, traducteur muet). Retirer le
   * second parce que le premier existe rendrait le bouton figé pour toujours
   * exactement quand le signal ne peut pas arriver.
   */
  const servedTranscription = served.transcription ?? null;
  const transcribing = transcribeAskedOver !== undefined && servedTranscription === transcribeAskedOver && !stalled.includes(TRANSCRIPTION_KEY) && !transcriptionFailed;
  const transport = deps ?? apiDeps;

  /**
   * LA PHRASE DE LA PANNE — le `notice` qu'un refus de REQUÊTE posait déjà, servi
   * désormais aussi par le temps réel. Le verdict du temps réel PRIME sur l'état
   * local : il est la seule preuve d'une panne SURVENUE APRÈS la mise en file, et
   * un `notice` local nul était l'état nominal d'une demande acceptée.
   */
  const servedNotice: AudioOnDemandNotice | null = transcriptionFailed ? 'media.audio.transcribe_failed' : notice;

  const transcribe = (): void => {
    if (transcribing) return;
    setNotice(null);
    const force = servedTranscription !== null;
    setTranscribeAskedOver(servedTranscription);
    unstall(TRANSCRIPTION_KEY);
    /* Une demande NEUVE efface le verdict de la précédente, sinon le second essai n'affiche jamais son attente. */
    failures.getState().cleared(attachment.id, TRANSCRIPTION_STAGE);
    void requestAttachmentTranscription({ ...transport, attachmentId: attachment.id, force }).then((result) => {
      if (!result.ok) {
        setTranscribeAskedOver(undefined);
        setNotice('media.audio.transcribe_failed');
        return;
      }
      const transcription = result.data.transcription;
      if (transcription !== null && !force) setSupplied(transcription);
      else stallLater(TRANSCRIPTION_KEY);
    });
  };

  return {
    served,
    originalLanguage,
    versions,
    transcribing,
    canTranscribe: transcribable && servedTranscription === null,
    canRetranscribe: transcribable && servedTranscription !== null,
    notice: servedNotice,
    transcribe,
  };
}
