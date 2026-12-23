import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { isAwaitingTranslation, TRANSLATION_WAIT_MS } from './call-captions';
import { CHANNEL_PING_MS, createCaptions, type SpeechResult, type SpeechSource } from './call-captions-controller';
import { createCallStore, type ActiveCall, type CallMember } from './call-store';
import { browserTranscriptionConsent, transcriptionConsentKey, withdrawTranscriptionConsent } from './call-transcription-permission';

/**
 * LES SOUS-TITRES D'UN APPEL, VIVANTS (#8048) — le contrôleur contre un vrai
 * magasin d'appel, un socket, un canal de données et une reconnaissance vocale
 * simulés : ce qu'il ÉMET (charges exactes) et ce que le lecteur LIT.
 */

const ME = 'u-me';
const PEER = 'u-peer';

const member = (userId: string, name: string): CallMember => ({ userId, name, avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' });

const activeCall = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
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
  members: { [PEER]: member(PEER, 'Nadia Benali') },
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

type FakeChannel = { readyState: string; sent: string[]; send: (raw: string) => void; onmessage: ((event: { data: unknown }) => void) | null; onclose: (() => void) | null };

const channel = (): FakeChannel => {
  const self: FakeChannel = { readyState: 'open', sent: [], send: (raw) => void self.sent.push(raw), onmessage: null, onclose: null };
  return self;
};

function harness(options: { readonly speech?: 'supported' | 'unsupported' | 'denied'; readonly regime?: () => 'clear' | 'sealed'; readonly consent?: ReturnType<typeof browserTranscriptionConsent> } = {}) {
  const regime = options.regime ?? (() => 'clear');
  const store = createCallStore();
  store.setState({ call: activeCall() });
  const emitted: Array<readonly [string, unknown]> = [];
  const repeats: Array<{ readonly fn: () => void; readonly ms: number; stopped: boolean }> = [];
  const captures: Array<{ readonly language: string; readonly onResult: (result: SpeechResult) => void; stopped: boolean }> = [];
  let clock = 10_000;
  let elapsed = 3_000;
  let shown = 0;
  const byes: string[] = [];
  const asks: Array<(accepted: boolean) => void> = [];
  const consent = options.consent;
  let cancelled = 0;
  let ids = 0;
  const speech: SpeechSource | null =
    options.speech === 'unsupported'
      ? null
      : ({ language, onResult, onFailure }) => {
          if (options.speech === 'denied') {
            onFailure('denied');
            return { stop: () => undefined };
          }
          const capture = { language, onResult, stopped: false };
          captures.push(capture);
          return { stop: () => void (capture.stopped = true) };
        };
  const port = createCaptions(
    {
      callId: 'call-1',
      read: () => store.getState().call,
      update: (fn) => {
        const call = store.getState().call;
        if (call !== null) store.setState({ call: fn(call) });
      },
      emit: (event, payload) => void emitted.push([event, payload]),
      viewerId: () => ME,
      now: () => clock,
      repeat: (fn, ms) => repeats.push({ fn, ms, stopped: false }) - 1,
      stopRepeat: (handle) => {
        const entry = repeats[handle as number];
        if (entry !== undefined) entry.stopped = true;
      },
      shown: () => void (shown += 1),
      bye: (userId) => void byes.push(userId),
    },
    { speech, language: () => 'fr', prism: () => ['fr'], viewerName: () => 'Moi Même', newId: () => `w-${++ids}`, elapsed: () => elapsed, serverMayHearCaptions: (conversationId) => conversationId === 'c-1' && regime() === 'clear',
      ...(consent === undefined ? {} : { permission: consent.read, requestPermission: consent.request, watchWithdrawal: consent.watch, ask: (answer: (accepted: boolean) => void) => void asks.push(answer), cancelAsk: () => void (cancelled += 1) }),
    },
  );
  return {
    port,
    store,
    emitted,
    repeats,
    captures,
    call: () => store.getState().call,
    tick: (ms: number) => {
      clock += ms;
      elapsed += ms;
    },
    elapsed: () => elapsed,
    jumpWall: (ms: number) => void (clock += ms),
    shown: () => shown,
    byes: () => [...byes],
    asks,
    cancelled: () => cancelled,
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    say: (text: string, isFinal: boolean, confidence = 0.9) => captures.at(-1)?.onResult({ text, isFinal, confidence }),
    events: (name: string) => emitted.filter(([event]) => event === name).map(([, payload]) => payload),
  };
}

const translated = (overrides: Record<string, unknown> = {}) => ({
  callId: 'call-1',
  segment: { id: 'w-peer-1', text: 'Hello everyone', translatedText: 'Bonjour à tous', speakerId: PEER, speakerDisplayName: 'Nadia Benali', startMs: 0, endMs: 900, isFinal: true, sourceLanguage: 'en', targetLanguage: 'fr', confidence: 0.9, capturedAtMs: 5_000, ...overrides },
});

describe('recevoir les sous-titres (G1, G2, G4)', () => {
  test('un segment traduit entre au journal ; le mode traduit le lit traduit, le mode original tel qu’il a été dit', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.call()?.captions).toEqual([{ id: 'w-peer-1', speakerId: PEER, speakerName: 'Nadia Benali', original: 'Hello everyone', translated: 'Bonjour à tous', pair: { from: 'en', to: 'fr' }, origin: { language: 'en', foreign: true, awaitingUntil: null }, isFinal: true, at: 5_000, mine: false }]);
  });

  test('un segment sans heure de capture (un client ancien) se range à l’heure où il arrive, jamais en tête du journal', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ id: 'a', capturedAtMs: 9_000 }));
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ id: 'b', capturedAtMs: undefined }));
    expect(h.call()?.captions.map((caption) => [caption.id, caption.at])).toEqual([
      ['a', 9_000],
      ['b', 10_000],
    ]);
  });

  test('un segment d’un AUTRE appel ou que je prétendrais avoir dit est écarté', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, { ...translated(), callId: 'call-2' });
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ speakerId: ME }));
    expect(h.call()?.captions).toEqual([]);
  });

  test('le bouton suit off → traduit → original → off et le dit au pair par call:transcription-active', () => {
    const h = harness();
    h.port.toggle();
    expect(h.call()?.captionsMode).toBe('translated');
    h.port.toggle();
    expect(h.call()?.captionsMode).toBe('original');
    h.port.toggle();
    expect(h.call()?.captionsMode).toBe('off');
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_ACTIVE)).toEqual([
      { callId: 'call-1', active: true },
      { callId: 'call-1', active: false },
    ]);
  });

  test('des sous-titres AFFICHÉS comptent pour call:analytics ; reçus panneau fermé, non', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.shown()).toBe(0);
    h.port.toggle();
    expect(h.shown()).toBe(1);
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ id: 'w-peer-2' }));
    expect(h.shown()).toBe(2);
  });

  test('un pair qui ouvre son panneau est retenu, puis oublié quand il le ferme', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
    expect(h.call()?.captionPeers).toEqual([PEER]);
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: false });
    expect(h.call()?.captionPeers).toEqual([]);
  });
});

describe('le canal de données (B10)', () => {
  test('une entrée P2P est attribuée au pair du LIEN, puis enrichie par la traduction de la passerelle en UNE ligne', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    peer.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id: 'w-peer-1', callId: 'call-1', speakerId: 'u-quelqu-un', speakerDisplayName: 'Usurpateur', text: 'Hello everyone', language: 'en', capturedAtMs: 5_000, isFinal: true, confidence: 0.9 } }) });
    expect(h.call()?.captions[0]).toMatchObject({ speakerId: PEER, speakerName: 'Nadia Benali', original: 'Hello everyone', translated: null });
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.call()?.captions).toHaveLength(1);
    expect(h.call()?.captions[0]?.translated).toBe('Bonjour à tous');
  });

  test('l’entrée P2P d’une langue hors du Prisme part tout de suite dans sa langue, et attend sa traduction 8 s ; la traduction y met fin sur place', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    peer.onmessage?.({ data: JSON.stringify({ type: 'transcript-entry', entry: { id: 'w-peer-1', callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Nadia Benali', text: 'Hello everyone', language: 'en', capturedAtMs: 5_000, isFinal: true, confidence: 0.9 } }) });
    expect(h.call()?.captions[0]?.origin).toEqual({ language: 'en', foreign: true, awaitingUntil: 3_000 + TRANSLATION_WAIT_MS });
    h.tick(2_000);
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.call()?.captions[0]?.origin).toEqual({ language: 'en', foreign: true, awaitingUntil: null });
  });

  test('un final hors du Prisme qui ne reçoit jamais sa traduction cesse d’être attendu 8 s après sa RÉCEPTION, mesurées sur l’horloge monotone (#20298)', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ translatedText: undefined, targetLanguage: undefined }));
    const line = () => h.call()?.captions[0];
    expect(line()?.translated).toBeNull();
    h.tick(TRANSLATION_WAIT_MS - 1);
    expect(isAwaitingTranslation(line()!, h.elapsed())).toBe(true);
    h.tick(1);
    expect(isAwaitingTranslation(line()!, h.elapsed())).toBe(false);
  });

  test('une répétition du même énoncé ne prolonge pas l’attente', () => {
    const h = harness();
    const unserved = translated({ translatedText: undefined, targetLanguage: undefined });
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, unserved);
    h.tick(5_000);
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, unserved);
    h.tick(TRANSLATION_WAIT_MS - 5_000);
    expect(isAwaitingTranslation(h.call()!.captions[0]!, h.elapsed())).toBe(false);
  });
  test('une phrase dans une langue du lecteur n’est ni étiquetée ni attendue ; la mienne ne porte aucune langue', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ id: 'fr', text: 'Salut', translatedText: undefined, sourceLanguage: 'fr', targetLanguage: 'fr' }));
    expect(h.call()?.captions[0]?.origin).toEqual({ language: 'fr', foreign: false, awaitingUntil: null });
    h.port.toggle();
    h.say('Bonjour', true);
    expect(h.call()?.captions.find((line) => line.mine)?.origin ?? null).toBeNull();
  });

  test('un « bye » du pair remonte avec son émetteur ; un ping est du bruit (#9085)', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    peer.onmessage?.({ data: '{"type":"ping"}' });
    expect(h.byes()).toEqual([]);
    peer.onmessage?.({ data: '{"type":"bye","reason":"completed"}' });
    expect(h.byes()).toEqual([PEER]);
  });

  test('un ping part toutes les 15 s ; raccrocher envoie « bye » puis se tait', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    expect(h.repeats.map((entry) => entry.ms)).toEqual([CHANNEL_PING_MS]);
    h.repeats[0]?.fn();
    expect(peer.sent).toEqual(['{"type":"ping"}']);
    h.port.stop(true);
    expect(JSON.parse(peer.sent.at(-1) ?? '{}')).toEqual({ type: 'bye', reason: 'completed' });
    expect(h.repeats[0]?.stopped).toBe(true);
    expect(peer.onmessage).toBeNull();
  });
});

describe('le web transcrit son micro (G3, G5)', () => {
  test('rien n’est capté tant que personne n’écoute ; mon panneau ouvert lance la reconnaissance dans la langue du lecteur', () => {
    const h = harness();
    expect(h.captures).toHaveLength(0);
    h.port.toggle();
    expect(h.captures.map((capture) => capture.language)).toEqual(['fr']);
    expect(h.call()?.transcription).toBe('listening');
    h.port.toggle();
    h.port.toggle();
    expect(h.captures[0]?.stopped).toBe(true);
    expect(h.call()?.transcription).toBe('idle');
  });

  test('un PAIR qui écoute fait transcrire mon micro, même panneau fermé (TranscriptionCapturePolicy)', () => {
    const h = harness();
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
    expect(h.captures).toHaveLength(1);
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: false });
    expect(h.captures[0]?.stopped).toBe(true);
  });

  test('micro coupé, ma voix n’est plus captée ni envoyée ; rallumé, la capture reprend (#8475)', () => {
    const h = harness();
    h.port.toggle();
    expect(h.captures).toHaveLength(1);
    h.store.setState({ call: { ...h.call()!, micMuted: true } });
    h.port.micChanged();
    expect(h.captures[0]?.stopped).toBe(true);
    h.say('dit micro coupé', true);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toHaveLength(0);
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
    expect(h.captures).toHaveLength(1);
    h.store.setState({ call: { ...h.call()!, micMuted: false } });
    h.port.micChanged();
    expect(h.captures).toHaveLength(2);
  });

  test('les révisions partent en P2P ; le FINAL part AUSSI par call:transcription-segment, à la charge exacte', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    h.port.toggle();
    h.tick(1_200);
    h.say('Bonjour', false, 0);
    h.tick(800);
    h.say(' Bonjour à tous ', true, 0.87);
    const entries = peer.sent.map((raw) => JSON.parse(raw) as { type: string; entry: { id: string; text: string; isFinal: boolean } });
    expect(entries.map((message) => [message.type, message.entry.id, message.entry.text, message.entry.isFinal])).toEqual([
      ['transcript-entry', 'w-1', 'Bonjour', false],
      ['transcript-entry', 'w-1', 'Bonjour à tous', true],
    ]);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toEqual([
      { callId: 'call-1', segment: { id: 'w-1', text: 'Bonjour à tous', speakerId: ME, startMs: 1_200, endMs: 2_000, isFinal: true, confidence: 0.87, language: 'fr', capturedAtMs: 11_200 } },
    ]);
    expect(h.call()?.captions).toEqual([{ id: 'w-1', speakerId: ME, speakerName: 'Moi Même', original: 'Bonjour à tous', translated: null, pair: null, origin: null, isFinal: true, at: 11_200, mine: true }]);
    h.say('Deuxième phrase', true);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT).map((payload) => (payload as { segment: { id: string } }).segment.id)).toEqual(['w-1', 'w-2']);
  });

  test('sans reconnaissance vocale, on REÇOIT quand même, et l’état le dit', () => {
    const h = harness({ speech: 'unsupported' });
    expect(h.call()?.transcription).toBe('unsupported');
    h.port.toggle();
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.call()?.captions).toHaveLength(1);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toEqual([]);
  });

  test('un micro refusé à la reconnaissance se dit, et n’est pas réclamé en boucle', () => {
    const h = harness({ speech: 'denied' });
    h.port.toggle();
    expect(h.call()?.transcription).toBe('denied');
    h.port.toggle();
    h.port.toggle();
    h.port.toggle();
    expect(h.call()?.transcription).toBe('denied');
  });

  test('la fin de l’appel coupe la capture ; plus rien ne part ensuite', () => {
    const h = harness();
    h.port.toggle();
    h.port.stop(false);
    expect(h.captures[0]?.stopped).toBe(true);
    h.say('trop tard', true);
    h.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated());
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toEqual([]);
    expect(h.call()?.captions).toEqual([]);
  });
});

describe('une conversation chiffrée de bout en bout n’envoie aucune parole à la passerelle (#13720)', () => {
  test('ouvrir les sous-titres n’annonce rien, ne capture rien, et le panneau dit pourquoi', () => {
    const h = harness({ regime: () => 'sealed' });
    h.port.toggle();
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_ACTIVE)).toEqual([]);
    expect(h.captures).toEqual([]);
    expect(h.call()?.transcription).toBe('sealed');
  });

  test('un pair qui lit ne fait pas capturer mon micro', () => {
    const h = harness({ regime: () => 'sealed' });
    h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
    expect(h.captures).toEqual([]);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toEqual([]);
  });

  test('une conversation qui devient chiffrée pendant la capture : la phrase suivante ne part pas, la capture s’arrête', () => {
    let sealed = false;
    const h = harness({ regime: () => (sealed ? 'sealed' : 'clear') });
    const link = channel();
    h.port.attach(PEER, link as unknown as RTCDataChannel);
    h.port.toggle();
    expect(h.captures).toHaveLength(1);
    sealed = true;
    h.say('le code est 4512', true);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toEqual([]);
    expect(link.sent.some((raw) => raw.includes('4512'))).toBe(false);
    expect(h.captures[0]?.stopped).toBe(true);
    expect(h.call()?.transcription).toBe('sealed');
  });

  test('une conversation en clair garde ses sous-titres', () => {
    const h = harness();
    h.port.toggle();
    h.say('bonjour', true);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_ACTIVE)).toHaveLength(1);
    expect(h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT)).toHaveLength(1);
  });
});

/**
 * L'ATTENTE D'UNE TRADUCTION SE MESURE CHEZ LE LECTEUR, SUR UNE HORLOGE QUI NE SAUTE PAS (#20298) —
 * l'heure de capture de l'orateur (`at`) ne range que le journal ; l'échéance part de la RÉCEPTION
 * et se compte sur l'horloge monotone (`performance.now()`), qu'un réglage ou une correction NTP de
 * l'horloge murale ne déplace pas.
 */
describe('l’échéance de l’attente ne dépend d’aucune horloge murale (#20298)', () => {
  const HOUR = 3_600_000;
  const SPEAKER_NOW = 1_763_800_000_000;
  const p2p = (at: number) => ({ type: 'transcript-entry', entry: { id: 'w-peer-1', callId: 'call-1', speakerId: PEER, speakerDisplayName: 'Nadia Benali', text: 'Hello everyone', language: 'en', capturedAtMs: at, isFinal: true, confidence: 0.9 } });

  for (const [label, skew] of [
    ['en avance d’une heure', HOUR],
    ['en retard d’une heure', -HOUR],
  ] as const) {
    test(`l’horloge de l’orateur ${label} : l’attente tombe ${TRANSLATION_WAIT_MS} ms après la réception, par le canal de données comme par la passerelle`, () => {
      const viaChannel = harness();
      const peer = channel();
      viaChannel.port.attach(PEER, peer as unknown as RTCDataChannel);
      peer.onmessage?.({ data: JSON.stringify(p2p(SPEAKER_NOW + skew)) });
      const viaGateway = harness();
      viaGateway.port.receive(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, translated({ translatedText: undefined, targetLanguage: undefined, capturedAtMs: SPEAKER_NOW + skew }));
      for (const h of [viaChannel, viaGateway]) {
        expect(h.call()?.captions[0]?.at).toBe(SPEAKER_NOW + skew);
        h.tick(TRANSLATION_WAIT_MS - 1);
        expect(isAwaitingTranslation(h.call()!.captions[0]!, h.elapsed())).toBe(true);
        h.tick(1);
        expect(isAwaitingTranslation(h.call()!.captions[0]!, h.elapsed())).toBe(false);
      }
    });
  }

  for (const [label, jump] of [
    ['recule d’une heure', -HOUR],
    ['avance d’une heure', HOUR],
  ] as const) {
    test(`l’horloge murale locale ${label} pendant l’attente : l’attente tombe toujours ${TRANSLATION_WAIT_MS} ms après la réception`, () => {
      const h = harness();
      const peer = channel();
      h.port.attach(PEER, peer as unknown as RTCDataChannel);
      peer.onmessage?.({ data: JSON.stringify(p2p(10_000)) });
      h.tick(1_000);
      h.jumpWall(jump);
      h.tick(TRANSLATION_WAIT_MS - 1_001);
      expect(isAwaitingTranslation(h.call()!.captions[0]!, h.elapsed())).toBe(true);
      h.tick(1);
      expect(isAwaitingTranslation(h.call()!.captions[0]!, h.elapsed())).toBe(false);
    });
  }

  test('un message sans heure de capture reste servi, rangé à l’heure murale de sa réception, et attend sur la monotone', () => {
    const h = harness();
    const peer = channel();
    h.port.attach(PEER, peer as unknown as RTCDataChannel);
    peer.onmessage?.({ data: JSON.stringify(p2p(0)) });
    expect(h.call()?.captions[0]).toMatchObject({ original: 'Hello everyone', at: 10_000 });
    expect(h.call()?.captions[0]?.origin?.awaitingUntil).toBe(3_000 + TRANSLATION_WAIT_MS);
  });
});

describe('retirer l’accord de transcrire ma voix pendant un appel l’arrête aussitôt (#26037, D-270)', () => {
  const appareil = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) };
  };

  async function enAppel(options: { readonly panneau: boolean; readonly pair: boolean }) {
    const storage = appareil();
    const events = new EventTarget();
    const consent = browserTranscriptionConsent({ storage, scope: ME, events });
    await consent.request();
    const h = harness({ consent });
    const lire = (active: boolean) => h.port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active });
    if (options.pair) lire(true);
    if (options.panneau) h.port.toggle();
    const lien = channel();
    h.port.attach(PEER, lien as unknown as RTCDataChannel);
    const retirer = () => withdrawTranscriptionConsent({ storage, scope: ME });
    const segments = () => h.events(CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT).length;
    return { h, storage, events, consent, lien, lire, retirer, segments };
  }

  test('retrait : la capture s’arrête sur-le-champ, plus aucun segment ne part, ni socket ni P2P', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    appel.h.say('avant', true);
    expect(appel.segments()).toBe(1);
    expect(appel.lien.sent).toHaveLength(1);

    appel.retirer();

    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
    appel.h.say('après', true);
    expect(appel.segments()).toBe(1);
    expect(appel.lien.sent).toHaveLength(1);
    expect(appel.h.call()?.transcription).toBe('idle');
  });

  test('l’autre lit encore : la plaque se repose, et « Transcrire » seul relance', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    appel.retirer();
    expect(appel.h.asks).toHaveLength(1);
    appel.h.asks[0]?.(true);
    await appel.h.settle();
    appel.h.say('de nouveau', true);
    expect(appel.segments()).toBe(1);
  });

  test('mon panneau ouvert : le retrait n’est pas repris d’office comme un accord, ni par le micro ni par le mode suivant', async () => {
    const appel = await enAppel({ panneau: true, pair: true });
    appel.retirer();
    await appel.h.settle();
    appel.h.store.setState({ call: { ...appel.h.call()!, micMuted: true } });
    appel.h.port.micChanged();
    appel.h.store.setState({ call: { ...appel.h.call()!, micMuted: false } });
    appel.h.port.micChanged();
    appel.h.port.toggle();
    await appel.h.settle();

    expect(appel.consent.read()).toBe('notDetermined');
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
  });

  test('seul mon panneau est ouvert : ni plaque « l’autre lit », ni capture', async () => {
    const appel = await enAppel({ panneau: true, pair: false });
    appel.retirer();
    await appel.h.settle();
    expect(appel.h.asks).toHaveLength(0);
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
  });

  test('rouvrir MES sous-titres après le retrait est un nouveau geste : il vaut accord', async () => {
    const appel = await enAppel({ panneau: true, pair: false });
    appel.retirer();
    appel.h.port.toggle();
    appel.h.port.toggle();
    appel.h.port.toggle();
    await appel.h.settle();
    expect(appel.consent.read()).toBe('authorized');
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true, false]);
  });

  test('« Pas maintenant » à la plaque reposée : rien ne repart', async () => {
    const appel = await enAppel({ panneau: true, pair: true });
    appel.retirer();
    appel.h.asks[0]?.(false);
    await appel.h.settle();
    expect(appel.consent.read()).toBe('notDetermined');
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
  });

  test('retrait depuis un AUTRE onglet : l’événement de stockage arrête la capture', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    const key = transcriptionConsentKey(ME);
    appel.storage.removeItem(key);
    appel.events.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }));
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
  });

  test('la clé disparue sans aucun signal : la phrase suivante ne part pas', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    appel.storage.removeItem(transcriptionConsentKey(ME));
    appel.h.say('après', true);
    expect(appel.segments()).toBe(0);
    expect(appel.lien.sent).toHaveLength(0);
    expect(appel.h.captures.map((capture) => capture.stopped)).toEqual([true]);
  });

  test('le retrait d’un autre compte de l’appareil ne touche pas mon appel', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    withdrawTranscriptionConsent({ storage: appel.storage, scope: 'u-autre' });
    appel.h.say('toujours là', true);
    expect(appel.segments()).toBe(1);
  });

  test('après raccroché, un retrait ne réveille rien', async () => {
    const appel = await enAppel({ panneau: false, pair: true });
    appel.h.port.stop(false);
    appel.retirer();
    expect(appel.h.asks).toHaveLength(0);
    expect(appel.h.captures).toHaveLength(1);
  });
});
