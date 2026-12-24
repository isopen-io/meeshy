import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { createCallRecording, type CallRecorderHandle, type CallRecordingOutcome } from './call-recording';
import { createCallRecordingStore } from './call-recording-store';
import { createCallStore, type ActiveCall } from './call-store';

/**
 * L'ENREGISTREMENT D'UN APPEL, CÔTÉ WEB (#8064) — le contrôleur contre un vrai
 * magasin d'appel, un socket et un enregistreur simulés : ce qu'il ÉMET, ce que
 * l'écran LIT, et quand l'enregistreur tourne. La passerelle est l'autorité :
 * rien ne s'enregistre avant `call:recording-started`, et tout s'arrête à
 * `call:recording-stopped`, à la fin de l'appel ou au premier geste « Arrêter ».
 */

const ME = 'u-me';
const PEER = 'u-peer';
const CALL = 'call-1';
const REC = 'rec-1';

const activeCall = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: CALL,
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Nadia',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
  ...overrides,
});

const requested = (requesterId: string, requiredUserIds: readonly string[] = [requesterId === ME ? PEER : ME]) => ({
  callId: CALL,
  recordingId: REC,
  requesterId,
  requiredUserIds,
  expiresAt: '2026-09-27T10:00:30.000Z',
});

const started = (recorderId: string) => ({ callId: CALL, recordingId: REC, recorderId, startedAt: '2026-09-27T10:00:05.000Z' });

const stopped = (reason: string, wasRecording: boolean) => ({ callId: CALL, recordingId: REC, reason, byUserId: PEER, wasRecording });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(options: { readonly ack?: unknown; readonly requestAck?: () => Promise<unknown>; readonly now?: () => number; readonly stopLost?: boolean; readonly outcome?: CallRecordingOutcome; readonly sealed?: () => boolean } = {}) {
  const calls = createCallStore();
  calls.setState({ call: activeCall() });
  const store = createCallRecordingStore();
  const sent: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const recorders: Array<{ readonly callId: string; readonly recordingId: string; stops: number }> = [];
  const recording = createCallRecording({
    store,
    calls,
    now: options.now ?? (() => 0),
    viewerId: () => ME,
    transport: () => ({
      connected: () => true,
      emit: (event, payload) => void sent.push({ event, payload }),
      request: async (event, payload) => {
        sent.push({ event, payload });
        if (options.stopLost === true && event === CLIENT_EVENTS.CALL_RECORDING_STOP) throw new Error('timeout');
        if (options.requestAck !== undefined && event === CLIENT_EVENTS.CALL_RECORDING_REQUEST) return options.requestAck();
        return options.ack ?? { success: true, recordingId: REC };
      },
    }),
    serverMayRecord: () => options.sealed?.() !== true,
    loadRecorder: async () => (target) => {
      const entry = { ...target, stops: 0 };
      recorders.push(entry);
      const handle: CallRecorderHandle = {
        stop: async () => {
          entry.stops += 1;
          return options.outcome ?? 'saved';
        },
      };
      return handle;
    },
  });
  return { calls, store, sent, recorders, recording, view: () => store.getState().view, notice: () => store.getState().notice };
}

describe('la demande — rien ne s’enregistre sans l’accord de tous', () => {
  test('demander émet `call:recording-request` et attend l’accord, sans rien enregistrer', async () => {
    const h = harness();
    await h.recording.request();
    expect(h.sent[0]).toEqual({ event: CLIENT_EVENTS.CALL_RECORDING_REQUEST, payload: { callId: CALL, kind: 'audio' } });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    expect(h.view()).toMatchObject({ kind: 'pending', mine: true, mustAnswer: false });
    await flush();
    expect(h.recorders).toEqual([]);
  });

  test('une demande refusée par la passerelle revient au repos et le dit', async () => {
    const h = harness({ ack: { success: false, code: 'NO_PEER_TO_CONSENT' } });
    await h.recording.request();
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toEqual({ kind: 'unavailable', code: 'NO_PEER_TO_CONSENT' });
  });

  test('sans appel identifié, rien ne part', async () => {
    const h = harness();
    h.calls.setState({ call: activeCall({ callId: null }) });
    await h.recording.request();
    expect(h.sent).toEqual([]);
  });

  test('le pair qui doit consentir voit la question ; accepter émet son accord', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(PEER));
    expect(h.view()).toMatchObject({ kind: 'pending', mine: false, mustAnswer: true, requesterId: PEER });
    await h.recording.answer(true);
    expect(h.sent).toEqual([{ event: CLIENT_EVENTS.CALL_RECORDING_CONSENT, payload: { callId: CALL, recordingId: REC, accepted: true } }]);
    expect(h.view()).toMatchObject({ kind: 'pending', mustAnswer: false });
  });

  test('refuser émet le refus ; la passerelle arrête et chacun le lit', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(PEER));
    await h.recording.answer(false);
    expect(h.sent[0]?.payload).toEqual({ callId: CALL, recordingId: REC, accepted: false });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('refused', false));
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toEqual({ kind: 'stopped', reason: 'refused', wasRecording: false });
  });

  test('une charge mal formée ou d’un autre appel ne change rien (fail-closed)', () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, { callId: CALL });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, { ...started(ME), callId: 'other-call' });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, { ...stopped('stopped', true), reason: 'nope' });
    expect(h.view()).toEqual({ kind: 'idle' });
  });
});

describe('renoncer avant que la passerelle ait répondu (#24229, « Annuler » sur la plaque d’attente)', () => {
  test('la demande se retire tout de suite, et s’arrête dès que son identifiant est connu', async () => {
    const h = harness();
    const asked = h.recording.request('audio');
    await h.recording.stop();
    expect(h.view().kind).toBe('idle');
    await asked;
    expect(h.sent.map((sent) => sent.event)).toEqual([CLIENT_EVENTS.CALL_RECORDING_REQUEST, CLIENT_EVENTS.CALL_RECORDING_STOP]);
    expect(h.sent[1]?.payload).toEqual({ callId: CALL, recordingId: REC });
    expect(h.view().kind).toBe('idle');
  });

  test('les diffusions de la demande retirée ne la rallument pas, et rien ne s’enregistre', async () => {
    const h = harness();
    const asked = h.recording.request('audio');
    await h.recording.stop();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await asked;
    await flush();
    expect(h.view().kind).toBe('idle');
    expect(h.recorders).toEqual([]);
  });

  test('une diffusion de la demande retirée qui croise son arrêt, APRÈS l’accusé, ne la rallume pas non plus', async () => {
    const h = harness();
    const asked = h.recording.request('audio');
    await h.recording.stop();
    await asked;
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('stopped', true));
    await flush();
    expect(h.view().kind).toBe('idle');
    expect(h.notice()).toBeNull();
    expect(h.recorders).toEqual([]);
  });
});

describe('renoncer avant l’accusé quand l’accusé se perd (#24229, audit)', () => {
  test('la diffusion de la demande retirée suffit à l’arrêter : un accusé perdu ne laisse pas la passerelle la mener à son terme', async () => {
    const h = harness({ ack: { success: false } });
    const asked = h.recording.request('audio');
    await h.recording.stop();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    await asked;
    await flush();
    expect(h.sent.filter((sent) => sent.event === CLIENT_EVENTS.CALL_RECORDING_STOP).map((sent) => sent.payload)).toEqual([{ callId: CALL, recordingId: REC }]);
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(h.view().kind).toBe('idle');
    expect(h.recorders).toEqual([]);
  });

  test('connue par sa diffusion PUIS par son accusé, la demande retirée ne s’arrête qu’une fois', async () => {
    const h = harness();
    const asked = h.recording.request('audio');
    await h.recording.stop();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    await asked;
    await flush();
    expect(h.sent.filter((sent) => sent.event === CLIENT_EVENTS.CALL_RECORDING_STOP)).toHaveLength(1);
  });
});

describe('une demande annulée dont l’accusé a expiré reste retirée tant que la passerelle peut la tenir ouverte (#26236)', () => {
  const stops = (h: ReturnType<typeof harness>) => h.sent.filter((sent) => sent.event === CLIENT_EVENTS.CALL_RECORDING_STOP).map((sent) => sent.payload);
  const stop = { callId: CALL, recordingId: REC };
  const lost = () => Promise.reject(new Error('timeout'));

  const cancelledAndLost = async (requestAck: () => Promise<unknown> = lost) => {
    const clock = { at: 0 };
    const h = harness({ requestAck, now: () => clock.at });
    const asked = h.recording.request('audio');
    await h.recording.stop();
    clock.at = 8_000;
    await asked;
    return { h, clock };
  };

  test('diffusion à 9 s : rien ne se rallume, et l’arrêt dû part', async () => {
    const { h, clock } = await cancelledAndLost();
    clock.at = 9_000;
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    await flush();
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toBeNull();
    expect(stops(h)).toEqual([stop]);
  });

  test('un `started` tardif ne capte rien, et l’arrêt dû part', async () => {
    const { h, clock } = await cancelledAndLost();
    clock.at = 30_000;
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.recorders).toEqual([]);
    expect(stops(h)).toEqual([stop]);
  });

  test('la demande d’un AUTRE participant s’affiche', async () => {
    const { h } = await cancelledAndLost();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(PEER));
    expect(h.view()).toMatchObject({ kind: 'pending', mine: false, mustAnswer: true });
    expect(stops(h)).toEqual([]);
  });

  test('après 35 s depuis l’abandon de l’accusé, la marque est oubliée', async () => {
    const { h, clock } = await cancelledAndLost();
    clock.at = 8_000 + 35_000;
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    expect(h.view()).toMatchObject({ kind: 'pending', mine: true });
    expect(stops(h)).toEqual([]);
  });

  test('la marque ne retire qu’UNE demande : la suivante, posée depuis, s’affiche', async () => {
    const { h } = await cancelledAndLost();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, { ...requested(ME), recordingId: 'rec-next' });
    await flush();
    expect(h.view()).toMatchObject({ kind: 'pending', recordingId: 'rec-next' });
    expect(stops(h)).toEqual([stop]);
  });

  test('un refus de la passerelle, lui, ne laisse aucune marque : rien n’est ouvert chez elle', async () => {
    const { h } = await cancelledAndLost(() => Promise.resolve({ success: false, code: 'NO_PEER_TO_CONSENT' }));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    expect(h.view()).toMatchObject({ kind: 'pending', mine: true });
    expect(stops(h)).toEqual([]);
  });

  test('une nouvelle demande posée dans la fenêtre ne fait pas oublier l’annulée ; acquittée, elle l’efface', async () => {
    let sentRequests = 0;
    const { h } = await cancelledAndLost(() => (++sentRequests === 1 ? lost() : Promise.resolve({ success: true, recordingId: 'rec-next' })));
    await h.recording.request('audio');
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, { ...requested(ME), recordingId: 'rec-next' });
    expect(h.view()).toMatchObject({ kind: 'pending', recordingId: 'rec-next' });
    expect(stops(h)).toEqual([]);
  });

  test('l’appel quitté puis rejoint oublie la marque : la passerelle a clos la demande d’un demandeur parti', async () => {
    let sentRequests = 0;
    const { h } = await cancelledAndLost(() => (++sentRequests === 1 ? lost() : Promise.resolve({ success: true, recordingId: 'rec-next' })));
    h.calls.setState({ call: activeCall({ phase: { kind: 'ended', reason: 'local', detail: null } }) });
    h.calls.setState({ call: activeCall() });
    const next = h.recording.request('audio');
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, { ...requested(ME), recordingId: 'rec-next' });
    await next;
    expect(h.view()).toMatchObject({ kind: 'pending', mine: true, recordingId: 'rec-next' });
    expect(stops(h)).toEqual([]);
  });

  test('diffusée AVANT son accusé dans la fenêtre, la nouvelle demande est retirée par précaution, et l’écran le dit', async () => {
    let sentRequests = 0;
    const { h } = await cancelledAndLost(() => (++sentRequests === 1 ? lost() : Promise.resolve({ success: true, recordingId: REC })));
    const next = h.recording.request('audio');
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    await next;
    await flush();
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toEqual({ kind: 'stopped', reason: 'stopped', wasRecording: false });
    expect(stops(h)).toEqual([stop]);
  });
});

describe('une demande retirée dont l’arrêt s’est perdu est arrêtée de nouveau quand elle reparaît (#26190)', () => {
  const stops = (h: ReturnType<typeof harness>) => h.sent.filter((sent) => sent.event === CLIENT_EVENTS.CALL_RECORDING_STOP).map((sent) => sent.payload);
  const stop = { callId: CALL, recordingId: REC };

  const cancelled = async (options: { readonly stopLost?: boolean } = {}) => {
    const h = harness(options);
    const asked = h.recording.request('audio');
    await h.recording.stop();
    await asked;
    return h;
  };

  test('arrêt perdu puis `started` reçu : un second arrêt part, la vue reste au repos, rien ne capte', async () => {
    const h = await cancelled({ stopLost: true });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(stops(h)).toEqual([stop, stop]);
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toBeNull();
    expect(h.recorders).toEqual([]);
  });

  test('arrêt perdu puis la demande diffusée de nouveau : elle aussi renvoie l’arrêt', async () => {
    const h = await cancelled({ stopLost: true });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    await flush();
    expect(stops(h)).toEqual([stop, stop]);
    expect(h.view()).toEqual({ kind: 'idle' });
  });

  test('arrêt réussi puis `started` tardif : un seul renvoi, et l’arrêt annoncé ensuite n’en provoque aucun', async () => {
    const h = await cancelled();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('stopped', true));
    await flush();
    expect(stops(h)).toEqual([stop, stop]);
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.recorders).toEqual([]);
  });

  test('retirée APRÈS son accusé, pendant l’attente des accords : l’arrêt perdu est renvoyé au `started`, et rien ne capte', async () => {
    const h = harness({ stopLost: true });
    await h.recording.request('audio');
    expect(h.view()).toMatchObject({ kind: 'pending', mine: true });
    await h.recording.stop();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(stops(h)).toEqual([stop, stop]);
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.recorders).toEqual([]);
  });
});

describe('ce qu’on enregistre — l’audio seul, ou la vidéo avec son audio (#8437)', () => {
  test('la demande porte son type, et chacun consent en le sachant', async () => {
    const h = harness();
    await h.recording.request('video');
    expect(h.sent[0]).toEqual({ event: CLIENT_EVENTS.CALL_RECORDING_REQUEST, payload: { callId: CALL, kind: 'video' } });
    expect(h.view()).toMatchObject({ kind: 'pending', recordingKind: 'video' });
    const theirs = harness();
    theirs.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, { ...requested(PEER), kind: 'video' });
    expect(theirs.view()).toMatchObject({ kind: 'pending', mustAnswer: true, recordingKind: 'video' });
  });

  test('une demande sans type (client antérieur) se lit « audio »', () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(PEER));
    expect(h.view()).toMatchObject({ recordingKind: 'audio' });
  });

  test('l’enregistreur reçoit le type accordé par la passerelle', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, { ...started(ME), kind: 'video' });
    await flush();
    expect(h.recorders[0]).toMatchObject({ callId: CALL, recordingId: REC, kind: 'video' });
  });
});

describe('l’enregistrement — seul l’enregistreur capte, tout le monde le voit', () => {
  test('`call:recording-started` pose l’indicateur chez tous, et lance l’enregistreur chez lui seul', async () => {
    const mine = harness();
    mine.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(ME));
    mine.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(mine.view()).toMatchObject({ kind: 'recording', mine: true });
    expect(mine.recorders.map(({ callId, recordingId }) => ({ callId, recordingId }))).toEqual([{ callId: CALL, recordingId: REC }]);

    const theirs = harness();
    theirs.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(PEER));
    await flush();
    expect(theirs.view()).toMatchObject({ kind: 'recording', mine: false, recorderId: PEER });
    expect(theirs.recorders).toEqual([]);
  });

  test('l’arrêt décidé par la passerelle (arrivée d’un participant) arrête l’enregistreur, qui dépose le fichier', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('participant-joined', true));
    await flush();
    expect(h.recorders[0]?.stops).toBe(1);
    expect(h.view()).toEqual({ kind: 'idle' });
    expect(h.notice()).toEqual({ kind: 'saved' });
  });

  test('« Arrêter » coupe tout de suite, puis prévient la passerelle', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    await h.recording.stop();
    await flush();
    expect(h.recorders[0]?.stops).toBe(1);
    expect(h.sent).toEqual([{ event: CLIENT_EVENTS.CALL_RECORDING_STOP, payload: { callId: CALL, recordingId: REC } }]);
  });

  test('un participant qui retire son accord arrête l’enregistrement d’un autre', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(PEER));
    await h.recording.stop();
    expect(h.sent[0]?.event).toBe(CLIENT_EVENTS.CALL_RECORDING_STOP);
    expect(h.view()).toEqual({ kind: 'idle' });
  });

  test('la fin de l’appel arrête l’enregistreur, même sans événement de la passerelle', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    h.calls.setState({ call: null });
    await flush();
    expect(h.recorders[0]?.stops).toBe(1);
    expect(h.view()).toEqual({ kind: 'idle' });
  });

  test('un dépôt qui échoue le dit', async () => {
    const h = harness({ outcome: 'save-failed' });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('stopped', true));
    await flush();
    expect(h.notice()).toEqual({ kind: 'save-failed' });
  });

  test('un arrêt arrivé avant le chargement de l’enregistreur l’arrête quand même', async () => {
    const h = harness();
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STOPPED, stopped('stopped', true));
    await flush();
    await flush();
    expect(h.recorders[0]?.stops).toBe(1);
  });
});

describe('conversation chiffrée de bout en bout — rien n’est demandé, accordé ni capté (#12963)', () => {
  const sealedNotice = { kind: 'unavailable', code: 'E2EE_RECORDING_REFUSED' } as const;

  test('la demande ne part pas, et l’avis dit pourquoi', async () => {
    const h = harness({ sealed: () => true });
    await h.recording.request();
    expect(h.sent).toEqual([]);
    expect(h.view().kind).toBe('idle');
    expect(h.notice()).toEqual(sealedNotice);
    expect(h.recording.allowed()).toBe(false);
  });

  test('accepter la demande d’un ancien client part en refus', async () => {
    const h = harness({ sealed: () => true });
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_REQUESTED, requested(PEER));
    await h.recording.answer(true);
    expect(h.sent).toEqual([{ event: CLIENT_EVENTS.CALL_RECORDING_CONSENT, payload: { callId: CALL, recordingId: REC, accepted: false } }]);
    expect(h.notice()).toEqual(sealedNotice);
  });

  test('un départ accordé après l’activation ne capte rien et s’arrête', async () => {
    let sealed = false;
    const h = harness({ sealed: () => sealed });
    await h.recording.request();
    sealed = true;
    h.recording.receive(SERVER_EVENTS.CALL_RECORDING_STARTED, started(ME));
    await flush();
    expect(h.recorders).toEqual([]);
    expect(h.sent.at(-1)?.event).toBe(CLIENT_EVENTS.CALL_RECORDING_STOP);
    expect(h.notice()).toEqual(sealedNotice);
  });

  test('un refus de la passerelle garde son motif', async () => {
    const h = harness({ ack: { success: false, code: 'E2EE_RECORDING_REFUSED' } });
    await h.recording.request();
    expect(h.notice()).toEqual(sealedNotice);
  });
});
