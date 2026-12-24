import {
  CALL_RECORDING_CONSENT_TIMEOUT_MS,
  CALL_RECORDING_ERROR_CODES,
  CALL_RECORDING_STOP_REASONS,
  E2EE_RECORDING_REFUSED,
  callRecordingKindOf,
  type CallRecordingErrorCode,
  type CallRecordingKind,
  type CallRecordingStopReason,
} from '@meeshy/shared/types/call-recording';
import { CALL_RECORDING_CLIENT_EVENTS, CALL_RECORDING_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/call-recording-event-names';
import type { StoreApi } from 'zustand/vanilla';

import type { CallStoreApi } from './call-store';
import type { CallTransport } from './call-transport';

/**
 * **L'ENREGISTREMENT D'UN APPEL, CÔTÉ WEB** (#8064, D-140) — l'état que l'écran
 * lit et les trois gestes (demander, répondre, arrêter). La passerelle est
 * l'autorité : l'enregistreur ne démarre qu'à `call:recording-started`, qui
 * n'est diffusé qu'une fois TOUS les autres participants d'accord. Le module
 * est léger et chargé avec la connexion ; ce qui capte (WebAudio,
 * `MediaRecorder`, dépôt du fichier) est un chunk à part
 * (`call-recording-runtime.ts`), chargé chez l'enregistreur seul.
 */

export type CallRecordingView =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking'; readonly callId: string; readonly recordingKind: CallRecordingKind }
  | {
      readonly kind: 'pending';
      readonly callId: string;
      /** L'audio seul, ou la vidéo avec son audio (#8437) : chacun consent en le sachant. */
      readonly recordingKind: CallRecordingKind;
      readonly recordingId: string;
      readonly requesterId: string;
      readonly mine: boolean;
      readonly mustAnswer: boolean;
    }
  | {
      readonly kind: 'recording';
      readonly callId: string;
      readonly recordingKind: CallRecordingKind;
      readonly recordingId: string;
      readonly recorderId: string;
      readonly mine: boolean;
    };

export type CallRecordingNotice =
  | { readonly kind: 'stopped'; readonly reason: CallRecordingStopReason; readonly wasRecording: boolean }
  | { readonly kind: 'unavailable'; readonly code: CallRecordingErrorCode }
  | { readonly kind: 'saved' }
  | { readonly kind: 'save-failed' };

export type CallRecordingState = { readonly view: CallRecordingView; readonly notice: CallRecordingNotice | null };

export type CallRecordingStoreApi = StoreApi<CallRecordingState>;

export type CallRecordingOutcome = 'saved' | 'save-failed' | 'empty';

export type CallRecorderHandle = { readonly stop: () => Promise<CallRecordingOutcome> };

export type CallRecorderTarget = { readonly callId: string; readonly recordingId: string; readonly kind: CallRecordingKind };

export type CallRecorderStart = (target: CallRecorderTarget) => CallRecorderHandle;

export type CallRecordingDeps = {
  readonly store: CallRecordingStoreApi;
  readonly calls: CallStoreApi;
  readonly viewerId: () => string;
  readonly transport: () => CallTransport | null;
  readonly loadRecorder: () => Promise<CallRecorderStart>;
  /**
   * #12963 — le fichier part en clair au serveur : `true` seulement si le régime
   * de la conversation est CONNU et lisible par lui. Chiffrée de bout en bout,
   * ou de régime inconnu ⇒ `false` : ni demande, ni accord, ni capture.
   */
  readonly serverMayRecord: (conversationId: string) => boolean;
  readonly now: () => number;
};

export const CALL_RECORDING_SERVER_EVENT_NAMES: readonly string[] = Object.values(CALL_RECORDING_SERVER_EVENTS);

const ACK_TIMEOUT_MS = 8_000;
/** Ce que la passerelle peut tenir ouverte une demande dont l'accusé s'est perdu, plus la marge de sa diffusion (#26236, iso Android `CallRecordingRules.LOST_ASK_LIFETIME_MILLIS`). */
const LOST_ASK_LIFETIME_MS = CALL_RECORDING_CONSENT_TIMEOUT_MS + 5_000;

type Payload = Readonly<Record<string, unknown>>;

const recordOf = (value: unknown): Payload | null => (typeof value === 'object' && value !== null ? (value as Payload) : null);

const text = (payload: Payload, key: string): string | null => {
  const value = payload[key];
  return typeof value === 'string' && value !== '' ? value : null;
};

const isStopReason = (value: unknown): value is CallRecordingStopReason =>
  CALL_RECORDING_STOP_REASONS.some((reason) => reason === value);

const isErrorCode = (value: unknown): value is CallRecordingErrorCode => CALL_RECORDING_ERROR_CODES.some((code) => code === value);

const ackOf = (raw: unknown): { readonly ok: true; readonly recordingId: string } | { readonly ok: false; readonly code: CallRecordingErrorCode } => {
  const ack = recordOf(raw);
  if (ack?.success === true && typeof ack.recordingId === 'string') return { ok: true, recordingId: ack.recordingId };
  return { ok: false, code: isErrorCode(ack?.code) ? ack.code : 'INTERNAL_ERROR' };
};

const sameRecording = (view: CallRecordingView, recordingId: string): boolean =>
  (view.kind === 'pending' || view.kind === 'recording') && view.recordingId === recordingId;

export function createCallRecording(deps: CallRecordingDeps) {
  const { store } = deps;
  const set = (patch: Partial<CallRecordingState>): void => store.setState({ ...store.getState(), ...patch });
  const liveCallId = (): string | null => {
    const call = deps.calls.getState().call;
    return call === null || call.phase.kind === 'ended' ? null : call.callId;
  };

  const allowed = (): boolean => {
    const call = deps.calls.getState().call;
    return call !== null && deps.serverMayRecord(call.conversationId);
  };
  const SEALED: CallRecordingNotice = { kind: 'unavailable', code: E2EE_RECORDING_REFUSED };

  const onRequested = (payload: Payload): void => {
    const recordingId = text(payload, 'recordingId');
    const requesterId = text(payload, 'requesterId');
    const required = payload.requiredUserIds;
    if (recordingId === null || requesterId === null || !Array.isArray(required) || retracted(recordingId, requesterId)) return;
    const viewer = deps.viewerId();
    set({
      view: {
        kind: 'pending',
        callId: String(payload.callId),
        recordingKind: callRecordingKindOf(text(payload, 'kind')),
        recordingId,
        requesterId,
        mine: requesterId === viewer,
        mustAnswer: required.includes(viewer),
      },
      notice: null,
    });
  };

  const onStarted = (payload: Payload): void => {
    const recordingId = text(payload, 'recordingId');
    const recorderId = text(payload, 'recorderId');
    if (recordingId === null || recorderId === null || retracted(recordingId, recorderId)) return;
    set({
      view: { kind: 'recording', callId: String(payload.callId), recordingKind: callRecordingKindOf(text(payload, 'kind')), recordingId, recorderId, mine: recorderId === deps.viewerId() },
      notice: null,
    });
  };

  const onStopped = (payload: Payload): void => {
    const recordingId = text(payload, 'recordingId');
    if (recordingId === null || !isStopReason(payload.reason) || !sameRecording(store.getState().view, recordingId)) return;
    set({ view: { kind: 'idle' }, notice: { kind: 'stopped', reason: payload.reason, wasRecording: payload.wasRecording === true } });
  };

  const receive = (event: string, raw: unknown): void => {
    const payload = recordOf(raw);
    if (payload === null || text(payload, 'callId') === null || payload.callId !== liveCallId()) return;
    if (event === CALL_RECORDING_SERVER_EVENTS.CALL_RECORDING_REQUESTED) onRequested(payload);
    else if (event === CALL_RECORDING_SERVER_EVENTS.CALL_RECORDING_STARTED) onStarted(payload);
    else if (event === CALL_RECORDING_SERVER_EVENTS.CALL_RECORDING_STOPPED) onStopped(payload);
  };

  type Ask = { readonly callId: string; cancelled: boolean; forgetAt: number };
  /** La demande partie et pas encore acquittée : annulée avant l'accusé, elle s'arrête dès qu'on connaît son identifiant. */
  let asking: Ask | null = null;
  /** Les demandes annulées dont l'identifiant reste inconnu, de la plus ancienne à la plus récente ; accusé perdu, chacune expire. */
  let cancelledAsks: readonly Ask[] = [];
  /** Les demandes retirées par leur auteur, avant ou après leur accusé : leurs diffusions ne les rallument pas, elles renvoient leur arrêt. */
  const withdrawn = new Set<string>();
  const forget = (ask: Ask): void => {
    cancelledAsks = cancelledAsks.filter((other) => other !== ask);
  };
  const forgetCall = (callId: string): void => {
    cancelledAsks = cancelledAsks.filter((ask) => ask.callId !== callId);
  };

  const request = async (recordingKind: CallRecordingKind = 'audio'): Promise<void> => {
    const callId = liveCallId();
    const transport = deps.transport();
    if (callId === null || transport === null || store.getState().view.kind !== 'idle') return;
    if (!allowed()) return set({ notice: SEALED });
    set({ view: { kind: 'asking', callId, recordingKind }, notice: null });
    const flight: Ask = { callId, cancelled: false, forgetAt: Number.POSITIVE_INFINITY };
    asking = flight;
    const raw = await transport.request(CALL_RECORDING_CLIENT_EVENTS.CALL_RECORDING_REQUEST, { callId, kind: recordingKind }, ACK_TIMEOUT_MS).catch(() => null);
    const ack = ackOf(raw);
    if (asking === flight) asking = null;
    if (flight.cancelled) {
      if (raw === null) flight.forgetAt = deps.now() + LOST_ASK_LIFETIME_MS;
      else forget(flight);
      if (ack.ok) await withdraw(callId, ack.recordingId);
      return;
    }
    const view = store.getState().view;
    if (ack.ok) {
      forgetCall(callId);
      if (view.kind !== 'asking') return;
      if (withdrawn.has(ack.recordingId)) return set({ view: { kind: 'idle' }, notice: { kind: 'stopped', reason: 'stopped', wasRecording: false } });
      set({ view: { kind: 'pending', callId, recordingKind, recordingId: ack.recordingId, requesterId: deps.viewerId(), mine: true, mustAnswer: false } });
      return;
    }
    if (view.kind === 'asking') set({ view: { kind: 'idle' }, notice: { kind: 'unavailable', code: ack.code } });
  };

  const answer = async (accepted: boolean): Promise<void> => {
    const view = store.getState().view;
    const transport = deps.transport();
    if (view.kind !== 'pending' || !view.mustAnswer || transport === null) return;
    const consents = accepted && allowed();
    set({ view: { ...view, mustAnswer: false }, ...(accepted && !consents ? { notice: SEALED } : {}) });
    await transport
      .request(CALL_RECORDING_CLIENT_EVENTS.CALL_RECORDING_CONSENT, { callId: view.callId, recordingId: view.recordingId, accepted: consents }, ACK_TIMEOUT_MS)
      .catch(() => null);
  };

  const emitStop = async (callId: string, recordingId: string): Promise<void> => {
    await deps
      .transport()
      ?.request(CALL_RECORDING_CLIENT_EVENTS.CALL_RECORDING_STOP, { callId, recordingId }, ACK_TIMEOUT_MS)
      .catch(() => null);
  };

  /** Retirer une demande UNE fois par son accusé, sauf si sa diffusion l'a déjà fait — elle suffit quand l'accusé se perd. */
  const withdraw = async (callId: string, recordingId: string): Promise<void> => {
    if (withdrawn.has(recordingId)) return;
    withdrawn.add(recordingId);
    await emitStop(callId, recordingId);
  };

  /**
   * Une diffusion d'une demande retirée dit que la passerelle la tient peut-être encore ouverte (arrêt perdu) : elle renvoie l'arrêt, sans rien rallumer.
   * Une diffusion à mon nom pendant qu'une demande annulée attend encore son identifiant est retirée aussi : la plus ancienne annulée la prend (fail-closed).
   */
  const retracted = (recordingId: string, requesterId: string): boolean => {
    const callId = liveCallId();
    if (callId === null) return false;
    if (!withdrawn.has(recordingId)) {
      if (requesterId !== deps.viewerId()) return false;
      const now = deps.now();
      cancelledAsks = cancelledAsks.filter((ask) => now < ask.forgetAt);
      const ask = cancelledAsks.find((candidate) => candidate.callId === callId);
      if (ask === undefined) return false;
      forget(ask);
      withdrawn.add(recordingId);
    }
    void emitStop(callId, recordingId);
    return true;
  };

  const stop = async (): Promise<void> => {
    const view = store.getState().view;
    if (view.kind === 'asking') {
      if (asking !== null) {
        asking.cancelled = true;
        cancelledAsks = [...cancelledAsks, asking];
      }
      set({ view: { kind: 'idle' } });
      return;
    }
    if (view.kind !== 'pending' && view.kind !== 'recording') return;
    if (view.kind === 'pending' && view.mine) withdrawn.add(view.recordingId);
    set({ view: { kind: 'idle' }, notice: { kind: 'stopped', reason: 'stopped', wasRecording: view.kind === 'recording' } });
    await emitStop(view.callId, view.recordingId);
  };

  let running: { readonly recordingId: string; readonly handle: Promise<CallRecorderHandle> } | null = null;

  const finish = (active: NonNullable<typeof running>): void => {
    void active.handle
      .then((handle) => handle.stop())
      .catch((): CallRecordingOutcome => 'save-failed')
      .then((outcome) => {
        if (outcome === 'empty' || store.getState().view.kind !== 'idle') return;
        set({ notice: { kind: outcome } });
      });
  };

  const drive = (): void => {
    const view = store.getState().view;
    const wanted = view.kind === 'recording' && view.mine ? view.recordingId : null;
    if (running !== null && running.recordingId !== wanted) {
      const active = running;
      running = null;
      finish(active);
    }
    if (wanted === null || running !== null || view.kind !== 'recording') return;
    if (!allowed()) {
      void stop().catch(() => undefined);
      return set({ notice: SEALED });
    }
    const target = { callId: view.callId, recordingId: wanted, kind: view.recordingKind };
    running = { recordingId: wanted, handle: deps.loadRecorder().then((start) => start(target)) };
  };

  /** Ce que l'appel avait retiré s'oublie avec lui, iso Android (`CallRecordingRules.callEnded`) : la passerelle clôt la demande d'un demandeur parti (`requester-left`). */
  const followCall = (): void => {
    if (liveCallId() === null) {
      cancelledAsks = [];
      withdrawn.clear();
    }
    const view = store.getState().view;
    if (view.kind === 'idle' || view.callId === liveCallId()) return;
    set({ view: { kind: 'idle' }, notice: null });
  };

  const dismiss = (): void => set({ notice: null });

  const detachStore = store.subscribe(drive);
  const detachCalls = deps.calls.subscribe(followCall);

  return {
    /** L'appel en cours peut-il s'enregistrer ? Lu par le panneau AVANT de proposer Audio | Vidéo. */
    allowed,
    receive,
    request,
    answer,
    stop,
    dismiss,
    detach: () => {
      detachStore();
      detachCalls();
    },
  };
}
