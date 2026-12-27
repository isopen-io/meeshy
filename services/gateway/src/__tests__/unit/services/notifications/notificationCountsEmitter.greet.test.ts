/**
 * LE COMPTEUR DE LA CLOCHE À LA CONNEXION (#26645).
 *
 * Un client qui s'authentifie reçoit son compteur sans le demander par REST. Il
 * part vers SA socket seulement : ses autres appareils l'ont déjà.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
  notificationLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { COUNTS_WINDOW_MS, NotificationCountsEmitter } from '../../../../services/notifications/notificationCountsEmitter';

const USER = 'aaaaaaaaaaaaaaaaaaaaaaa1';

function harness(count: jest.Mock<any> = jest.fn<any>().mockImplementation(async ({ where }: any) => ('isRead' in where ? 3 : 12))) {
  const roomEmit = jest.fn();
  const to = jest.fn((_room: string) => ({ emit: roomEmit }));
  const emitter = new NotificationCountsEmitter(() => ({ prisma: { notification: { count } } as any, io: { to } as any }));
  return { emitter, count, to, roomEmit, socket: { emit: jest.fn() } };
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('NotificationCountsEmitter.greet', () => {
  it('sert { unread, total } à la socket seule, jamais à la room de la personne', async () => {
    const { emitter, socket, to } = harness();
    await emitter.greet(USER, socket as any);
    expect(socket.emit.mock.calls).toEqual([[SERVER_EVENTS.NOTIFICATION_COUNTS, { unread: 3, total: 12 }]]);
    expect(to).not.toHaveBeenCalled();
  });

  it('une notification arrivée pendant le comptage est recomptée après lui, pour toute la room', async () => {
    const { emitter, socket, to, roomEmit } = harness();
    const greeting = emitter.greet(USER, socket as any);
    await emitter.request(USER);
    await greeting;
    await jest.advanceTimersByTimeAsync(COUNTS_WINDOW_MS);
    expect(socket.emit).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(ROOMS.user(USER));
    expect(roomEmit.mock.calls).toEqual([[SERVER_EVENTS.NOTIFICATION_COUNTS, { unread: 3, total: 12 }]]);
  });

  it('une seconde socket dans la même fenêtre est servie par la room, sans recompter pour chacune', async () => {
    const { emitter, socket, count, roomEmit } = harness();
    await emitter.greet(USER, socket as any);
    await emitter.greet(USER, { emit: jest.fn() } as any);
    await emitter.greet(USER, { emit: jest.fn() } as any);
    await jest.advanceTimersByTimeAsync(COUNTS_WINDOW_MS);
    expect(roomEmit).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(4);
  });

  it('un comptage en panne ne lève pas et n’émet rien : le client relit par REST', async () => {
    const { emitter, socket } = harness(jest.fn<any>().mockRejectedValue(new Error('db down')));
    await expect(emitter.greet(USER, socket as any)).resolves.toBeUndefined();
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
