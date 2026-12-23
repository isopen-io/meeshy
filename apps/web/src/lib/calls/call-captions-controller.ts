import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import {
  captionOrigin,
  captureAction,
  decodeChannelMessage,
  decodeTranscriptionActive,
  decodeTranslatedSegment,
  mergeCaption,
  nextCaptionsMode,
  segmentEvent,
  someoneListens,
  transcriptEntryMessage,
  type CallCaption,
  type TranscriptionState,
  type Utterance,
} from './call-captions';
import { transcriptionPermissionRoute, type TranscriptionPermission } from './call-transcription-permission';
import type { ActiveCall } from './call-store';

/**
 * **LES SOUS-TITRES D'UN APPEL, VIVANTS** (#8048) — un contrôleur par appel,
 * construit par le moteur au premier besoin (`engine.ts` › `captions()`), chargé
 * à la demande (`call-captions-runtime.ts`, `budgets.json` › `call_captions`).
 *
 * Il tient les deux sens :
 *  - **recevoir** — `call:translated-segment` (traduit par la passerelle pour CE
 *    lecteur, `call-transcription-relay.ts`) et les entrées P2P du canal de
 *    données `transcription`, fusionnés en un journal ; `call:transcription-active`
 *    d'un pair ;
 *  - **émettre** — la reconnaissance vocale du navigateur transcrit MON micro
 *    dès que quelqu'un écoute ; chaque révision part en P2P, chaque final part
 *    AUSSI par `call:transcription-segment` (la passerelle le traduit, le relaie
 *    et le grave pour la transcription d'après l'appel). Même partage qu'iOS
 *    (`CallTranscriptionService.emitFinalSegment` / `emitPartialEntry`) : le
 *    socket, borné par la passerelle, ne porte jamais un partiel.
 */

export const CHANNEL_PING_MS = 15_000;

export type SpeechResult = { readonly text: string; readonly isFinal: boolean; readonly confidence: number };

export type SpeechCapture = { readonly stop: () => void };

/** La reconnaissance vocale : rend la capture en cours ; `onFailure` la dit perdue (refus, langue ou service indisponible). */
export type SpeechSource = (options: {
  readonly language: string;
  readonly onResult: (result: SpeechResult) => void;
  readonly onFailure: (reason: 'denied' | 'unavailable') => void;
}) => SpeechCapture;

/** Ce que le moteur prête à un contrôleur : l'appel, son magasin, le socket, l'horloge. */
export type CaptionsContext = {
  readonly callId: string;
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  readonly emit: (event: string, payload: unknown) => void;
  readonly viewerId: () => string;
  /** L'horloge MURALE : l'heure d'une ligne (`at`), qui range le journal et s'affiche. */
  readonly now: () => number;
  readonly repeat: (fn: () => void, ms: number) => unknown;
  readonly stopRepeat: (handle: unknown) => void;
  /** Des sous-titres ont été AFFICHÉS — `call:analytics` › `transcriptionUsed` (#8047). */
  readonly shown: () => void;
  /** Le pair `userId` a raccroché EN BANDE (`{"type":"bye"}`), avant le `call:ended` ou le `call:participant-left` de la passerelle. */
  readonly bye: (userId: string) => void;
};

export type CaptionsPort = {
  readonly receive: (event: string, payload: unknown) => void;
  readonly toggle: () => void;
  /** Mon micro vient d'être coupé ou rallumé (#8475) : micro coupé, rien ne se capte ni ne part. */
  readonly micChanged: () => void;
  /** Le canal de données `transcription` d'un lien — créé par l'offrant, reçu par l'autre. */
  readonly attach: (userId: string, channel: RTCDataChannel) => void;
  /** Fin de l'appel ; `bye` prévient les pairs en bande (raccroché local). */
  readonly stop: (bye: boolean) => void;
};

export type CaptionsDeps = {
  /** `null` : le navigateur ne transcrit pas — on reçoit quand même. */
  readonly speech: SpeechSource | null;
  /** La langue parlée : le rang 1 du Prisme du lecteur. */
  readonly language: () => string;
  /** Le Prisme du lecteur, ordonné (`resolveReaderLanguages`) : ce qui sépare une phrase qu'il lit déjà d'une langue étrangère. */
  readonly prism: () => readonly string[];
  readonly viewerName: () => string;
  readonly newId: () => string;
  /** L'horloge MONOTONE (`performance.now()`) : l'échéance de l'attente d'une traduction, qu'un saut de l'horloge murale ne déplace pas (#20298). Portée par le chunk des sous-titres, pas par le moteur. */
  readonly elapsed: () => number;
  /**
   * La passerelle peut-elle entendre ce qui se dit dans cette conversation
   * (#13720) ? Faux pour une conversation chiffrée de bout en bout, vue comme
   * telle ou au régime inconnu : rien ne s'annonce, rien ne se capte, aucun
   * segment ne part — le panneau dit pourquoi (`sealed`).
   */
  readonly serverMayHearCaptions: (conversationId: string) => boolean;
  /**
   * L'autorisation de transcrire MA voix (#24380) : l'accord retenu par le lecteur (D-270, jamais la permission du
   * micro), sa demande, et la demande posée dans la plaque de l'appel (`ask` rend la réponse du lecteur). Absentes :
   * autorisée d'emblée. Un refus du moteur de reconnaissance remonte par `onFailure` de la capture.
   */
  readonly permission?: () => TranscriptionPermission;
  readonly requestPermission?: () => Promise<TranscriptionPermission>;
  /** Prévient quand cette autorisation est retirée en plein appel (#26037) ; rend le désabonnement. */
  readonly watchWithdrawal?: (onWithdrawn: () => void) => () => void;
  readonly ask?: (answer: (accepted: boolean) => void) => void;
  readonly cancelAsk?: () => void;
  /**
   * Résolue quand `permission` porte sa réponse, si elle arrive APRÈS le premier besoin (le contrôleur naît d'un
   * segment ou d'un geste) : d'ici là, rien ne se demande, ni dans la plaque ni au système. Absente : connue.
   */
  readonly permissionKnown?: Promise<unknown>;
};

export function createCaptions(ctx: CaptionsContext, deps: CaptionsDeps): CaptionsPort {
  const channels = new Map<string, RTCDataChannel>();
  let capture: SpeechCapture | null = null;
  let captureStartedAt = 0;
  let utterance: { readonly id: string; readonly startMs: number; readonly at: number } | null = null;
  let ping: unknown = null;
  let stopped = false;
  let asking = false;
  let requesting = false;
  let permissionKnown = deps.permissionKnown === undefined;
  let waitingPermission = false;
  /** Accord retiré pendant CET appel : mon panneau resté ouvert ne le redonne pas, seul un nouveau geste le fait. */
  let withdrawn = false;

  const live = (): ActiveCall | null => {
    const call = ctx.read();
    return call !== null && call.callId === ctx.callId && call.phase.kind !== 'ended' ? call : null;
  };
  const patch = (fn: (call: ActiveCall) => ActiveCall): void => ctx.update((call) => (call.callId === ctx.callId ? fn(call) : call));
  const setState = (transcription: TranscriptionState): void => patch((call) => (call.transcription === transcription ? call : { ...call, transcription }));

  const serverMayHear = (call: ActiveCall | null): boolean => call !== null && deps.serverMayHearCaptions(call.conversationId);

  const add = (caption: CallCaption): void => {
    patch((call) => ({ ...call, captions: mergeCaption(call.captions, caption) }));
    if (!caption.mine && live()?.captionsMode !== 'off') ctx.shown();
  };

  const broadcast = (message: unknown): void => {
    const raw = JSON.stringify(message);
    for (const channel of channels.values()) {
      if (channel.readyState !== 'open') continue;
      try {
        channel.send(raw);
      } catch {
        /* Un canal qui se ferme sous la main : le relais socket porte le final. */
      }
    }
  };

  const onResult = (result: SpeechResult): void => {
    const said = result.text.trim();
    if (stopped || capture === null || said === '') return;
    if (deps.permission !== undefined && deps.permission() !== 'authorized') {
      withdraw();
      return;
    }
    if (!serverMayHear(live())) {
      stopCapture();
      setState('sealed');
      return;
    }
    const now = ctx.now();
    const current = utterance ?? { id: deps.newId(), startMs: now - captureStartedAt, at: now };
    utterance = result.isFinal ? null : current;
    const spoken: Utterance = {
      id: current.id,
      callId: ctx.callId,
      speakerId: ctx.viewerId(),
      speakerName: deps.viewerName(),
      text: said,
      language: deps.language(),
      confidence: result.confidence,
      startMs: current.startMs,
      endMs: now - captureStartedAt,
      capturedAtMs: current.at,
      isFinal: result.isFinal,
    };
    add({ id: spoken.id, speakerId: spoken.speakerId, speakerName: spoken.speakerName, original: said, translated: null, pair: null, isFinal: result.isFinal, at: current.at, mine: true });
    broadcast(transcriptEntryMessage(spoken));
    if (result.isFinal) ctx.emit(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT, segmentEvent(spoken));
  };

  const stopCapture = (): void => {
    capture?.stop();
    capture = null;
    utterance = null;
  };

  const requestSystem = (): void => {
    if (requesting || deps.requestPermission === undefined) return;
    requesting = true;
    void deps.requestPermission().then((permission) => {
      requesting = false;
      if (stopped) return;
      if (permission === 'authorized') {
        withdrawn = false;
        reconcile();
      }
      if (permission === 'denied') setState('denied');
    });
  };

  const askInPlaque = (): void => {
    if (asking || deps.ask === undefined) return;
    asking = true;
    deps.ask((accepted) => {
      asking = false;
      if (accepted && !stopped) requestSystem();
    });
  };

  const reconcile = (): void => {
    const call = live();
    if (call !== null && !serverMayHear(call)) {
      stopCapture();
      setState('sealed');
      return;
    }
    const mode = call === null || withdrawn ? 'off' : call.captionsMode;
    const listening = call !== null && !stopped && !call.micMuted && someoneListens({ mode, peers: call.captionPeers, members: call.members });
    const action = captureAction(listening, capture !== null);
    if (action === 'stop') {
      stopCapture();
      setState('idle');
      return;
    }
    if (action !== 'start' || call === null) return;
    const route = transcriptionPermissionRoute({
      permission: call.transcription === 'denied' ? 'denied' : (deps.permission?.() ?? 'authorized'),
      localPanelOpen: mode !== 'off',
      supported: deps.speech !== null && call.transcription !== 'unsupported',
    });
    if ((route === 'askInPlaque' || route === 'askSystem') && !permissionKnown) {
      waitingPermission = true;
      return;
    }
    if (route === 'unsupported') setState('unsupported');
    if (route === 'askInPlaque') askInPlaque();
    if (route === 'askSystem') requestSystem();
    if (route !== 'capture') return;
    if (deps.speech === null) return;
    captureStartedAt = ctx.now();
    let started: SpeechCapture | null = null;
    let failed = false;
    started = deps.speech({
      language: deps.language(),
      onResult,
      onFailure: (reason) => {
        failed = true;
        if (started !== null && capture === started) stopCapture();
        setState(reason === 'denied' ? 'denied' : 'unsupported');
      },
    });
    if (failed) return;
    capture = started;
    setState('listening');
  };

  const withdraw = (): void => {
    if (stopped) return;
    withdrawn = true;
    stopCapture();
    if (live()?.transcription === 'listening') setState('idle');
    reconcile();
  };
  const unwatch = deps.watchWithdrawal?.(withdraw);

  const onChannel = (userId: string, raw: unknown): void => {
    const message = decodeChannelMessage(raw);
    if (message === null || stopped) return;
    if (message.kind === 'bye') {
      ctx.bye(userId);
      return;
    }
    const call = live();
    if (call === null || message.callId !== ctx.callId) return;
    const origin = captionOrigin({ language: message.language, isFinal: message.isFinal, translated: null, prism: deps.prism(), received: deps.elapsed() });
    add({ id: message.id, speakerId: userId, speakerName: call.members[userId]?.name || message.speakerName, original: message.text, translated: null, pair: null, origin, isFinal: message.isFinal, at: message.at > 0 ? message.at : ctx.now(), mine: false });
  };

  const onTranslated = (payload: unknown): void => {
    const decoded = decodeTranslatedSegment(payload);
    const call = live();
    if (decoded === null || call === null || decoded.callId !== ctx.callId || decoded.caption.speakerId === ctx.viewerId()) return;
    const speakerName = decoded.speakerName ?? call.members[decoded.caption.speakerId]?.name ?? '';
    const origin = captionOrigin({ language: decoded.language, isFinal: decoded.caption.isFinal, translated: decoded.caption.translated, prism: deps.prism(), received: deps.elapsed() });
    add({ ...decoded.caption, speakerName, origin, at: decoded.caption.at > 0 ? decoded.caption.at : ctx.now(), mine: false });
  };

  const onActive = (payload: unknown): void => {
    const signal = decodeTranscriptionActive(payload);
    if (signal === null || signal.callId !== ctx.callId || signal.speakerId === ctx.viewerId()) return;
    patch((call) => {
      const others = call.captionPeers.filter((peer) => peer !== signal.speakerId);
      return { ...call, captionPeers: signal.active ? [...others, signal.speakerId] : others };
    });
    reconcile();
  };

  if (deps.speech === null) setState('unsupported');
  void deps.permissionKnown?.then(() => {
    permissionKnown = true;
    if (!waitingPermission || stopped) return;
    waitingPermission = false;
    reconcile();
  });

  return {
    receive: (event, payload) => {
      if (stopped) return;
      if (event === SERVER_EVENTS.CALL_TRANSLATED_SEGMENT) onTranslated(payload);
      if (event === SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE) onActive(payload);
    },
    toggle: () => {
      const call = live();
      if (call === null || stopped) return;
      const next = nextCaptionsMode(call.captionsMode);
      if (call.captionsMode === 'off') withdrawn = false;
      patch((current) => ({ ...current, captionsMode: next }));
      if ((call.captionsMode === 'off') !== (next === 'off') && serverMayHear(call)) ctx.emit(CLIENT_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: ctx.callId, active: next !== 'off' });
      if (next !== 'off' && call.captions.some((caption) => !caption.mine)) ctx.shown();
      reconcile();
    },
    micChanged: () => {
      if (!stopped) reconcile();
    },
    attach: (userId, channel) => {
      if (stopped) return;
      channels.set(userId, channel);
      channel.onmessage = (event: MessageEvent) => onChannel(userId, event.data);
      channel.onclose = () => {
        if (channels.get(userId) === channel) channels.delete(userId);
      };
      ping ??= ctx.repeat(() => broadcast({ type: 'ping' }), CHANNEL_PING_MS);
    },
    stop: (bye) => {
      if (stopped) return;
      if (bye) broadcast({ type: 'bye', reason: 'completed' });
      stopped = true;
      unwatch?.();
      deps.cancelAsk?.();
      stopCapture();
      if (ping !== null) ctx.stopRepeat(ping);
      ping = null;
      for (const channel of channels.values()) {
        channel.onmessage = null;
        channel.onclose = null;
      }
      channels.clear();
    },
  };
}
