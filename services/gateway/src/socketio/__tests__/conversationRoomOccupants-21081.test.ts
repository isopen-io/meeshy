/**
 * #21081 — les occupants d'une room de conversation, lus sur la GRAPPE.
 *
 * Cette suite garde l'unité ; `StatusHandler.crossNodeTypingAudience-21081`
 * prouve la propriété de bout en bout contre un vrai Redis à deux instances,
 * et `StatusHandler.circleTyping` garde son effet sur la loi des cercles.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { conversationRoomOccupantKeys, type ConversationRoomIO } from '../conversationRoomOccupants';

const CONV = '507f1f77bcf86cd799439011';

const socketIn = (id: string, rooms: readonly string[]) => ({ id, rooms: new Set([id, ...rooms]) });

const ioWith = (sockets: readonly { id: string; rooms: Set<string> }[]): ConversationRoomIO =>
  ({ in: () => ({ fetchSockets: async () => sockets }) });

const noop = () => { /* le témoin lit le VERDICT, pas le journal */ };

describe('#21081 — conversationRoomOccupantKeys', () => {
  it('lit la clé personnelle de chaque occupant, DÉDOUBLONNÉE sur les appareils', async () => {
    // Deux sockets du même compte (multi-appareil) ⇒ UNE clé. La loi juge des
    // PERSONNES, pas des connexions.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([
        socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('sock-a2', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('sock-b', [ROOMS.user('bob'), ROOMS.feed('bob'), ROOMS.conversation(CONV)]),
      ]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });

    expect(occupants).toEqual({ kind: 'keys', keys: ['alice', 'bob'] });
  });

  it('interroge la room de la CONVERSATION, et pas une autre', async () => {
    // L'adresse est la seule chose que cette unité choisit ; s'en remettre à
    // l'appelant la ferait réécrire à chaque site.
    const inSpy = jest.fn<any>().mockReturnValue({ fetchSockets: async () => [] });
    await conversationRoomOccupantKeys({
      io: { in: inSpy } as any,
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(inSpy).toHaveBeenCalledWith(ROOMS.conversation(CONV));
  });

  it('une room VIDE est une AFFIRMATION, pas une panne', async () => {
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([]), conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'keys', keys: [] });
  });

  it('une lecture qui TOMBE ne dit RIEN — elle ne dit pas « la room est vide »', async () => {
    // Le discriminant du lot : `[]` servait les deux phrases, et la seconde
    // compose une liste de REFUS vide.
    const boom = new Error('adapter request timed out');
    const onError = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: async () => { throw boom; } }) },
      conversationId: CONV,
      onError,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('une lecture qui ne SETTLE JAMAIS rend « unproven » — le troisième état d’une promesse', async () => {
    // Constat C1 de l'audit adversarial : avec `maxRetriesPerRequest: null`,
    // `fetchSockets()` ne rejette PAS quand Redis est indisponible — elle
    // PEND. Le `try/catch` ne la voit donc pas, et sans échéance le verdict
    // fail-closed ne s'arme jamais : la frappe reste en vol, et le `finally`
    // de `handleSocketDisconnecting` ne tourne pas.
    const onDeadline = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) },
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
      deadlineMs: 20,
      onDeadline,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(onDeadline).toHaveBeenCalledTimes(1);
  });

  it('distingue l’échéance du REJET — deux pannes, deux causes', async () => {
    // Un journal qui les confond envoie chercher la mauvaise panne : un rejet
    // nomme Redis dans sa pile, une échéance ne nomme rien du tout.
    const timeout = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: () => new Promise(() => { /* pend */ }) }) },
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop, deadlineMs: 20,
    });
    const rejected = await conversationRoomOccupantKeys({
      io: { in: () => ({ fetchSockets: async () => { throw new Error('boom'); } }) },
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop, deadlineMs: 20,
    });
    expect(timeout).toEqual({ kind: 'unproven', cause: 'fetch-timeout' });
    expect(rejected).toEqual({ kind: 'unproven', cause: 'fetch-failed' });
  });

  it('une lecture RAPIDE n’attend pas l’échéance', async () => {
    // Le contrôle : sans lui, « l'échéance tire » serait aussi vrai d'un code
    // qui ne lit jamais rien.
    const onDeadline = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV, onError: noop, onSocketWithoutPersonalRoom: noop,
      deadlineMs: 5_000, onDeadline,
    });
    expect(occupants).toEqual({ kind: 'keys', keys: ['alice'] });
    expect(onDeadline).not.toHaveBeenCalled();
  });

  it('une socket SANS room personnelle rend « unproven » : elle est innommable pour une exclusion', async () => {
    // La RÉCIPROQUE de l'invariant d'`admitPersonalRooms` (#20817), qui refuse
    // une telle socket à l'admission. Si elle existe quand même, aucune
    // `except` ne peut l'atteindre : conclure « personne n'est refusé » lui
    // servirait la charge que la loi lui refuse peut-être.
    const onSocketWithoutPersonalRoom = jest.fn();
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([
        socketIn('sock-a', [ROOMS.user('alice'), ROOMS.conversation(CONV)]),
        socketIn('orphan', [ROOMS.conversation(CONV)]),
      ]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
    expect(onSocketWithoutPersonalRoom).toHaveBeenCalledWith('orphan');
  });

  it('DEUX rooms personnelles sur une socket rendent « unproven » plutôt qu’un choix silencieux', async () => {
    // Impossible aujourd'hui (`admitSocketIdentity`, #20826), donc ce témoin
    // garde une CONSÉQUENCE, pas un bug : le jour où un lot rend deux
    // identités possibles sur une socket, il tombe ici au lieu de laisser
    // l'ordre d'itération d'un `Set` choisir l'identité sur laquelle
    // l'exclusion se compose.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-two', [ROOMS.user('alice'), ROOMS.user('bob'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
  });

  it('ne prend pas une room de FIL pour une room personnelle', async () => {
    // `ROOMS.feed(clé)` et `ROOMS.user(clé)` portent la MÊME clé et ne valent
    // pas la même chose : seule la seconde décide des exclusions (#20817).
    // Une socket qui n'aurait que la room de fil est donc innommable.
    const occupants = await conversationRoomOccupantKeys({
      io: ioWith([socketIn('sock-f', [ROOMS.feed('alice'), ROOMS.conversation(CONV)])]),
      conversationId: CONV,
      onError: noop,
      onSocketWithoutPersonalRoom: noop,
    });
    expect(occupants).toEqual({ kind: 'unproven', cause: 'socket-without-personal-room' });
  });
});
