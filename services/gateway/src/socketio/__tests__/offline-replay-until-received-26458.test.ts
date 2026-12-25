/**
 * La file hors ligne n'est oubliée qu'une fois l'appareil servi (#26458).
 *
 * `drain` retire les entrées d'un coup. Émises vers une socket coupée, elles
 * étaient perdues : ni accusé, ni retour en file. Ces témoins passent par le
 * vrai manager et la vraie file ; seule la socket est un double, dont on tue la
 * connexion au moment voulu.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// Les doubles `jest.mock` doivent être enregistrés AVANT l'import du manager.
import { getIoState } from './helpers/message-new-parity-mocks';

import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { RedisDeliveryQueue } from '../../services/RedisDeliveryQueue';
import type { CacheStore } from '../../services/CacheStore';
import { makePrisma, makeTranslationService } from './helpers/message-new-parity-fixtures';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const READER = 'reader';
const CONV = 'c0c0c0c0c0c0c0c0c0c0c0c0';
const FIRST = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const SECOND = 'aaaaaaaaaaaaaaaaaaaaaaa2';

type Listener = (...args: unknown[]) => void;

/** Des écouteurs qu'on déclenche soi-même, et dont le retrait se constate. */
const listeners = () => {
  const byEvent = new Map<string, Set<Listener>>();
  return {
    on: jest.fn((event: string, listener: Listener) => {
      byEvent.set(event, new Set([...(byEvent.get(event) ?? []), listener]));
    }),
    off: jest.fn((event: string, listener: Listener) => {
      byEvent.get(event)?.delete(listener);
    }),
    fire: (event: string, ...args: unknown[]) => [...(byEvent.get(event) ?? [])].forEach((listener) => listener(...args)),
    count: () => [...byEvent.values()].reduce((total, set) => total + set.size, 0),
  };
};

const phone = (id = 'socket-1', protocol = 4) => {
  const wire = listeners();
  const events = listeners();
  const socket = {
    id,
    connected: true,
    emit: jest.fn(),
    on: events.on,
    off: events.off,
    conn: { protocol, on: wire.on, off: wire.off, sendPacket: jest.fn() },
  };
  return {
    socket,
    answers: (times = 1) => Array.from({ length: times }).forEach(() => wire.fire('packet', { type: 'pong' })),
    dies: () => {
      socket.connected = false;
      events.fire('disconnect', 'transport close');
    },
    pings: () => socket.conn.sendPacket.mock.calls.length,
    listening: () => wire.count() + events.count(),
  };
};

/** Laisse tourner les lectures en attente (aucune n'attend une minuterie). */
const settle = async () => {
  for (let turn = 0; turn < 60; turn++) await Promise.resolve();
};

describe('rejeu hors ligne — la file attend que l\'appareil ait reçu', () => {
  let manager: any;
  let prisma: any;
  let queue: RedisDeliveryQueue;
  let receipts: any;
  let ioState: ReturnType<typeof getIoState>;

  const received = () => (ioState.toEmit.mock.calls as any[])
    .filter(([event]) => event === SERVER_EVENTS.MESSAGE_NEW)
    .map(([, payload]) => payload.id);

  const enqueue = (messageId: string, at = Date.now()) => queue.enqueue(READER, {
    messageId, conversationId: CONV, payload: { id: messageId, content: 'bonjour' }, enqueuedAt: new Date(at).toISOString(),
  } as any);

  const connect = async (device: ReturnType<typeof phone>) => {
    void manager._emitPresenceSnapshot(device.socket, READER, false).catch(() => undefined);
    await settle();
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    ioState = getIoState();
    ioState.to.mockClear();
    ioState.toEmit.mockReset();
    prisma = makePrisma();
    prisma.participant.findMany = jest.fn(async (args: any) =>
      args?.select?.bannedAt ? [{ conversationId: CONV, bannedAt: null }] : []);
    prisma.message.findMany = jest.fn(async (args: any) =>
      ((args?.where?.id?.in ?? []) as string[]).map((id) => ({ id, deletedAt: null, expiresAt: null, createdAt: new Date() })));
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
    queue = new RedisDeliveryQueue({ getNativeClient: () => null } as unknown as CacheStore);
    manager.setDeliveryQueue(queue);
    receipts = jest.spyOn(manager, '_emitDeliveryForDrainedMessages').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('l\'instantané de présence ne retient ni la file, ni les compteurs', async () => {
    jest.spyOn(manager, '_presenceViewer').mockReturnValue(new Promise(() => undefined) as never);
    const unread = jest.spyOn(manager, '_emitUnreadCountsSnapshot').mockResolvedValue(undefined as never);
    await enqueue(FIRST);

    await connect(phone());

    expect(received()).toEqual([FIRST]);
    expect(unread).toHaveBeenCalledTimes(1);
  });

  it('une socket déjà fermée ne vide pas la file', async () => {
    const device = phone();
    device.dies();
    await enqueue(FIRST);

    await connect(device);

    expect(received()).toEqual([]);
    expect(await queue.size(READER)).toBe(1);
  });

  it('coupée avant d\'avoir répondu, la socket rend tout, et la suivante le reçoit dans l\'ordre', async () => {
    const lost = phone('socket-1');
    await enqueue(FIRST, Date.now() - 2_000);
    await enqueue(SECOND, Date.now() - 1_000);

    await connect(lost);
    lost.dies();
    await settle();

    expect(await queue.size(READER)).toBe(2);
    expect(receipts).not.toHaveBeenCalled();

    ioState.toEmit.mockClear();
    await connect(phone('socket-2'));

    expect(received()).toEqual([FIRST, SECOND]);
  });

  it('un seul « pong » peut répondre à un « ping » parti avant : il ne prouve rien', async () => {
    const device = phone();
    await enqueue(FIRST);

    await connect(device);
    device.answers(1);
    device.dies();
    await settle();

    expect(await queue.size(READER)).toBe(1);
  });

  it('reçue, la file est oubliée, l\'expéditeur est prévenu, et rien ne repart à la connexion suivante', async () => {
    const device = phone();
    await enqueue(FIRST);

    await connect(device);
    expect(device.pings()).toBe(1);
    expect(receipts).not.toHaveBeenCalled();
    device.answers(2);
    await settle();

    expect(receipts).toHaveBeenCalledTimes(1);
    expect(device.listening()).toBe(0);
    device.dies();
    await settle();
    expect(await queue.size(READER)).toBe(0);

    await connect(phone('socket-2'));
    expect(received()).toEqual([FIRST]);
  });

  it('fermée pendant les lectures d\'autorisation, la socket ne reçoit rien et la file revient', async () => {
    const device = phone();
    await enqueue(FIRST);
    prisma.participant.findMany = jest.fn(async (args: any) => {
      if (!args?.select?.bannedAt) return [];
      device.dies();
      return [{ conversationId: CONV, bannedAt: null }];
    });

    await connect(device);

    expect(received()).toEqual([]);
    expect(await queue.size(READER)).toBe(1);
  });

  it('deux connexions simultanées du même compte ne rejouent la file qu\'une fois', async () => {
    const [messages, feed] = [phone('socket-1'), phone('socket-2')];
    await enqueue(FIRST);

    await Promise.all([connect(messages), connect(feed)]);
    messages.answers(2);
    await settle();

    expect(received()).toEqual([FIRST]);
    expect(await queue.size(READER)).toBe(0);
  });

  it('une socket muette ne retient pas la file : la connexion suivante la reprend après 3 s', async () => {
    jest.useFakeTimers();
    const mute = phone('socket-1');
    await enqueue(FIRST);
    await connect(mute);

    await connect(phone('socket-2'));
    expect(received()).toEqual([FIRST]);

    await jest.advanceTimersByTimeAsync(3_000);
    await settle();
    expect(received()).toEqual([FIRST, FIRST]);

    mute.dies();
    await settle();
    expect(await queue.size(READER)).toBe(0);
  });

  /**
   * L'app iOS ouvre DEUX sockets, et celle du fil social n'écoute pas les
   * messages. Admise la première, elle reçoit la file et en prouve la réception.
   */
  describe('la seconde socket du même appareil', () => {
    const toldToReread = (device: ReturnType<typeof phone>) => (device.socket.emit.mock.calls as any[])
      .filter(([event]) => event === SERVER_EVENTS.PENDING_MESSAGES_DELIVERED)
      .map(([, payload]) => payload);
    const REREAD = { count: 0, conversationIds: [CONV] };

    it('admise après la livraison, elle apprend quels fils relire, sans recevoir la file une seconde fois', async () => {
      const [feed, messages] = [phone('socket-1'), phone('socket-2')];
      await enqueue(FIRST);
      await connect(feed);
      feed.answers(2);
      await settle();

      await connect(messages);

      expect(toldToReread(messages)).toEqual([REREAD]);
      expect(toldToReread(feed)).toEqual([]);
      expect(received()).toEqual([FIRST]);
    });

    it('admise entre l\'émission et la preuve, elle l\'apprend une fois la preuve arrivée', async () => {
      const [feed, messages] = [phone('socket-1'), phone('socket-2')];
      await enqueue(FIRST);
      await connect(feed);
      await connect(messages);
      expect(toldToReread(messages)).toEqual([]);

      feed.answers(2);
      await settle();

      expect(toldToReread(messages)).toEqual([REREAD]);
      expect(received()).toEqual([FIRST]);
    });

    it('déjà dans le salon au moment de l\'émission, elle a tout reçu : rien à relire', async () => {
      const [feed, messages] = [phone('socket-1'), phone('socket-2')];
      await enqueue(FIRST);

      await Promise.all([connect(feed), connect(messages)]);
      feed.answers(2);
      await settle();

      expect(toldToReread(messages)).toEqual([]);
    });

    it.each([
      ['la file était vide', async () => undefined, 0],
      ['la livraison date de plus de 30 s', () => enqueue(FIRST), 30_001],
    ])('%s : la connexion ne coûte aucune relecture', async (_cas, fill, elapsed) => {
      jest.useFakeTimers();
      const [feed, messages] = [phone('socket-1'), phone('socket-2')];
      await fill();
      await connect(feed);
      feed.answers(2);
      await settle();
      jest.advanceTimersByTime(elapsed);

      await connect(messages);

      expect(toldToReread(messages)).toEqual([]);
    });
  });

  it('un message détruit pendant le vol ne revient pas en file', async () => {
    const device = phone();
    await enqueue(FIRST);
    await enqueue(SECOND);
    await connect(device);

    await queue.purgeMessage(FIRST);
    device.dies();
    await settle();

    expect((await queue.drain(READER)).map((entry) => entry.messageId)).toEqual([SECOND]);
  });

  it('un client de l\'ancien protocole, où c\'est lui qui pingue, est servi comme avant', async () => {
    const device = phone('socket-1', 3);
    await enqueue(FIRST);

    await connect(device);

    expect(received()).toEqual([FIRST]);
    expect(device.pings()).toBe(0);
    expect(receipts).toHaveBeenCalledTimes(1);
    expect(await queue.size(READER)).toBe(0);
  });
});
