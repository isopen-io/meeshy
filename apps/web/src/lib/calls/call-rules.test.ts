import { afterEach, describe, expect, test } from 'bun:test';

import { decodeAck, decodeInitiated, decodeSessionMembers, decodeSignal, mapServerEndReason } from './call-decode';
import type { Attachment } from '@/lib/api/types';

import { callNoticeTarget } from './call-notice';
import { formatCallJournalClock } from './call-journal-clock';
import { formatCallClock, meshPhase, type CallMember } from './call-store';
import { bindCallTransport, forgetPendingRings, listenCallEvents, pendingCallMayRing, resetCallTransportForTests, setCallEngineWake } from './call-transport';
import { callStateIcons, type CallStateContext } from './call-state-icon';
import arCall from '@/lib/interface-catalogs/catalog-ar-call';
import deCall from '@/lib/interface-catalogs/catalog-de-call';
import enCall from '@/lib/interface-catalogs/catalog-en-call';
import esCall from '@/lib/interface-catalogs/catalog-es-call';
import frCall from '@/lib/interface-catalogs/catalog-fr-call';
import itCall from '@/lib/interface-catalogs/catalog-it-call';

import { callLayout, callStatusHintKey, callStatusKey, canRetry, gridColumns, membersInArrival, orderedMembers } from './call-view';

/**
 * LES RÈGLES DE L'APPEL SANS ÉCRAN (#6382, #8044) — ce que la passerelle
 * envoie, décodé sans jamais caster ; ce que l'écran dit selon l'état ; la
 * file des événements reçus avant que le moteur ne soit chargé.
 */

afterEach(() => resetCallTransportForTests());

const CALL_CATALOGS: Readonly<Record<string, Readonly<Record<string, string>>>> = { ar: arCall, de: deCall, en: enCall, es: esCall, fr: frCall, it: itCall };

const quality = (level: 'good' | 'poor', survival: 'sending' | 'frozen' = 'sending') => ({ level, packetLoss: 0, rtt: 0, jitter: 0, audioKbps: 0, videoKbps: 0, survival });

const member = (overrides: Partial<CallMember> = {}): CallMember => ({ userId: 'u-a', name: 'Amina', avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected', ...overrides });

describe('décodage', () => {
  test('call:initiated : appelant, type, groupe', () => {
    expect(decodeInitiated({ callId: 'c', conversationId: 'v', type: 'video', conversationType: 'group', conversationTitle: 'Équipe', initiator: { userId: 'u', username: 'amina', displayName: 'Amina' } })).toMatchObject({
      callId: 'c',
      media: 'video',
      isGroup: true,
      conversationTitle: 'Équipe',
      initiator: { userId: 'u', name: 'Amina' },
    });
    expect(decodeInitiated({ callId: 'c' })).toBeNull();
    expect(decodeInitiated('nope')).toBeNull();
  });

  test('ice-restart se lit comme une offre ; l’époque absente vaut 0', () => {
    expect(decodeSignal({ callId: 'c', signal: { type: 'ice-restart', from: 'a', to: 'b', sdp: 'v=0' } })).toMatchObject({ kind: 'description', type: 'offer', epoch: 0 });
    expect(decodeSignal({ callId: 'c', signal: { type: 'ice-candidate', from: 'a', to: 'b', candidate: 'cand', sdpMLineIndex: 0, negotiationId: 3 } })).toMatchObject({ kind: 'candidate', sdpMLineIndex: 0, epoch: 3 });
    expect(decodeSignal({ callId: 'c', signal: { type: 'offer', from: 'a', to: 'b' } })).toBeNull();
  });

  test('un signal hors gabarit est écarté, un signal valide passe inchangé', () => {
    const d = (signal: Record<string, unknown>) => decodeSignal({ callId: 'c', signal: { from: 'a', to: 'b', ...signal } });
    expect(d({ type: 'offer', sdp: `v=0\r\n${'a'.repeat(1_000_000)}` })).toBeNull();
    expect(d({ type: 'answer', sdp: 'm=audio 9' })).toBeNull();
    expect(d({ type: 'offer', sdp: 'v=0\r\ns=-' })).toMatchObject({ kind: 'description', sdp: 'v=0\r\ns=-' });
    expect(d({ type: 'ice-candidate', candidate: `candidate:${'1'.repeat(10_000)}` })).toBeNull();
    expect(d({ type: 'ice-candidate', candidate: 'candidate:1', sdpMid: 'm'.repeat(257) })).toBeNull();
    expect(d({ type: 'ice-candidate', candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 })).toMatchObject({ kind: 'candidate', candidate: 'candidate:1', sdpMid: '0' });
  });

  test('les bornes du gabarit sont celles d’iOS, la borne exacte passe', () => {
    const d = (signal: Record<string, unknown>) => decodeSignal({ callId: 'c', signal: { from: 'a', to: 'b', ...signal } });
    const sdpAtLimit = `v=0${'a'.repeat(1_000_000 - 3)}`;
    expect(d({ type: 'offer', sdp: sdpAtLimit })).not.toBeNull();
    expect(d({ type: 'offer', sdp: `${sdpAtLimit}a` })).toBeNull();
    expect(d({ type: 'ice-candidate', candidate: 'c'.repeat(10_000) })).not.toBeNull();
    expect(d({ type: 'ice-candidate', candidate: 'c'.repeat(10_001) })).toBeNull();
    expect(d({ type: 'ice-candidate', candidate: 'candidate:1', sdpMid: 'm'.repeat(256) })).not.toBeNull();
  });

  test('un candidat dont l’index de ligne m= sort de 0…255 est écarté, un index absent passe', () => {
    const d = (sdpMLineIndex: unknown) => decodeSignal({ callId: 'c', signal: { type: 'ice-candidate', from: 'a', to: 'b', candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex } });
    expect(d(255)).toMatchObject({ sdpMLineIndex: 255 });
    expect(d(undefined)).toMatchObject({ sdpMLineIndex: null });
    expect(d(256)).toBeNull();
    expect(d(-1)).toBeNull();
    expect(d(1.5)).toBeNull();
  });

  test('un accusé en échec porte son code et le motif de fin', () => {
    expect(decodeAck({ success: false, error: { code: 'CALL_ENDED', endReason: 'missed' } })).toEqual({ ok: false, code: 'CALL_ENDED', endReason: 'missed', activeCallId: null });
    expect(decodeAck({ success: false, error: { code: 'CALL_ALREADY_ACTIVE', activeCallId: 'call-live' } })).toMatchObject({ code: 'CALL_ALREADY_ACTIVE', activeCallId: 'call-live' });
    expect(decodeAck(undefined)).toMatchObject({ ok: false, code: 'NO_ACK' });
    expect(decodeAck({ success: true, data: { callId: 'c' } })).toEqual({ ok: true, data: { callId: 'c' } });
  });

  test('les membres d’une session Prisma brute, départs exclus', () => {
    const members = decodeSessionMembers({ participants: [{ id: 'p1', userId: 'u1', leftAt: null, user: { username: 'a', displayName: 'A' } }, { id: 'p2', userId: 'u2', leftAt: '2026-09-26T00:00:00Z', user: { username: 'b' } }] });
    expect(members.map((m) => m.userId)).toEqual(['u1']);
  });

  test('les membres d’une session portent leur état caméra et micro, absent s’il n’est pas dit (#8295)', () => {
    const members = decodeSessionMembers({ participants: [{ id: 'p1', userId: 'u1', leftAt: null, isAudioEnabled: true, isVideoEnabled: true }, { id: 'p2', userId: 'u2', leftAt: null }] });
    expect(members.map((m) => m.flags)).toEqual([{ micMuted: false, cameraOn: true }, {}]);
  });

  test('l’initiateur d’un appel vidéo arrive caméra allumée, sauf si sa ligne dit le contraire (#8295)', () => {
    const base = { callId: 'c', conversationId: 'v', initiator: { userId: 'u', username: 'amina' } };
    expect(decodeInitiated({ ...base, type: 'video' })?.initiatorFlags).toEqual({ cameraOn: true });
    expect(decodeInitiated({ ...base, type: 'audio' })?.initiatorFlags).toEqual({ cameraOn: false });
    expect(decodeInitiated({ ...base, type: 'video', participants: [{ userId: 'u', isAudioEnabled: false, isVideoEnabled: false }] })?.initiatorFlags).toEqual({ micMuted: true, cameraOn: false });
  });

  test('les motifs de fin de la passerelle, miroir d’iOS', () => {
    expect(mapServerEndReason('no_answer')).toBe('missed');
    expect(mapServerEndReason('declined')).toBe('rejected');
    expect(mapServerEndReason('heartbeatTimeout')).toBe('connectionLost');
    expect(mapServerEndReason('completed')).toBe('remote');
  });
});

describe('ce que l’écran dit', () => {
  const base = { callId: null, direction: 'outgoing' as const, media: 'audio' as const };

  test('sortant : « Appel… » puis « En attente du correspondant… » après six secondes', () => {
    expect(callStatusKey({ ...base, phase: { kind: 'outgoing' } })).toBe('call.outgoing.ringing');
    expect(callStatusKey({ ...base, callId: 'c', phase: { kind: 'outgoing' } })).toBe('call.outgoing.ringing');
    expect(callStatusKey({ ...base, callId: 'c', waitedLong: true, phase: { kind: 'outgoing' } })).toBe('call.outgoing.waiting');
    expect(callStatusKey({ ...base, phase: { kind: 'connected' } })).toBeNull();
  });

  test('l’indice « pas encore répondu » ne suit que l’attente : ni l’appel, ni la sonnerie (#24240, `CallOutgoingStatus.hint`)', () => {
    const sonne = { a: member({ link: 'connecting' }) };
    expect(callStatusHintKey({ ...base, callId: 'c', waitedLong: true, phase: { kind: 'outgoing' } })).toBe('callControls.outgoing.waiting.hint');
    expect(callStatusHintKey({ ...base, callId: 'c', phase: { kind: 'outgoing' } })).toBeNull();
    expect(callStatusHintKey({ ...base, callId: 'c', waitedLong: true, members: sonne, phase: { kind: 'outgoing' } })).toBeNull();
    expect(callStatusHintKey({ ...base, callId: 'c', waitedLong: true, phase: { kind: 'connecting' } })).toBeNull();
  });

  test('même mot qu’iOS, dans les sept langues : « Appel… », « Sonnerie… » (`Localizable.xcstrings`)', () => {
    const attendu: Record<string, readonly [string, string, string]> = {
      fr: ['Appel…', 'En attente du correspondant…', 'Sonnerie…'],
      en: ['Calling…', 'Waiting for the other person…', 'Ringing…'],
      es: ['Llamando…', 'Esperando a la otra persona…', 'Sonando…'],
      de: ['Anruf…', 'Warten auf die andere Person…', 'Klingelt …'],
      it: ['Chiamata…', 'In attesa dell’altra persona…', 'Squillo…'],
      ar: ['جارٍ الاتصال…', 'في انتظار الطرف الآخر…', 'يرن…'],
    };
    for (const [language, words] of Object.entries(attendu)) {
      const catalog = CALL_CATALOGS[language] ?? {};
      expect([catalog['call.outgoing.ringing'], catalog['call.outgoing.waiting'], catalog['call.outgoing.peerRinging']]).toEqual([...words]);
    }
  });

  test('Réessayer après un échec passager, jamais après un raccroché ni en entrant', () => {
    for (const reason of ['failed', 'connectionLost'] as const) expect(canRetry({ direction: 'outgoing', phase: { kind: 'ended', reason, detail: null } })).toBe(true);
    for (const reason of ['missed', 'busy', 'rejected', 'remote'] as const) expect(canRetry({ direction: 'outgoing', phase: { kind: 'ended', reason, detail: null } })).toBe(false);
    expect(canRetry({ direction: 'outgoing', phase: { kind: 'ended', reason: 'local', detail: null } })).toBe(false);
    expect(canRetry({ direction: 'incoming', phase: { kind: 'ended', reason: 'failed', detail: null } })).toBe(false);
  });

  test('disposition : portrait, vidéo à deux, grille', () => {
    expect(callLayout({ members: { a: member() }, cameraOn: false, remoteStreams: {}, isGroup: false })).toBe('portrait');
    expect(callLayout({ members: { a: member() }, cameraOn: true, remoteStreams: {}, isGroup: false })).toBe('video-duo');
    expect(callLayout({ members: { a: member(), b: member({ userId: 'b' }) }, cameraOn: false, remoteStreams: {}, isGroup: true })).toBe('grid');
    expect([1, 2, 3, 4, 5, 6].map((count) => gridColumns(count, false, false))).toEqual([1, 1, 2, 2, 2, 2]);
    expect([1, 2, 3, 4, 5, 6].map((count) => gridColumns(count, true, false))).toEqual([1, 2, 2, 2, 3, 3]);
  });

  test('à quatre (L4.1 et W2.1), la rangée de quatre exige le paysage ET la hauteur compacte ; trois tuiles restent 2 × 2', () => {
    expect(gridColumns(4, true, true)).toBe(4);
    expect(gridColumns(4, true, false)).toBe(2);
    expect(gridColumns(4, false, true)).toBe(2);
    expect(gridColumns(4, false, false)).toBe(2);
    expect([true, false].map((compact) => gridColumns(3, true, compact))).toEqual([2, 2]);
  });

  const icons = (call: Omit<Parameters<typeof callStateIcons>[0], 'phase'>, layout: CallStateContext['layout'] = 'portrait') => callStateIcons({ phase: { kind: 'connected' }, ...call }, { online: true, signalingConnected: true, layout });

  test('icônes d’état : micro coupé, pair muet (à deux seulement), réseau faible (#24129)', () => {
    expect(icons({ micMuted: true, members: { a: member({ micMuted: true }) }, quality: quality('poor'), isGroup: false })).toEqual(['weak-network', 'mic-muted', 'peer-muted']);
    expect(icons({ micMuted: false, members: { a: member({ micMuted: true }) }, quality: quality('good'), isGroup: true })).toEqual([]);
  });

  test('« Micro coupé » reste à l’appel audio À DEUX : en vidéo comme dans la grille, le bouton Micro le dit déjà (P7.4, iOS `audioCallLayout`, que la scène de groupe ne monte pas)', () => {
    const muted = { micMuted: true, members: { a: member() }, quality: quality('poor'), isGroup: false };
    expect(icons(muted, 'portrait')).toEqual(['weak-network', 'mic-muted']);
    expect(icons(muted, 'video-duo')).toEqual(['weak-network']);
    expect(icons(muted, 'screen')).toEqual(['weak-network']);
    expect(icons(muted, 'grid')).toEqual(['weak-network']);
  });

  test('la survie de ma vidéo (#8047) n’est pas une icône de la rangée : c’est « Vidéo réduite », un maillon de la pile du haut (#18227, `call-service-pills.ts`)', () => {
    expect(icons({ micMuted: false, members: {}, quality: quality('poor', 'frozen'), isGroup: false })).toEqual(['weak-network']);
    expect(icons({ micMuted: false, members: {}, quality: quality('good', 'frozen'), isGroup: false })).toEqual([]);
  });

  test('la grille suit l’ORDRE D’ARRIVÉE : un pair qui se reconnecte garde sa case, ma vignette reste en dernier (P11.3)', () => {
    const arrived = { z: member({ userId: 'z', name: 'Zoé' }), b: member({ userId: 'b', name: 'Bob', link: 'reconnecting' }), a: member({ userId: 'a', name: 'Ana' }) };
    expect(membersInArrival(arrived).map((m) => m.name)).toEqual(['Zoé', 'Bob', 'Ana']);
    expect(membersInArrival({ ...arrived, b: { ...arrived.b, link: 'connected' } }).map((m) => m.name)).toEqual(['Zoé', 'Bob', 'Ana']);
  });

  test('la feuille des personnes, l’enregistrement et le duo gardent « les connectés d’abord, par nom »', () => {
    const ordered = orderedMembers({ z: member({ userId: 'z', name: 'Zoé' }), b: member({ userId: 'b', name: 'Bob', link: 'connecting' }), a: member({ userId: 'a', name: 'Ana' }) });
    expect(ordered.map((m) => m.name)).toEqual(['Ana', 'Zoé', 'Bob']);
  });

  test('horloge d’appel et phase du maillage', () => {
    expect(formatCallClock(65)).toBe('1:05');
    expect(formatCallClock(3_725)).toBe('1:02:05');
    expect(formatCallJournalClock(4)).toBe('00:04');
    expect(formatCallJournalClock(65)).toBe('01:05');
    expect(formatCallJournalClock(3_725)).toBe('1:02:05');
    expect(meshPhase({})).toBeNull();
    expect(meshPhase({ a: member(), b: member({ link: 'reconnecting' }) })).toBe('connected');
    expect(meshPhase({ a: member({ link: 'reconnecting' }) })).toBe('reconnecting');
  });
});

describe('la file des événements', () => {
  test('un événement reçu sans moteur est gardé, réveille le chargement, puis rendu dans l’ordre', () => {
    let woken = 0;
    setCallEngineWake(() => (woken += 1));
    const binding = bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    binding.dispatch('call:initiated', 1);
    binding.dispatch('call:signal', 2);
    expect(woken).toBe(2);
    const seen: unknown[] = [];
    listenCallEvents((event, payload) => seen.push([event, payload]), () => undefined);
    expect(seen).toEqual([['call:initiated', 1], ['call:signal', 2]]);
  });

  test('la file dit si un appel peut encore sonner : un appel fini entre-temps ne sonne plus', () => {
    const binding = bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    expect(pendingCallMayRing()).toBe(false);
    binding.dispatch('call:initiated', { callId: 'a' });
    expect(pendingCallMayRing()).toBe(true);
    binding.dispatch('call:ended', { callId: 'b' });
    expect(pendingCallMayRing()).toBe(true);
    binding.dispatch('call:ended', { callId: 'a' });
    expect(pendingCallMayRing()).toBe(false);
  });

  test('un appel décroché sur un autre appareil ou manqué ne sonne plus, et une sonnerie expirée sort de la file', () => {
    const binding = bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    binding.dispatch('call:initiated', { callId: 'a' });
    binding.dispatch('call:already-answered', { callId: 'a' });
    expect(pendingCallMayRing()).toBe(false);
    binding.dispatch('call:initiated', { callId: 'b' });
    binding.dispatch('call:missed', { callId: 'b' });
    expect(pendingCallMayRing()).toBe(false);
    binding.dispatch('call:initiated', { callId: 'c' });
    binding.dispatch('call:signal', { callId: 'c' });
    forgetPendingRings();
    expect(pendingCallMayRing()).toBe(false);
    const seen: string[] = [];
    listenCallEvents((event) => seen.push(event), () => undefined);
    expect(seen).toEqual(['call:already-answered', 'call:missed', 'call:signal']);
  });

  test('une connexion remplacée ne livre plus rien', () => {
    const first = bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    bindCallTransport({ connected: () => true, emit: () => undefined, request: async () => null });
    const seen: unknown[] = [];
    listenCallEvents((event) => seen.push(event), () => undefined);
    first.dispatch('call:ended', {});
    expect(seen).toEqual([]);
  });
});

describe('la bulle d’appel', () => {
  test('un résumé terminé se rappelle ; un appel en cours se rejoint', () => {
    expect(callNoticeTarget({ conversationId: 'c', metadata: { kind: 'call', callId: 'k', callType: 'video' } })).toEqual({ conversationId: 'c', callId: 'k', media: 'video', live: false, transcript: false, recording: null, participants: null, viewerId: '' });
    expect(callNoticeTarget({ conversationId: 'c', metadata: { kind: 'call-live', callId: 'k', callType: 'audio' } })).toMatchObject({ live: true, media: 'audio' });
    expect(callNoticeTarget({ conversationId: 'c', metadata: { kind: 'join' } })).toBeNull();
  });

  test('seul un appel ABOUTI (completed), identifié et qui a DURÉ offre sa transcription (#8048, #17878 A1.1)', () => {
    const offered = (metadata: Record<string, unknown>) => callNoticeTarget({ conversationId: 'c', metadata })?.transcript;
    expect(offered({ kind: 'call', outcome: 'completed', callId: 'k', durationSeconds: 272 })).toBe(true);
    expect(offered({ kind: 'call', outcome: 'completed', callId: 'k', durationSeconds: 0 })).toBe(false);
    expect(offered({ kind: 'call', outcome: 'completed', durationSeconds: 60 })).toBe(false);
    expect(offered({ kind: 'call-live', outcome: 'completed', callId: 'k', durationSeconds: 60 })).toBe(false);
  });

  test('un appel connecté puis interrompu (failed, avec sa durée), manqué ou refusé n’offre pas la transcription (#17878 A1.1)', () => {
    const offered = (outcome: unknown) => callNoticeTarget({ conversationId: 'c', metadata: { kind: 'call', outcome, callId: 'k', durationSeconds: 90 } })?.transcript;
    expect(offered('failed')).toBe(false);
    expect(offered('missed')).toBe(false);
    expect(offered('rejected')).toBe(false);
    expect(offered(undefined)).toBe(false);
  });

  test('l’enregistrement consenti rattaché à la bulle se réécoute depuis le fil (#8064)', () => {
    const recording = { id: 'att-rec', mimeType: 'audio/webm', fileUrl: '/u/rec.webm' } as unknown as Attachment;
    const image = { id: 'att-img', mimeType: 'image/png' } as unknown as Attachment;
    const summary = { conversationId: 'c', originalLanguage: 'en', metadata: { kind: 'call', callId: 'k' } };
    expect(callNoticeTarget({ ...summary, attachments: [image, recording] })?.recording).toEqual({ attachment: recording, language: 'en' });
    expect(callNoticeTarget({ ...summary, attachments: [image] })?.recording).toBeNull();
    expect(callNoticeTarget({ conversationId: 'c', metadata: { kind: 'call-live', callId: 'k' }, attachments: [recording] })?.recording).toBeNull();
  });

  test('un enregistrement VIDÉO de l’appel se revoit aussi depuis la bulle (#8437)', () => {
    const video = { id: 'att-vid', mimeType: 'video/webm', fileUrl: '/u/rec.webm' } as unknown as Attachment;
    expect(callNoticeTarget({ conversationId: 'c', metadata: { kind: 'call', callId: 'k' }, attachments: [video] })?.recording?.attachment).toBe(video);
  });
});

