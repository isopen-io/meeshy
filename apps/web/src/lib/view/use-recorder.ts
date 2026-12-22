import { useCallback, useEffect, useRef, useState } from 'react';

import { callStore, isCallLive } from '@/lib/calls/call-store';
import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';
import { speechRecorderOptionsOf } from '@/lib/media/recording-codec';

import { useCaptureLimitWatch } from './capture-countdown';
import { shellMicrophoneHold, type MicrophoneHold } from './shell-microphone';

/**
 * LE MICRO, DERRIÈRE UNE INTERFACE BOUCHONNABLE (#5668) — miroir
 * `AudioRecorderManager.swift`. `idle → requesting → recording → idle`, ou
 * `refused`/`unsupported` sur un échec de permission/environnement. Le
 * moteur RÉEL (`createBrowserRecorderEngine`) n'est appelé par AUCUN témoin :
 * ils injectent un `RecorderEngine` de test.
 */
export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'refused' | 'unsupported';

export type RecorderState = {
  readonly status: RecorderStatus;
  /** ms écoulées depuis `start()` — 0 hors `recording`. */
  readonly durationMs: number;
  /** Les 15 DERNIERS niveaux [0..1] — miroir `AudioRecorderManager.swift:12`
   * (15 valeurs, `RMS` temporel), `aria-hidden` côté vue. */
  readonly levels: readonly number[];
};

export const RECORDER_IDLE_STATE: RecorderState = { status: 'idle', durationMs: 0, levels: [] };

/**
 * `stopRecordingToAttachment`/`+AttachmentHandlers.swift:118-121` — sous ce
 * seuil, ARRÊTER ANNULE : jamais un enregistrement de 0,2 s joint au message.
 */
export const MIN_SENDABLE_DURATION_MS = 500;
const TICK_MS = 100;
const MAX_LEVELS = 15;

export type RecorderEngineResult =
  | { readonly ok: true; readonly stream: MediaStream }
  | { readonly ok: false; readonly reason: 'refused' | 'unsupported' };

export type RecorderEngine = {
  readonly requestStream: () => Promise<RecorderEngineResult>;
  readonly start: (stream: MediaStream, onLevel: (level: number) => void) => void;
  readonly stop: () => Promise<{ readonly blob: Blob; readonly mimeType: string }>;
  readonly release: (stream: MediaStream) => void;
};

function speechRecorderOptions(): MediaRecorderOptions {
  return speechRecorderOptionsOf('audio', (candidate) => typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidate));
}

/**
 * LE MOTEUR NAVIGATEUR RÉEL — `getUserMedia` + `MediaRecorder` +
 * `AnalyserNode` (RMS temporel échantillonné toutes les 50 ms, miroir
 * `AudioRecorderManager.swift:128-130`). Seul `recording-codec-wiring.test.ts`
 * le construit, sous un `MediaRecorder` simulé, pour relever ses options.
 */
export function createBrowserRecorderEngine(): RecorderEngine {
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let audioContext: AudioContext | null = null;
  let meterHandle: number | undefined;
  let stopping: { readonly recorder: MediaRecorder; readonly promise: Promise<{ readonly blob: Blob; readonly mimeType: string }> } | null = null;

  return {
    async requestStream() {
      if (
        typeof navigator === 'undefined' ||
        navigator.mediaDevices?.getUserMedia === undefined ||
        typeof MediaRecorder === 'undefined'
      ) {
        return { ok: false, reason: 'unsupported' };
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        return { ok: true, stream };
      } catch (error) {
        // Défaut 5 (revue #5668) : `error.name` PROJETÉ, jamais écrasé en
        // un seul motif. `NotAllowedError`/`PermissionDeniedError`/
        // `SecurityError` sont un vrai REFUS (réglages à changer, le
        // "Réessayer" peut aboutir) ; tout le reste — `NotFoundError`
        // (aucun micro), `NotReadableError` (micro pris par une autre app),
        // `OverconstrainedError`, `NotSupportedError`, `AbortError` — n'a
        // AUCUNE chance d'aboutir en réessayant : c'est `unsupported`, dont
        // la bande ne montre pas de « Réessayer » (composer.tsx:124-125).
        const name = error instanceof DOMException ? error.name : undefined;
        const isRefusal = name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
        return { ok: false, reason: isRefusal ? 'refused' : 'unsupported' };
      }
    },
    start(stream, onLevel) {
      chunks = [];
      recorder = new MediaRecorder(stream, speechRecorderOptions());
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.start();

      const AudioContextCtor =
        window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextCtor !== undefined) {
        audioContext = new AudioContextCtor();
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const sample = () => {
          analyser.getByteTimeDomainData(data);
          let sumSquares = 0;
          for (const value of data) {
            const normalized = (value - 128) / 128;
            sumSquares += normalized * normalized;
          }
          onLevel(Math.min(1, Math.sqrt(sumSquares / data.length) * 4));
          meterHandle = window.setTimeout(sample, 50);
        };
        sample();
      }
    },
    /*
     * UN SEUL ARRÊT EN VOL PAR ENREGISTREUR (revue de #24570) — un second appel pendant la latence de l'arrêt (86 ms
     * mesurés, 371 ms sur un téléphone moyen) rend la MÊME promesse : réécrire `onstop` orphelinait la première, et
     * `stop()` sur un enregistreur inactif lève `InvalidStateError` sur certains moteurs. L'arrêt ne rejette jamais.
     */
    stop() {
      if (stopping !== null && stopping.recorder === recorder) return stopping.promise;
      if (meterHandle !== undefined) {
        window.clearTimeout(meterHandle);
        meterHandle = undefined;
      }
      if (audioContext !== null) {
        void audioContext.close();
        audioContext = null;
      }
      const current = recorder;
      if (current === null) return Promise.resolve({ blob: new Blob([], { type: 'audio/webm' }), mimeType: 'audio/webm' });
      const mimeType = current.mimeType || 'audio/webm';
      const taken = chunks;
      const finished: { release: () => void } = { release: () => undefined };
      const promise = new Promise<{ readonly blob: Blob; readonly mimeType: string }>((resolve) => {
        finished.release = () => {
          if (stopping?.recorder === current) stopping = null;
          if (recorder === current) recorder = null;
          resolve({ blob: new Blob(taken, { type: mimeType }), mimeType });
        };
      });
      stopping = { recorder: current, promise };
      current.onstop = () => finished.release();
      try {
        if (current.state === 'inactive') finished.release();
        else current.stop();
      } catch {
        finished.release();
      }
      return promise;
    },
    release(stream) {
      for (const track of stream.getTracks()) track.stop();
    },
  };
}

function extensionFor(mimeType: string): string {
  return mimeType.includes('mp4') ? 'm4a' : 'webm';
}

/**
 * L'ENVIRONNEMENT PEUT-IL ENREGISTRER ? (revue-correction #5668) — la
 * question se pose AVANT de rendre le micro, pas après l'avoir tapé : sans
 * `MediaRecorder` ni `getUserMedia` (contexte non sécurisé, navigateur
 * ancien), la porte ne mène nulle part, donc elle ne se rend pas — loi 4,
 * et la lettre de la spécification #5668 (« le micro n'est PAS rendu »).
 * `unsupported` reste un état du hook pour le cas RÉSIDUEL où la sonde passe
 * et le moteur échoue quand même.
 */
export function recordingSupported(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices?.getUserMedia !== undefined
  );
}

export type RecordingLimit = {
  readonly maxMs: number;
  readonly onReached: (attachment: PendingAttachment) => void;
};

export type RecorderTake = { readonly voicemailCallId: string };

export function useRecorder(params?: {
  readonly engine?: RecorderEngine;
  readonly now?: () => number;
  /** Injectable — le défaut pose un VRAI `setInterval`. Un témoin passe une
   * fonction qui capture le callback et le rejoue manuellement, plutôt que
   * d'attendre un délai réel (déterministe, aucun `sleep`). */
  readonly interval?: (callback: () => void, ms: number) => () => void;
  /** La coque tient le micro tant qu'on capte (#9238) — injectable, le
   * défaut ne fait rien hors de la coque Android. */
  readonly microphone?: MicrophoneHold;
  readonly limit?: RecordingLimit;
  /** Où va la prise que l'arrivée d'un appel arrête (#25901) ; à défaut, là où va celle que la limite arrête. */
  readonly onCallTake?: (attachment: PendingAttachment) => void;
  /** Injectable : le magasin d'appel que l'enregistreur écoute (défaut : celui de l'application). */
  readonly callStoreApi?: Pick<typeof callStore, 'getState' | 'subscribe'>;
}): {
  readonly state: RecorderState;
  /** `take.voicemailCallId` (#21180) : cette prise est la messagerie de cet appel manqué, la suivante redevient un vocal. */
  readonly start: (take?: RecorderTake) => void;
  readonly cancel: () => void;
  /**
   * FERME la bande de refus (revue-correction #5668) — un état `refused` /
   * `unsupported` restait affiché POUR TOUJOURS : aucun geste ne le levait,
   * et la bande mangeait une ligne au-dessus du champ jusqu'au rechargement
   * de la page. Le miroir iOS est un TOAST, qui expire de lui-même
   * (`AudioRecorderManager.swift:136-157`) ; sur le web, la sortie est
   * EXPLICITE — « Fermer », comme la spécification #5668 § 0 le demandait.
   */
  readonly reset: () => void;
  /** Arrête l'enregistrement et rend le `PendingAttachment` — `null` si la
   * durée est SOUS le seuil (§0 : « ARRÊTER ANNULE », jamais un
   * enregistrement fantôme). */
  readonly stop: () => Promise<PendingAttachment | null>;
} {
  /**
   * MOTEUR CONSTRUIT UNE FOIS, PAS À CHAQUE RENDU (revue-correction #5668) —
   * l'argument de `useRef` est ÉVALUÉ à chaque rendu même si seule la
   * première valeur est retenue : `createBrowserRecorderEngine()` fabriquait
   * donc quatre fermetures et un objet à CHAQUE frappe de touche du
   * composeur, jetés dans la foulée. La construction paresseuse est le motif
   * qu'iront copier les trente écrans suivants ; l'écriture naïve, non.
   */
  const engineRef = useRef<RecorderEngine | null>(null);
  if (engineRef.current === null) engineRef.current = params?.engine ?? createBrowserRecorderEngine();
  const engine = engineRef.current;
  const now = params?.now ?? Date.now;
  const intervalRef = useRef<((callback: () => void, ms: number) => () => void) | null>(null);
  if (intervalRef.current === null) {
    intervalRef.current =
      params?.interval ??
      ((callback: () => void, ms: number) => {
        const id = window.setInterval(callback, ms);
        return () => window.clearInterval(id);
      });
  }
  const scheduleInterval = intervalRef.current;
  const microphoneRef = useRef<MicrophoneHold | null>(null);
  if (microphoneRef.current === null) microphoneRef.current = params?.microphone ?? shellMicrophoneHold();
  const microphone = microphoneRef.current;
  const heldRef = useRef(false);
  const releaseMicrophone = useCallback(() => {
    if (!heldRef.current) return;
    heldRef.current = false;
    microphone.release();
  }, [microphone]);

  const [state, setState] = useState<RecorderState>(RECORDER_IDLE_STATE);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const cancelIntervalRef = useRef<(() => void) | null>(null);
  /**
   * GARDE DE RÉ-ENTRANCE (défaut 6, revue #5668) — `true` DÈS l'appel
   * synchrone de `start()`, `false` seulement au retour à un état où une
   * nouvelle captation est légitime (échec, annulation, arrêt, reset). Un
   * second tap pendant `requesting` (la fenêtre où le bouton est encore
   * rendu, `aria-busy` seulement) ne relance donc PAS `requestStream()` :
   * sans cette garde, `streamRef.current` était ÉCRASÉ par la seconde
   * captation et la première piste micro restait ouverte pour toute la
   * session — un témoin système de captation allumé après annulation.
   */
  const activeRef = useRef(false);
  /**
   * LA DEMANDE EN COURS (#12874) — dans la coque Android, `requesting` couvre
   * la permission native : on annule ou on quitte le fil avant que le flux
   * n'arrive. Chaque `start()` prend un numéro ; annuler, fermer ou démonter
   * en change, et un flux rendu à une demande périmée est relâché sans rien
   * démarrer — ni `MediaRecorder`, ni le service micro de la coque.
   */
  const attemptRef = useRef(0);
  const takeRef = useRef<RecorderTake | null>(null);

  const stopMetering = useCallback(() => {
    cancelIntervalRef.current?.();
    cancelIntervalRef.current = null;
  }, []);

  // Nettoyage au DÉMONTAGE — un composeur fermé pendant un enregistrement ne
  // laisse ni minuteur ni piste micro ouverte derrière lui, ni le contexte
  // audio et la boucle du vumètre que seul `engine.stop()` ferme (#12908).
  useEffect(() => {
    return () => {
      attemptRef.current += 1;
      stopMetering();
      if (streamRef.current !== null) {
        void engine.stop();
        engine.release(streamRef.current);
      }
      releaseMicrophone();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nettoyage de démontage seul, volontairement sans dépendance.
  }, []);

  const start = useCallback((take?: RecorderTake) => {
    if (activeRef.current) return; // Défaut 6 : re-entrance gardée, jamais une seconde captation.
    activeRef.current = true;
    takeRef.current = take ?? null;
    const attempt = ++attemptRef.current;
    setState({ status: 'requesting', durationMs: 0, levels: [] });
    void (async () => {
      const result = await engine.requestStream();
      if (attempt !== attemptRef.current) {
        if (result.ok) engine.release(result.stream);
        return;
      }
      if (!result.ok) {
        activeRef.current = false;
        setState({ status: result.reason, durationMs: 0, levels: [] });
        return;
      }
      // Relâchement défensif (défaut 6) : si un flux précédent est encore
      // référencé, on ne l'écrase jamais sans le relâcher d'abord.
      if (streamRef.current !== null) engine.release(streamRef.current);
      streamRef.current = result.stream;
      startedAtRef.current = now();
      setState({ status: 'recording', durationMs: 0, levels: [] });
      heldRef.current = true;
      microphone.hold();
      engine.start(result.stream, (level) => {
        setState((current) =>
          current.status === 'recording' ? { ...current, levels: [...current.levels, level].slice(-MAX_LEVELS) } : current,
        );
      });
      cancelIntervalRef.current = scheduleInterval(() => {
        setState((current) =>
          current.status === 'recording' ? { ...current, durationMs: now() - startedAtRef.current } : current,
        );
      }, TICK_MS);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now`/`scheduleInterval` sont des refs stables (injection de test).
  }, []);

  const teardown = useCallback(() => {
    attemptRef.current += 1;
    stopMetering();
    if (streamRef.current !== null) {
      engine.release(streamRef.current);
      streamRef.current = null;
    }
    releaseMicrophone();
    activeRef.current = false;
  }, [engine, stopMetering, releaseMicrophone]);

  const cancel = useCallback(() => {
    // Défaut 6 : `teardown()` couvre aussi `requesting` — un double tap qui
    // annule PENDANT la demande de permission (avant que `recording` ne
    // soit atteint) doit encore relâcher la piste si elle vient d'arriver,
    // jamais seulement quand `status === 'recording'`.
    if (state.status === 'recording' || state.status === 'requesting') {
      void engine.stop();
      teardown();
    }
    setState(RECORDER_IDLE_STATE);
  }, [engine, state.status, teardown]);

  /**
   * UN SEUL ARRÊT EN VOL PAR PRISE (revue de #24570) — un second appel pendant la latence de l'arrêt REJOINT le premier
   * (`joined`) au lieu d'en lancer un autre ; une annulation (ou une nouvelle prise) pendant le vol le fait rendre
   * `null` sans rien défaire de ce qui a suivi. L'arrêt ne rejette jamais.
   */
  const flightRef = useRef<{ readonly take: number; readonly promise: Promise<PendingAttachment | null>; readonly joined: boolean } | null>(null);
  const stop = useCallback((): Promise<PendingAttachment | null> => {
    const take = attemptRef.current;
    const flight = flightRef.current;
    if (flight !== null && flight.take === take) {
      flightRef.current = { ...flight, joined: true };
      return flight.promise;
    }
    if (state.status !== 'recording') return Promise.resolve(null);
    const durationMs = now() - startedAtRef.current;
    const promise = engine.stop().then(({ blob, mimeType }) => {
      if (take !== attemptRef.current) return null;
      teardown();
      setState(RECORDER_IDLE_STATE);
      if (durationMs < MIN_SENDABLE_DURATION_MS) return null; // ARRÊTER ANNULE.
      const file = new File([blob], `Message vocal.${extensionFor(mimeType)}`, { type: mimeType });
      const voicemailCallId = takeRef.current?.voicemailCallId;
      takeRef.current = null;
      return pendingAttachmentOf(file, { durationMs, origin: 'captured', ...(voicemailCallId === undefined ? { audioKind: 'voice' } : { audioKind: 'voicemail', voicemailCallId }) });
    }, () => {
      if (take !== attemptRef.current) return null;
      teardown();
      setState(RECORDER_IDLE_STATE);
      return null;
    });
    flightRef.current = { take, promise, joined: false };
    return promise;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now`/`teardown` stables.
  }, [state.status]);

  const reset = useCallback(() => {
    attemptRef.current += 1;
    activeRef.current = false;
    setState(RECORDER_IDLE_STATE);
  }, []);

  const limit = params?.limit;
  useCaptureLimitWatch({
    active: state.status === 'recording',
    elapsedMs: state.durationMs,
    limitMs: limit?.maxMs,
    /* La limite ne décide qu'un arrêt qu'elle est SEULE à demander : un arrêt déjà en vol, ou rejoint ensuite (Envoyer,
       ■), appartient à son appelant — sinon le même vocal partirait ET rejoindrait le tiroir. */
    onReached: () => {
      const take = attemptRef.current;
      if (flightRef.current?.take === take) return;
      void stop().then((attachment) => {
        if (attachment !== null && flightRef.current?.take === take && !flightRef.current.joined) limit?.onReached(attachment);
      });
    },
  });

  /**
   * **UN APPEL QUI COMMENCE ARRÊTE L'ENREGISTREMENT, EN GARDANT LA PRISE** (#25901, jumelle de
   * `RecorderCallGuard.stopAllForCall()` iOS, `CallManager.swift:128`) : un vocal en cours capterait la sonnerie puis la
   * voix de l'autre. Seul le passage de « pas d'appel » à « un appel vit » (sonnerie comprise) arrête ; la prise, si elle
   * dépasse le seuil, va où va celle que la limite arrête.
   */
  const callStoreApi = params?.callStoreApi ?? callStore;
  const latestRef = useRef({ state, stop, cancel, keep: params?.onCallTake ?? limit?.onReached });
  latestRef.current = { state, stop, cancel, keep: params?.onCallTake ?? limit?.onReached };
  useEffect(() => {
    let live = isCallLive(callStoreApi.getState().call);
    return callStoreApi.subscribe((next) => {
      const was = live;
      live = isCallLive(next.call);
      if (was || !live) return;
      const { state: current, stop: stopTake, cancel: cancelTake, keep } = latestRef.current;
      if (current.status === 'requesting') cancelTake();
      if (current.status !== 'recording') return;
      void stopTake().then((attachment) => {
        if (attachment !== null) keep?.(attachment);
      });
    });
  }, [callStoreApi]);

  return { state, start, cancel, stop, reset };
}
