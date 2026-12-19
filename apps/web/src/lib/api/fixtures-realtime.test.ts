import { describe, expect, test } from 'bun:test';

import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import {
  ATTACHMENT_PROTECTION_FIELDS,
  maskedAttachment,
} from '@meeshy/shared/utils/attachment-protection';

import { decodeSignal } from '@/lib/calls/call-decode';

import { VIEWER_ID } from './fixtures-base';
import { CALL_PEER_FLAG } from './fixtures-call-ack';
import { CALL_PEER_USER_ID } from './fixtures-call-peer';
import { CONVERSATIONS, conversationsWithSurged, resetSurgedConversationsForTests } from './fixtures';
import {
  LIVE_3_ATTACHMENT_ID,
  LIVE_3_AUDIO_URL,
  LIVE_3_ID,
  LIVE_CONVERSATION_ID,
  LIVE_MESSAGES,
} from './fixtures-live';
import {
  createFixturesSocketClient,
  FIXTURES_CONNECTED_AT_GLOBAL,
  LIVE_SCHEDULE,
  recordSurgedFromEntry,
} from './fixtures-realtime';

describe('createFixturesSocketClient (#5793) — le bouchon de fixtures', () => {
  test('`connect()` émet `authenticated` SYNCHRONEMENT, avec l’identité du POC', () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    let received: unknown = null;
    client.on(SERVER_EVENTS.AUTHENTICATED, (payload) => {
      received = payload;
    });

    client.connect();

    expect(client.connected).toBe(true);
    expect(received).toEqual({
      success: true,
      user: { id: 'u-viewer', language: 'fr', isAnonymous: false },
      version: 'fixtures',
    });
    client.disconnect();
  });

  /**
   * LE ZÉRO DE LA CHRONOLOGIE EST OBSERVABLE (#9267) — `LIVE_SCHEDULE` se
   * compte depuis `connect()`, qui survient quand les chunks `realtime` et
   * `fixtures-realtime` ont fini d'arriver : un instant MURAL, jamais une
   * constante du build. Le gate navigateur le lit ici au lieu de le supposer.
   */
  test('`connect()` annonce son instant sous FIXTURES_CONNECTED_AT_GLOBAL — le zéro de la chronologie', () => {
    Reflect.deleteProperty(globalThis, FIXTURES_CONNECTED_AT_GLOBAL);
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    expect(Reflect.get(globalThis, FIXTURES_CONNECTED_AT_GLOBAL)).toBeUndefined();

    const before = Date.now();
    client.connect();
    const announced: unknown = Reflect.get(globalThis, FIXTURES_CONNECTED_AT_GLOBAL);
    client.disconnect();
    Reflect.deleteProperty(globalThis, FIXTURES_CONNECTED_AT_GLOBAL);

    expect(typeof announced).toBe('number');
    expect(announced as number).toBeGreaterThanOrEqual(before);
    expect(announced as number).toBeLessThanOrEqual(Date.now());
  });

  test('`disconnect()` coupe le keepalive de frappe — aucun `typing:start` après', async () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    let count = 0;
    client.on(SERVER_EVENTS.TYPING_START, () => (count += 1));
    client.connect();
    client.disconnect();

    await new Promise((r) => setTimeout(r, 20));
    expect(client.connected).toBe(false);
    expect(count).toBe(0);
  });

  test('`emit` est un no-op — jamais d’exception, aucune boucle vers soi-même', () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    expect(() => client.emit('typing:start', { conversationId: 'c-deploiement' })).not.toThrow();
  });

  test('`off` retire l’écouteur — plus reçu après', () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    let count = 0;
    const handler = () => (count += 1);
    client.on(SERVER_EVENTS.AUTHENTICATED, handler);
    client.off(SERVER_EVENTS.AUTHENTICATED, handler);
    client.connect();
    client.disconnect();
    expect(count).toBe(0);
  });

  /**
   * LA CHRONOLOGIE `c-live` (#6171, G6) — `disconnect()` annule AUSSI les
   * minuteurs À UN COUP (`atMs`), pas seulement l'intervalle répété
   * d'Amina : sans cette extension, un `disconnect()` survenu entre deux
   * événements laissait le suivant partir dans le vide.
   */
  test('`disconnect()` coupe AUSSI la chronologie `c-live` (minuteurs à un coup)', async () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    let translations = 0;
    client.on(SERVER_EVENTS.MESSAGE_TRANSLATION, () => (translations += 1));
    client.connect();
    client.disconnect();

    await new Promise((r) => setTimeout(r, 2100));
    expect(translations).toBe(0);
  });

  test('la chronologie `c-live` greffe la traduction anglaise à 2 s puis française à 3,5 s', async () => {
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    const received: unknown[] = [];
    client.on(SERVER_EVENTS.MESSAGE_TRANSLATION, (payload) => received.push(payload));
    client.connect();

    await new Promise((r) => setTimeout(r, 2200));
    expect(received).toHaveLength(1);
    expect((received[0] as { translations: readonly { targetLanguage: string }[] }).translations[0]?.targetLanguage).toBe('en');

    await new Promise((r) => setTimeout(r, 1500));
    expect(received).toHaveLength(2);
    expect((received[1] as { translations: readonly { targetLanguage: string }[] }).translations[0]?.targetLanguage).toBe('fr');

    client.disconnect();
  });

  /**
   * `conversation:new` (#6807, suite de #6799) — LE BOUCHON DOIT SAVOIR LE
   * DIRE. Le correctif de #6799 abonne `socket.ts` à cet évènement ; sans une
   * source capable de l'émettre, aucun gate navigateur ne peut prouver que
   * l'abonnement sert à quelque chose — et un correctif que rien n'exerce est
   * indistinguable d'un correctif absent.
   *
   * La charge suit `ConversationNewEventData` MOT POUR MOT
   * (`packages/shared/types/socketio-events/conversation.ts:67-74`) : le
   * bouchon rejoue « aux MÊMES noms et aux MÊMES formes que la passerelle
   * réelle » (doc-comment de ce module), donc une forme approximative ferait
   * passer un gate que la vraie passerelle ferait tomber.
   *
   * `atMs: 500` — AVANT la chronologie `c-live` (qui démarre à 2 s) : placé
   * après, un témoin devrait attendre 14 s, et placé au milieu il décalerait
   * les comptes des assertions existantes.
   */
  test('la chronologie porte un `conversation:new`, à la forme EXACTE du contrat', () => {
    const entry = LIVE_SCHEDULE.find((e) => e.event === SERVER_EVENTS.CONVERSATION_NEW);

    expect(entry).toBeDefined();
    expect(entry?.kind).toBe('once');

    const payload = entry?.payload as Record<string, unknown>;
    /* Les SIX champs de `ConversationNewEventData`, ni plus ni moins : le
       bouchon rejoue « aux MÊMES formes que la passerelle réelle », donc une
       charge trop riche ferait passer un gate que la vraie passerelle ferait
       tomber — et une charge trop pauvre ferait l'inverse. */
    expect(Object.keys(payload).sort()).toEqual([
      'conversationId',
      'conversationType',
      'createdAt',
      'creatorId',
      'participantIds',
      'title',
    ]);
    expect(typeof payload.conversationId).toBe('string');
    expect(typeof payload.createdAt).toBe('string');
    expect(Array.isArray(payload.participantIds)).toBe(true);
  });

  /**
   * LA CONVERSATION DOIT ÊTRE ABSENTE DU CORPUS — c'est tout le point de
   * #6799 : `patchConversation` ne touche qu'une page portant déjà l'id, donc
   * une conversation déjà présente ne prouverait RIEN (le `message:new`
   * suivant l'aurait patchée de toute façon). Ce témoin garde la prémisse du
   * scénario, que le gate navigateur exercera.
   */
  test('la conversation qui surgit est ABSENTE du corpus de fixtures', () => {
    const entry = LIVE_SCHEDULE.find((e) => e.event === SERVER_EVENTS.CONVERSATION_NEW);
    const id = (entry?.payload as { readonly conversationId: string }).conversationId;

    expect(CONVERSATIONS.some((c) => c.id === id)).toBe(false);
  });

  /**
   * TIRER L'ENTRÉE ENREGISTRE LA SURVENUE (#6807) — la moitié qui manquait.
   * Le corpus sait SERVIR une conversation survenue (#6807, premier lot) et la
   * table sait DIRE qu'elle surgit ; sans ce pont, rien ne relie les deux et le
   * gate navigateur mesurerait une page inchangée.
   *
   * Testé par la LOI, pas par l'horloge : l'entrée est à `atMs: 14000`, et
   * l'attendre coûterait 14 s réelles à chaque exécution de la suite.
   */
  test('tirer l’entrée `conversation:new` enregistre la conversation comme SURVENUE', () => {
    resetSurgedConversationsForTests();
    const entry = LIVE_SCHEDULE.find((e) => e.event === SERVER_EVENTS.CONVERSATION_NEW)!;

    recordSurgedFromEntry(entry);

    const id = (entry.payload as { readonly conversationId: string }).conversationId;
    const surged = conversationsWithSurged().find((c) => c.id === id);
    expect(surged).toBeDefined();
    expect(surged?.type).toBe('direct');
    /* Le LECTEUR doit être participant, sinon la ligne serait servie à
       quelqu'un qui n'appartient pas à la conversation. */
    expect(surged?.participants.some((p) => p.userId === VIEWER_ID)).toBe(true);

    resetSurgedConversationsForTests();
  });

  /** UNE AUTRE entrée n'enregistre RIEN — la loi ne réagit qu'à son évènement. */
  test('tirer une entrée de frappe n’enregistre aucune conversation', () => {
    resetSurgedConversationsForTests();
    const typing = LIVE_SCHEDULE.find((e) => e.event === SERVER_EVENTS.TYPING_START)!;

    recordSurgedFromEntry(typing);

    expect(conversationsWithSurged()).toHaveLength(CONVERSATIONS.length);
    resetSurgedConversationsForTests();
  });

  /**
   * `message:attachment-updated` × 3 (#7017) — LE PIPELINE AUDIO, LU DANS LA
   * DONNÉE. Ce que ce témoin garde n'est pas visible au gate navigateur, qui
   * ne peut que constater l'ABSENCE de transcription : une charge qui
   * désignerait un autre `attachment.id` que celui du corpus serait un NO-OP
   * silencieux (`applyMessageAttachmentUpdated` n'AJOUTE jamais une pièce
   * inconnue), donc indistinguable d'un correctif absent.
   */
  test('la chronologie enrichit LA pièce de `live-3`, en trois temps, aux mêmes id', () => {
    const entries = LIVE_SCHEDULE.filter((e) => e.event === SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED);
    expect(entries).toHaveLength(3);

    for (const entry of entries) {
      const payload = entry.payload as {
        readonly conversationId: string;
        readonly messageId: string;
        readonly attachment: Record<string, unknown>;
      };
      expect(payload.conversationId).toBe(LIVE_CONVERSATION_ID);
      expect(payload.messageId).toBe(LIVE_3_ID);
      expect(payload.attachment.id).toBe(LIVE_3_ATTACHMENT_ID);
      /* La MÊME pièce que le corpus sert : un `fileUrl` divergent ferait
         rejouer la piste originale sous une transcription traduite. */
      expect(payload.attachment.fileUrl).toBe(LIVE_3_AUDIO_URL);
      /* LA FORME MESURÉE DE LA PASSERELLE — ET #7014 A ATTERRI (merge
         `4511c5e780` sur `dev`). Ce témoin affirmait l'INVERSE, et le disait
         comme un relevé : « ni `attachmentSocketSelect` ni
         `ATTACHMENT_PROTECTION_FIELDS` n'existent — #7014 n'a PAS atterri ».
         Les deux existent désormais ; `serializeAttachmentForSocket` RÉPAND
         `attachmentProtectionOf(raw)` en DERNIER, et `emitAttachmentUpdated`
         est nourri par `attachmentSocketSelect`. La charge du canal socket
         porte donc TOUJOURS les canaux de protection — un relevé vrai le
         2026-09-18 et faux le lendemain, exactement le risque que ce cliquet
         existait pour attraper. Il attrape, et on revient ici : c'est le
         mouvement prévu, pas une dérive.

         DÉRIVÉ DE L'INVENTAIRE, jamais des trois noms : un quatrième canal
         rejoint `ATTACHMENT_PROTECTION_FIELDS` (cliquet de compilation de
         #7014), traverse le sérialiseur sans qu'une ligne du gateway ne
         change — et fait rougir ICI tant que la fixture ne le rejoue pas.
         Trois `in` écrits à la main ne l'auraient pas vu passer. */
      for (const champ of ATTACHMENT_PROTECTION_FIELDS) {
        expect(champ in payload.attachment).toBe(true);
      }
      /* ORDINAIRE — `live-3` n'est pas une pièce protégée. Le dire ICI garde
         la prémisse du gate navigateur : si la fixture servait une pièce
         masquée, le widget de transcription ne serait JAMAIS monté et les
         assertions de langue du gate mesureraient une absence. */
      expect(maskedAttachment(payload.attachment)).toBe(false);
    }

    /* CUMULATIVE — le serveur relit la ligne après chaque enrichissement, donc
       l'évènement `fr` porte AUSSI `en` : « clients REPLACE the attachment's
       translation map with what this event carries » (`emitAttachmentUpdated.ts`). */
    const languagesOf = (index: number) =>
      Object.keys((entries[index]?.payload as { readonly attachment: { readonly translations: object } }).attachment.translations).sort();
    expect(languagesOf(0)).toEqual([]);
    expect(languagesOf(1)).toEqual(['en']);
    expect(languagesOf(2)).toEqual(['en', 'fr']);
  });

  /** La pièce du CORPUS part NUE — sans quoi l'état « aucune transcription »
   * n'existerait jamais et le gate mesurerait un texte qui était déjà là. */
  test('`live-3` part SANS transcription ni traduction', () => {
    const attachment = LIVE_MESSAGES.find((m) => m.id === LIVE_3_ID)?.attachments?.[0];
    expect(attachment?.id).toBe(LIVE_3_ATTACHMENT_ID);
    expect(attachment?.transcription).toBeUndefined();
    expect(attachment?.translations).toBeUndefined();
  });
});

/**
 * **UN ACCUSÉ N'EST PAS UNE AUTRE FAÇON D'ENVOYER** (#24774).
 *
 * Depuis #24461, l'appelant livre sa description SDP par
 * `transport.request(call:signal, …)` — un envoi AVEC accusé — là où les
 * candidats ICE partent encore sur un `emit` nu. La passerelle relaie
 * `call:signal` dans les deux cas (`CallEventsHandler`) ; le bouchon, lui,
 * avait deux portes, et celle de l'accusé ne connaissait que les trois
 * événements de CONTRÔLE. L'offre partait dans le vide : le pair ne décrochait
 * plus, et les quatre tranches de gardes navigateur d'appel rougissaient sur
 * « l'appel se connecte au pair ».
 *
 * Le témoin mesure la LIVRAISON, pas le chemin : ce que le client envoie
 * atteint le pair, accusé demandé ou non.
 */
describe('le bouchon livre au pair ce que le client ENVOIE, accusé ou non (#24774)', () => {
  /** `callPeerArmed()` lit `localStorage` ; sans navigateur, le témoin pose les deux globales qu'il exige, et les retire. */
  const armPeer = (): (() => void) => {
    const restorers: Array<() => void> = [];
    const place = (name: string, value: unknown): void => {
      const had = name in globalThis;
      const previous = Reflect.get(globalThis, name);
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
      restorers.push(() => {
        if (had) Object.defineProperty(globalThis, name, { value: previous, configurable: true, writable: true });
        else Reflect.deleteProperty(globalThis, name);
      });
    };
    const stored = new Map<string, string>([[CALL_PEER_FLAG, '1']]);
    place('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
    place('RTCPeerConnection', stubConnection);
    return () => {
      for (const restore of restorers.reverse()) restore();
    };
  };

  /** Une `RTCPeerConnection` de doublure : elle répond une SDP, comme celle du navigateur. */
  function stubConnection(this: Record<string, unknown>) {
    const connection = {
      signalingState: 'stable',
      remoteDescription: null as unknown,
      localDescription: { sdp: 'v=0 answer-du-pair' } as { sdp: string } | null,
      onicecandidate: null,
      onnegotiationneeded: null,
      ondatachannel: null,
      setRemoteDescription: async (description: unknown) => void (connection.remoteDescription = description),
      setLocalDescription: async () => undefined,
      addIceCandidate: async () => undefined,
      getTransceivers: () => [],
      getStats: async () => new Map(),
    };
    return connection;
  }

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 8; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /** `emitWithAck` est optionnel sur le contrat de socket et borne son attente : le témoin passe par la même porte que `deliverDescription`. */
  const ackOf = (client: ReturnType<typeof createFixturesSocketClient>, event: string, payload: unknown): Promise<unknown> => {
    const withAck = client.emitWithAck;
    if (withAck === undefined) throw new Error('le bouchon doit savoir accuser');
    return withAck.call(client, event, payload, 3_000);
  };

  const offerFrom = (callId: string) => ({ callId, signal: { type: 'offer', sdp: 'v=0 offre-appelant', from: VIEWER_ID, to: CALL_PEER_USER_ID, negotiationId: 1 } });

  test('une offre SDP livrée AVEC accusé fait répondre le pair', async () => {
    const restore = armPeer();
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    const signals: unknown[] = [];
    client.on(SERVER_EVENTS.CALL_SIGNAL, (payload) => void signals.push(payload));
    client.connect();

    const ack = await ackOf(client, CLIENT_EVENTS.CALL_INITIATE, { conversationId: 'c-amina' });
    const callId = (ack as { readonly data: { readonly callId: string } }).data.callId;
    await settle();

    /* LA RÉGRESSION : l'offre voyage par `emitWithAck` depuis #24461. */
    await ackOf(client, CLIENT_EVENTS.CALL_SIGNAL, offerFrom(callId));
    await settle();

    const answers = signals.map((payload) => decodeSignal(payload)).filter((decoded) => decoded?.kind === 'description' && decoded.type === 'answer');
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ callId, kind: 'description', type: 'answer', from: CALL_PEER_USER_ID, to: VIEWER_ID });
    client.disconnect();
    restore();
  });

  /** Le chemin NU reste servi : les candidats ICE n'ont pas changé de porte. */
  test('la même offre livrée par un `emit` nu fait répondre le pair', async () => {
    const restore = armPeer();
    const client = createFixturesSocketClient({ base: '', auth: { token: 't', sessionToken: 's' } });
    const signals: unknown[] = [];
    client.on(SERVER_EVENTS.CALL_SIGNAL, (payload) => void signals.push(payload));
    client.connect();

    const ack = await ackOf(client, CLIENT_EVENTS.CALL_INITIATE, { conversationId: 'c-amina' });
    const callId = (ack as { readonly data: { readonly callId: string } }).data.callId;
    await settle();

    client.emit(CLIENT_EVENTS.CALL_SIGNAL, offerFrom(callId));
    await settle();

    expect(signals.map((payload) => decodeSignal(payload)).filter((decoded) => decoded?.kind === 'description' && decoded.type === 'answer')).toHaveLength(1);
    client.disconnect();
    restore();
  });
});
