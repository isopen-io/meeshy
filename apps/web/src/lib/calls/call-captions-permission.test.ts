import { describe, expect, test } from 'bun:test';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { createCaptions, type SpeechSource } from './call-captions-controller';
import { createCallStore, type ActiveCall } from './call-store';
import { browserTranscriptionConsent, type TranscriptionPermission } from './call-transcription-permission';

/** #24380 — la demande de transcrire MA voix, route par route, contre le vrai contrôleur. */

const PEER = 'u-peer';

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({
    callId: 'call-1', conversationId: 'c-1', media: 'audio', direction: 'outgoing', isGroup: false, title: 'Nadia', avatar: null, callerName: null,
    phase: { kind: 'connected' }, connectedAt: 0, endedDurationSec: null, micMuted: false, cameraOn: false, facing: 'user', screenSharing: false,
    members: { [PEER]: { userId: PEER, name: 'Nadia', avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected' } },
    display: 'full', localStream: null, remoteStreams: {}, captions: [], captionsMode: 'off', captionPeers: [], preview: null, previewed: false,
    transcription: 'idle', initiatorId: null, invitedBy: null, quality: null, ...overrides,
  }) as ActiveCall;

function harness(options: { readonly permission: TranscriptionPermission; readonly grant?: boolean | TranscriptionPermission; readonly speech?: boolean; readonly known?: Promise<unknown>; readonly consent?: ReturnType<typeof browserTranscriptionConsent>; readonly refuseSpeech?: boolean }) {
  const store = createCallStore();
  store.setState({ call: call() });
  let permission = options.permission;
  const captures: string[] = [];
  const asks: Array<(accepted: boolean) => void> = [];
  const requests: string[] = [];
  const speech: SpeechSource | null =
    options.speech === false
      ? null
      : ({ language, onFailure }) => {
          if (options.refuseSpeech === true) {
            onFailure('denied');
            return { stop: () => undefined };
          }
          captures.push(language);
          return { stop: () => undefined };
        };
  const port = createCaptions(
    { callId: 'call-1', read: () => store.getState().call, update: (fn) => { const c = store.getState().call; if (c !== null) store.setState({ call: fn(c) }); }, emit: () => undefined, viewerId: () => 'u-me', now: () => 1, repeat: () => 0, stopRepeat: () => undefined, shown: () => undefined, bye: () => undefined },
    {
      speech, language: () => 'fr', prism: () => ['fr'], viewerName: () => 'Moi', newId: () => 'w', elapsed: () => 0, serverMayHearCaptions: () => true,
      permission: () => options.consent?.read() ?? permission,
      requestPermission: async () => {
        if (options.consent !== undefined) {
          requests.push('consent');
          return options.consent.request();
        }
        requests.push('system');
        permission = options.grant === false ? 'denied' : options.grant === undefined || options.grant === true ? 'authorized' : options.grant;
        return permission;
      },
      ask: (answer) => void asks.push(answer),
      ...(options.known === undefined ? {} : { permissionKnown: options.known }),
    },
  );
  const peerListens = () => port.receive(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const learn = (next: TranscriptionPermission) => void (permission = next);
  return { port, store, captures, asks, requests, peerListens, settle, learn, state: () => store.getState().call?.transcription };
}

describe('seul l’autre lit les sous-titres (#24380)', () => {
  test('autorisée : la capture démarre sans rien demander', () => {
    const h = harness({ permission: 'authorized' });
    h.peerListens();
    expect(h.captures).toEqual(['fr']);
    expect(h.asks).toHaveLength(0);
  });

  test('jamais demandée : la plaque demande, rien ne démarre ; « Transcrire » ouvre la demande système puis lance la capture', async () => {
    const h = harness({ permission: 'notDetermined' });
    h.peerListens();
    expect(h.asks).toHaveLength(1);
    expect(h.captures).toEqual([]);
    h.asks[0]?.(true);
    await h.settle();
    expect(h.requests).toEqual(['system']);
    expect(h.captures).toEqual(['fr']);
    expect(h.state()).toBe('listening');
  });

  test('« Pas maintenant » : rien ne démarre et le système n’est pas sollicité', async () => {
    const h = harness({ permission: 'notDetermined' });
    h.peerListens();
    h.asks[0]?.(false);
    await h.settle();
    expect(h.requests).toEqual([]);
    expect(h.captures).toEqual([]);
  });

  test('une demande en attente n’est pas reposée à chaque réconciliation', () => {
    const h = harness({ permission: 'notDetermined' });
    h.peerListens();
    h.port.micChanged();
    h.port.micChanged();
    expect(h.asks).toHaveLength(1);
  });

  test('« Transcrire » puis refus du système : rien ne démarre, l’état dit refusé', async () => {
    const h = harness({ permission: 'notDetermined', grant: false });
    h.peerListens();
    h.asks[0]?.(true);
    await h.settle();
    expect(h.captures).toEqual([]);
    expect(h.state()).toBe('denied');
  });

  test('permission déjà refusée : rien, pas de plaque', () => {
    const h = harness({ permission: 'denied' });
    h.peerListens();
    expect(h.asks).toHaveLength(0);
    expect(h.captures).toEqual([]);
  });

  test('navigateur qui ne transcrit pas : pas de plaque, rien ne démarre', () => {
    const h = harness({ permission: 'notDetermined', speech: false });
    h.peerListens();
    expect(h.asks).toHaveLength(0);
    expect(h.captures).toEqual([]);
  });

  test('raccrocher pendant la demande : « Transcrire » tardif ne lance rien', async () => {
    const h = harness({ permission: 'notDetermined' });
    h.peerListens();
    h.port.stop(false);
    h.asks[0]?.(true);
    await h.settle();
    expect(h.requests).toEqual([]);
    expect(h.captures).toEqual([]);
  });
});

describe('mon panneau est ouvert (#24380)', () => {
  test('jamais demandée : la demande système directe, sans plaque, puis la capture', async () => {
    const h = harness({ permission: 'notDetermined' });
    h.port.toggle();
    expect(h.asks).toHaveLength(0);
    await h.settle();
    expect(h.requests).toEqual(['system']);
    expect(h.captures).toEqual(['fr']);
  });

  test('refusée par le système : rien ne démarre, l’état le dit', async () => {
    const h = harness({ permission: 'notDetermined', grant: false });
    h.port.toggle();
    await h.settle();
    expect(h.captures).toEqual([]);
    expect(h.state()).toBe('denied');
  });

  test('la demande système échoue sans refus (micro occupé) : rien ne démarre, et l’état ne dit pas « refusé »', async () => {
    const h = harness({ permission: 'notDetermined', grant: 'notDetermined' });
    h.port.toggle();
    await h.settle();
    expect(h.requests).toEqual(['system']);
    expect(h.captures).toEqual([]);
    expect(h.state()).not.toBe('denied');
  });

  test('navigateur qui ne transcrit pas : l’erreur est dite, rien ne démarre', () => {
    const h = harness({ permission: 'authorized', speech: false });
    h.port.toggle();
    expect(h.state()).toBe('unsupported');
    expect(h.captures).toEqual([]);
  });
});

describe('ce que le navigateur dit de la permission arrive APRÈS le premier besoin (#24380)', () => {
  const pending = () => {
    let resolve: () => void = () => undefined;
    const known = new Promise<void>((done) => void (resolve = done));
    return { known, resolve };
  };

  test('le micro déjà accordé, appris après coup : ni plaque ni demande système, la capture démarre', async () => {
    const { known, resolve } = pending();
    const h = harness({ permission: 'notDetermined', known });
    h.peerListens();
    expect(h.asks).toHaveLength(0);
    expect(h.captures).toEqual([]);
    h.learn('authorized');
    resolve();
    await h.settle();
    expect(h.asks).toHaveLength(0);
    expect(h.requests).toEqual([]);
    expect(h.captures).toEqual(['fr']);
  });

  test('mon panneau ouvert avant la réponse : aucune demande système tant que le navigateur n’a rien dit', async () => {
    const { known, resolve } = pending();
    const h = harness({ permission: 'notDetermined', known });
    h.port.toggle();
    await h.settle();
    expect(h.requests).toEqual([]);
    h.learn('authorized');
    resolve();
    await h.settle();
    expect(h.requests).toEqual([]);
    expect(h.captures).toEqual(['fr']);
  });

  test('jamais demandée, apprise après coup : la plaque se pose une fois la réponse connue', async () => {
    const { known, resolve } = pending();
    const h = harness({ permission: 'notDetermined', known });
    h.peerListens();
    expect(h.asks).toHaveLength(0);
    resolve();
    await h.settle();
    expect(h.asks).toHaveLength(1);
  });

  test('raccrocher avant la réponse : rien ne se demande ensuite', async () => {
    const { known, resolve } = pending();
    const h = harness({ permission: 'notDetermined', known });
    h.peerListens();
    h.port.stop(false);
    resolve();
    await h.settle();
    expect(h.asks).toHaveLength(0);
    expect(h.captures).toEqual([]);
  });
});

describe('l’accord retenu par l’utilisateur sur le web (D-270)', () => {
  const storage = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
  };
  const consent = (held = storage()) => browserTranscriptionConsent({ storage: held, scope: 'u-me' });

  test('micro accordé, accord absent, l’autre lit : la plaque est posée et rien ne part avant « Transcrire »', async () => {
    const h = harness({ permission: 'authorized', consent: consent() });
    h.peerListens();
    expect(h.asks).toHaveLength(1);
    expect(h.captures).toEqual([]);
    h.asks[0]?.(true);
    await h.settle();
    expect(h.captures).toEqual(['fr']);
    expect(h.state()).toBe('listening');
  });

  test('« Pas maintenant » : aucun segment ne part, l’accord reste absent', async () => {
    const held = storage();
    const h = harness({ permission: 'authorized', consent: consent(held) });
    h.peerListens();
    h.asks[0]?.(false);
    await h.settle();
    expect(h.captures).toEqual([]);
    expect(consent(held).read()).toBe('notDetermined');
  });

  test('ouvrir mes propres sous-titres vaut accord : pas de plaque, l’accord est retenu, la capture démarre', async () => {
    const held = storage();
    const h = harness({ permission: 'notDetermined', consent: consent(held) });
    h.port.toggle();
    await h.settle();
    expect(h.asks).toHaveLength(0);
    expect(h.requests).toEqual(['consent']);
    expect(h.captures).toEqual(['fr']);
    expect(consent(held).read()).toBe('authorized');
  });

  test('accord donné, puis le moteur de reconnaissance refuse : l’état dit « refusé » et plus rien ne se demande', async () => {
    const held = storage();
    held.setItem('meeshy.call.transcription-consent.u-me', '1');
    const h = harness({ permission: 'notDetermined', consent: consent(held), refuseSpeech: true });
    h.peerListens();
    expect(h.state()).toBe('denied');
    h.port.micChanged();
    expect(h.asks).toHaveLength(0);
    expect(h.requests).toEqual([]);
  });

  test('accord déjà donné : la capture démarre sans plaque ni nouvelle demande', () => {
    const held = storage();
    held.setItem('meeshy.call.transcription-consent.u-me', '1');
    const h = harness({ permission: 'notDetermined', consent: consent(held) });
    h.peerListens();
    expect(h.asks).toHaveLength(0);
    expect(h.requests).toEqual([]);
    expect(h.captures).toEqual(['fr']);
  });
});
