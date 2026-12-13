/**
 * #23598 — le registre de frappe d'une socket : ce qu'il écrit, et ce qu'il
 * fait d'un sac qu'il n'a pas écrit.
 *
 * Ce second point est l'essentiel de cette suite. Un sac venu d'un AUTRE nœud a
 * traversé `JSON.stringify` puis `JSON.parse` : sa forme n'est garantie par
 * aucun type, et rien n'empêche un lot futur d'y écrire autre chose sous la même
 * clé. **Une lecture qui lèverait sur une forme inattendue ferait tomber le
 * verdict entier de la rétraction** — `typingPeerDevices` ne lève pas, donc le
 * `catch` serait quelque part en amont, et le symptôme une frappe qui
 * s'évanouit sans cause.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';

import {
  anotherDeviceIsTyping,
  noteTypingCleared,
  noteTypingIn,
  noteTypingStopped,
  readTypingConversations,
  SOCKET_TYPING,
  typingPeerDevices,
  type TypingDeviceIO,
  type TypingPeerDevices,
} from '../typingDeviceRegistry';

const CONV_A = '507f1f77bcf86cd799439011';
const CONV_B = '507f1f77bcf86cd799439022';
const ALICE = '507f1f77bcf86cd799439012';

const socketWithBag = (bag: unknown) => ({ id: 'socket-1', data: bag });

describe('#23598 — le registre de frappe d’une socket', () => {
  it('écrit, retire et vide, en gardant la clé ABSENTE quand plus rien ne frappe', () => {
    const socket = { id: 'socket-1', data: undefined as unknown };

    noteTypingIn(socket, CONV_A);
    noteTypingIn(socket, CONV_B);
    expect(readTypingConversations(socket)).toEqual([CONV_A, CONV_B]);

    noteTypingStopped(socket, CONV_A);
    expect(readTypingConversations(socket)).toEqual([CONV_B]);

    noteTypingStopped(socket, CONV_B);
    // La clé est RETIRÉE, pas laissée à `[]` : le sac entier voyage à chaque
    // `fetchSockets` de la grappe, et une clé vide est de l'octet payé par
    // toutes les sockets qui ne frappent pas — c'est-à-dire presque toutes.
    expect((socket.data as Record<string, unknown>)[SOCKET_TYPING]).toBeUndefined();
    expect(readTypingConversations(socket)).toEqual([]);
  });

  it('est idempotent dans les deux sens', () => {
    const socket = { id: 'socket-1', data: undefined as unknown };
    noteTypingIn(socket, CONV_A);
    noteTypingIn(socket, CONV_A);
    expect(readTypingConversations(socket)).toEqual([CONV_A]);
    noteTypingStopped(socket, CONV_B);
    expect(readTypingConversations(socket)).toEqual([CONV_A]);
    noteTypingCleared(socket);
    noteTypingCleared(socket);
    expect(readTypingConversations(socket)).toEqual([]);
  });

  it('ne piétine pas les autres clés du sac', () => {
    // Le sac est PARTAGÉ : il porte déjà l'identifiant de session
    // (`SOCKET_SESSION_ID`), la joignabilité, `appForeground`. Un registre qui
    // réécrirait `socket.data` au lieu de le compléter révoquerait des sessions.
    const socket = { id: 'socket-1', data: { meeshySessionId: 'session-7' } as unknown };
    noteTypingIn(socket, CONV_A);
    noteTypingCleared(socket);
    expect((socket.data as Record<string, unknown>).meeshySessionId).toBe('session-7');
  });

  describe('un sac que ce module n’a pas écrit', () => {
    // Chaque forme ici est atteignable : les trois premières par un lot futur
    // qui écrirait sous la même clé, la quatrième par le transport lui-même —
    // un `Set` arrive `{}` de l'autre nœud, mesuré sur un Redis réel dans
    // `StatusHandler.crossNodeTypingData-23598.test.ts`.
    it.each([
      ['absent', undefined],
      ['sans la clé', {}],
      ['une chaîne', { [SOCKET_TYPING]: CONV_A }],
      ['un objet (un `Set` sérialisé)', { [SOCKET_TYPING]: {} }],
      ['un nombre', { [SOCKET_TYPING]: 3 }],
      ['nul', { [SOCKET_TYPING]: null }],
    ])('se lit VIDE quand il est %s, sans lever', (_nom, bag) => {
      expect(readTypingConversations(socketWithBag(bag))).toEqual([]);
    });

    it('garde les entrées lisibles d’un tableau MIXTE, et jette le reste', () => {
      // Pas de fail-closed ici : la question est « qui frappe ? », et une
      // entrée illisible ne nomme personne. Jeter le tableau entier à cause
      // d'une entrée abîmée rétracterait la pastille des appareils que les
      // autres entrées nomment correctement.
      const bag = { [SOCKET_TYPING]: [CONV_A, null, 42, '', { id: CONV_B }, CONV_B] };
      expect(readTypingConversations(socketWithBag(bag))).toEqual([CONV_A, CONV_B]);
    });

    it('se lit VIDE sur une socket sans `data` du tout', () => {
      expect(readTypingConversations(undefined)).toEqual([]);
      expect(readTypingConversations({ id: 'socket-1' } as never)).toEqual([]);
    });
  });

  describe('la lecture de grappe', () => {
    const ioRendant = (sockets: readonly { id: string; data: unknown }[]): TypingDeviceIO =>
      ({ in: () => ({ fetchSockets: async () => sockets as never }) });

    it('réunit les conversations de TOUS les autres appareils', async () => {
      const verdict = await typingPeerDevices({
        io: ioRendant([
          { id: 'moi', data: { [SOCKET_TYPING]: ['a-ignorer'] } },
          { id: 'pair-1', data: { [SOCKET_TYPING]: [CONV_A] } },
          { id: 'pair-2', data: { [SOCKET_TYPING]: [CONV_A, CONV_B] } },
        ]),
        personalRoomKey: ALICE,
        exceptSocketId: 'moi',
        onError: (error) => { throw error; },
      });

      expect(verdict.kind).toBe('read');
      if (verdict.kind !== 'read') return;
      expect([...verdict.conversationIds].sort()).toEqual([CONV_A, CONV_B].sort());
    });

    it('rend `unproven` sur une lecture qui TOMBE, et nomme l’erreur à l’appelant', async () => {
      const vues: unknown[] = [];
      const boum = new Error('fetchSockets a tombé');
      const verdict = await typingPeerDevices({
        io: { in: () => ({ fetchSockets: () => Promise.reject(boum) }) },
        personalRoomKey: ALICE,
        exceptSocketId: 'moi',
        onError: (error) => vues.push(error),
      });

      // `'unproven'` et non `read` avec un ensemble vide : « aucun autre
      // appareil ne frappe » est une AFFIRMATION, et une lecture tombée n'en
      // produit aucune.
      expect(verdict).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
      // Sans `onError`, l'objet d'erreur disparaît du dépôt et il ne reste
      // qu'une rétraction sans cause — en astreinte, c'est cette ligne qui
      // distingue « Redis est tombé » de « la pastille a clignoté ».
      expect(vues).toEqual([boum]);
    });

    it('rend `unproven` sur une lecture qui PEND, et le dit à l’échéance', async () => {
      // Le troisième état d'une promesse, et le seul qu'aucun `catch` ne nomme :
      // `fetchSockets()` attend un `PUBSUB NUMSUB` que la file hors-ligne
      // d'ioredis garde indéfiniment (`maxRetriesPerRequest: null`). Sans
      // échéance, la garde ne s'arme JAMAIS pendant une coupure.
      let echeances = 0;
      const verdict = await typingPeerDevices({
        // Volontairement SANS `reject` : la course l'abandonne, et une promesse
        // abandonnée qui rejetterait plus tard terminerait le process (Node 22).
        io: { in: () => ({ fetchSockets: () => new Promise<never>(() => { /* pend */ }) }) },
        personalRoomKey: ALICE,
        exceptSocketId: 'moi',
        onError: (error) => { throw error; },
        deadlineMs: 20,
        onDeadline: () => { echeances += 1; },
      });

      expect(verdict).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
      expect(echeances).toBe(1);
    });

    it('partage UNE lecture entre les conversations d’un même départ', async () => {
      // La raison d'être du cache : une socket qui frappait dans N conversations
      // ne paie pas N allers-retours. Sans lui, poser la garde sur le chemin de
      // déconnexion en aurait fait le plus cher du module.
      let lectures = 0;
      const peerCache = new Map<string, Promise<TypingPeerDevices>>();
      const io: TypingDeviceIO = {
        in: () => ({ fetchSockets: async () => { lectures += 1; return [] as never; } }),
      };
      const commun = { io, personalRoomKey: ALICE, exceptSocketId: 'moi', localSocketIds: undefined,
        localIsTyping: () => false, peerCache, onError: (e: unknown) => { throw e; } };

      await anotherDeviceIsTyping({ ...commun, conversationId: CONV_A });
      await anotherDeviceIsTyping({ ...commun, conversationId: CONV_B });

      expect(lectures).toBe(1);
    });

    it('ne partage PAS sa lecture entre deux sockets exclues différentes', async () => {
      // Une lecture rend un ensemble dont `exceptSocketId` a DÉJÀ retiré une
      // socket : partagée entre deux socles, elle servirait à chacun
      // l'exclusion de l'autre. Ici `pair-1` frappe dans CONV_A et `pair-2`
      // dans CONV_B — sous une clé de cache qui ne porterait que la room, la
      // seconde question recevrait la réponse de la première, donc `false` là
      // où la grappe dit `true`.
      const peerCache = new Map<string, Promise<TypingPeerDevices>>();
      const io: TypingDeviceIO = {
        in: () => ({ fetchSockets: async () => ([
          { id: 'pair-1', data: { [SOCKET_TYPING]: [CONV_A] } },
          { id: 'pair-2', data: { [SOCKET_TYPING]: [CONV_B] } },
        ]) as never }),
      };
      const commun = { io, personalRoomKey: ALICE, localSocketIds: undefined,
        localIsTyping: () => false, peerCache, onError: (e: unknown) => { throw e; } };

      // Vue depuis `pair-1` : il ne se voit pas, donc seul CONV_B est occupé.
      expect(await anotherDeviceIsTyping({ ...commun, exceptSocketId: 'pair-1', conversationId: CONV_A })).toBe(false);
      expect(await anotherDeviceIsTyping({ ...commun, exceptSocketId: 'pair-1', conversationId: CONV_B })).toBe(true);
      // Vue depuis `pair-2`, la symétrique — et c'est elle qui tombe si la clé
      // du cache ignore la socket exclue.
      expect(await anotherDeviceIsTyping({ ...commun, exceptSocketId: 'pair-2', conversationId: CONV_A })).toBe(true);
      expect(await anotherDeviceIsTyping({ ...commun, exceptSocketId: 'pair-2', conversationId: CONV_B })).toBe(false);
    });

    it('interroge la room PERSONNELLE du frappeur, et elle seule', async () => {
      // La room de la CONVERSATION serait le mauvais ensemble : dans le salon
      // global, l'appartenance EST la population. La question porte sur les
      // appareils d'UN compte, donc sur sa room personnelle.
      const roomsLues: string[] = [];
      await typingPeerDevices({
        io: { in: (room: string) => { roomsLues.push(room); return { fetchSockets: async () => [] }; } },
        personalRoomKey: ALICE,
        exceptSocketId: 'moi',
        onError: (error) => { throw error; },
      });
      expect(roomsLues).toEqual([`user:${ALICE}`]);
    });
  });
});
