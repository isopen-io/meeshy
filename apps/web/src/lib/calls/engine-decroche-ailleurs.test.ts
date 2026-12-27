import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, stream, track, type FakeLink, type FakeTrack } from '@/test-support/call-engine-harness';

import { CONNECTING_FAIL_MS } from './call-connect-watch';
import { callStatusKey, canRetry } from './call-view';
import { resetCallTransportForTests } from './call-transport';

const endedPanel = (call: ReturnType<ReturnType<typeof harness>['call']>) => (call !== null && call.phase.kind === 'ended' ? { reason: call.phase.reason, status: callStatusKey(call), retry: canRetry(call), voicemail: (call.voicemail ?? null) !== null } : null);

/**
 * UN AUTRE APPAREIL DU COMPTE A DÉCROCHÉ (#25701, iOS `CallResumePolicy.yieldsToAnotherDevice`,
 * #11468). Un onglet qui avait décroché aussi et perdu la course (`connecting`, aucune liaison
 * établie) s'efface EN SILENCE : ni `call:end` ni `call:leave`, la passerelle clôt la participation
 * par utilisateur et l'appel de l'appareil gagnant finirait avec lui. Ni `call:analytics` : l'appel
 * est rapporté par l'appareil qui l'a tenu (iOS `endCallInternal(reason: .remote, reportsAnalytics: false)`).
 * La PERSONNE, elle, voit le panneau de fin court, comme iOS et Android (#25744).
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const JOINED = { success: true, data: { callSession: { participants: [] }, iceServers: [] } };
const RINGING = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'video', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };
const ANSWERED = { callId: 'call-9' };

const SILENT: readonly string[] = [CLIENT_EVENTS.CALL_END, CLIENT_EVENTS.CALL_LEAVE, CLIENT_EVENTS.CALL_ANALYTICS];
const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => SILENT.includes(event));

const answeredHere = (ack: unknown = JOINED) => {
  const microphone = track('audio');
  const camera = track('video');
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack }, acquireMedia: async () => stream([microphone, camera]) });
  h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING);
  return { h, microphone, camera };
};

describe('already-answered de SON appel pendant « Connexion… »', () => {
  test('décroché puis réponse ailleurs avant la première liaison : panneau de fin, flux rendus, rien sur le fil', async () => {
    const { h, microphone, camera } = answeredHere();
    await h.engine.accept();
    expect(h.call()?.phase.kind).toBe('connecting');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);

    expect(endedPanel(h.call())).toEqual({ reason: 'remote', status: 'call.ended.remote', retry: false, voicemail: false });
    expect(microphone.readyState).toBe('ended');
    expect((camera as FakeTrack).readyState).toBe('ended');
    expect(departures(h.requested)).toHaveLength(0);
    expect(departures(h.emitted)).toHaveLength(0);
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(h.call()).toBeNull();
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(0);
  });

  test('une sonnerie qui tombe (incoming) reste sans écran de fin', () => {
    const { h } = answeredHere();
    expect(h.call()?.phase.kind).toBe('incoming');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);

    expect(h.call()).toBeNull();
    expect(departures(h.requested)).toHaveLength(0);
    expect(departures(h.emitted)).toHaveLength(0);
  });

  test('un lien déjà créé mais pas établi est fermé', async () => {
    const { h } = answeredHere();
    await h.engine.accept();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-9', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    expect(h.links.length).toBeGreaterThan(0);

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);

    expect(h.call()?.phase.kind).toBe('ended');
    expect(h.links.every((link) => (link as FakeLink).closed)).toBe(true);
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(departures(h.requested)).toHaveLength(0);
  });

  const INFLIGHT_OUTCOMES: ReadonlyArray<readonly [string, unknown]> = [
    ['accusé positif', JOINED],
    ['accusé perdu (NO_ACK)', null],
    ['refus sans preuve, peut-être après écriture', { success: false, error: { code: 'INTERNAL' } }],
  ];
  INFLIGHT_OUTCOMES.forEach(([name, outcome]) => test(`la jointure en vol cède sans dette (${name})`, async () => {
    const ack = deferred<unknown>();
    const { h, microphone } = answeredHere(ack.promise);
    const running = h.engine.accept();
    await flush();
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_JOIN]);

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);
    ack.resolve(outcome);
    await running;
    await flush();

    expect(h.call()?.phase.kind).toBe('ended');
    expect(microphone.readyState).toBe('ended');
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(0);
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(departures(h.requested)).toHaveLength(0);
  }));

  test('réponse ailleurs pendant que le micro s’ouvre : le flux obtenu ensuite est rendu, aucune jointure ne part', async () => {
    const media = deferred<MediaStream>();
    const microphone = track('audio');
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: JOINED }, acquireMedia: () => media.promise });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING);
    const running = h.engine.accept();
    await flush();
    expect(h.call()?.phase.kind).toBe('connecting');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);
    media.resolve(stream([microphone]));
    await running;
    await flush();

    expect(h.call()?.phase.kind).toBe('ended');
    expect(microphone.readyState).toBe('ended');
    expect(h.names(h.requested)).not.toContain(CLIENT_EVENTS.CALL_JOIN);
    expect(departures(h.requested)).toHaveLength(0);
  });

  test('connecté, sans la marque de reprise (serveur d’avant, course au décroché) : l’appel est tenu', async () => {
    const { h } = answeredHere();
    await h.engine.accept();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-9', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);

    expect(h.call()?.phase.kind).toBe('connected');
    expect(departures(h.requested)).toHaveLength(0);
  });

  test('reconnexion, sans la marque de reprise : l’appel est tenu', async () => {
    const { h } = answeredHere();
    await h.engine.accept();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-9', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    expect(h.call()?.phase.kind).toBe('reconnecting');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, ANSWERED);

    expect(h.call()?.phase.kind).toBe('reconnecting');
  });

  test('un autre callId reste inerte pour l’appel courant', async () => {
    const { h } = answeredHere();
    await h.engine.accept();

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-autre' });

    expect(h.call()?.phase.kind).toBe('connecting');
    expect(h.call()?.callId).toBe('call-9');
  });

  test('l’appel d’attente répondu ailleurs : la bannière tombe, l’appel courant reste', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...RINGING, callId: 'call-2', conversationId: 'c-2' });
    expect(h.store.getState().waiting?.callId).toBe('call-2');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-2' });

    expect(h.store.getState().waiting).toBeNull();
    expect(h.call()?.callId).toBe('call-1');
    expect(departures(h.requested)).toHaveLength(0);
  });

  test('l’appel sortant n’est pas concerné', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-1' });
    expect(h.call()?.phase.kind).toBe('outgoing');
  });
});

/**
 * L'APPEL EST REPRIS PAR UN AUTRE APPAREIL DU COMPTE (#26276, marque `takenOver` de #26247) : la
 * passerelle a sorti cet onglet de la salle. Il se range en silence, quelle que soit sa phase, et dit
 * que l'appel continue ailleurs ; sans la marque, un appel établi n'est jamais coupé.
 */

const TAKEN = { callId: 'call-9', takenOver: true };
const CONTINUES = { reason: 'remote', status: 'call.ended.takenOver', retry: false, voicemail: false };
const JOINED_PEER = { callId: 'call-9', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };

const connectedHere = async () => {
  const { h, microphone, camera } = answeredHere();
  await h.engine.accept();
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED_PEER);
  h.linkState(h.links[0] as FakeLink, 'connected');
  expect(h.call()?.phase.kind).toBe('connected');
  return { h, microphone, camera };
};

describe('already-answered marqué « repris » d’un appel établi', () => {
  test('connecté : médias rendus, liens fermés, l’appel continue ailleurs, aucun départ', async () => {
    const { h, microphone, camera } = await connectedHere();
    const cuesBefore = h.tones.length;

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, TAKEN);

    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(microphone.readyState).toBe('ended');
    expect((camera as FakeTrack).readyState).toBe('ended');
    expect(h.links.every((link) => (link as FakeLink).closed)).toBe(true);
    expect(h.tones.slice(cuesBefore)).not.toContain('cue:ended');
    expect(h.store.getState().feedback).toBeNull();
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(h.call()).toBeNull();
    expect(h.heartbeats()).toBe(0);
    expect(departures(h.requested)).toHaveLength(0);
    expect(departures(h.emitted)).toHaveLength(0);
  });

  test('un appel long, tiré au sort pour l’avis, n’en demande pas : il n’est pas fini, il continue ailleurs', async () => {
    const microphone = track('audio');
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: JOINED }, acquireMedia: async () => stream([microphone]), random: 0 });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING);
    await h.engine.accept();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, JOINED_PEER);
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.advance(30_000);

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, TAKEN);

    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(h.store.getState().feedback).toBeNull();
  });

  test('reconnexion : cède aussi', async () => {
    const { h, microphone } = await connectedHere();
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    expect(h.call()?.phase.kind).toBe('reconnecting');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, TAKEN);

    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(microphone.readyState).toBe('ended');
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(departures(h.requested)).toHaveLength(0);
    expect(departures(h.emitted)).toHaveLength(0);
  });

  test('un autre callId marqué reste inerte', async () => {
    const { h, microphone } = await connectedHere();

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-autre', takenOver: true });

    expect(h.call()?.phase.kind).toBe('connected');
    expect(microphone.readyState).toBe('live');
  });

  test('appel de groupe : seul mon appareil sort, sans call:leave', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-bakary', username: 'bakary', displayName: 'Bakary' } });
    await flush();
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.linkState(h.links[1] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-1', takenOver: true });

    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(h.links.every((link) => (link as FakeLink).closed)).toBe(true);
    h.advance(CONNECTING_FAIL_MS * 3);
    expect(departures(h.requested)).toHaveLength(0);
    expect(departures(h.emitted)).toHaveLength(0);
  });

  test('une rejointe de reconnexion en vol ne relance ni battement ni départ', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { ...JOINED_PEER, callId: 'call-1' });
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.binding.authenticated();
    await flush();
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_JOIN);

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-1', takenOver: true });
    ack.resolve(JOINED);
    await flush();

    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(h.heartbeats()).toBe(0);
    expect(departures(h.requested)).toHaveLength(0);
  });

  test('pendant « Connexion… », la marque fait dire que l’appel continue ailleurs', async () => {
    const { h } = answeredHere();
    await h.engine.accept();

    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, TAKEN);

    expect(endedPanel(h.call())).toEqual(CONTINUES);
  });

  test('l’appelant dépossédé pendant sa sonnerie cède aussi', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-1', takenOver: true });
    expect(endedPanel(h.call())).toEqual(CONTINUES);
    expect(departures(h.requested)).toHaveLength(0);
  });
});
