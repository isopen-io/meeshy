/**
 * L'arrêt efface les clés de la mémoire. Un travail encore en cours à ce
 * moment-là doit être REFUSÉ, ou aboutir sous sa vraie clé — jamais sceller
 * sous une clé effacée, ni enregistrer une clé que plus rien n'ouvrira.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterAll, beforeEach } from '@jest/globals';
import { createDecipheriv } from 'crypto';
import Fastify from 'fastify';
import type { AddressInfo } from 'net';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { EncryptionService, getEncryptionService, shutdownEncryptionService } from '../../../services/EncryptionService';
import { atRestAad, isWipedKey, sealBytes, type AtRestEnvelope } from '../../../services/messaging/serverAtRest';
import { ServerKeyVault } from '../../../services/ServerKeyVault';
import { createShutdownDrain, runTwoPhaseShutdown } from '../../../utils/shutdown-drain';

const CONV = '507f1f77bcf86cd799439011';
const NEW_CONV = '507f1f77bcf86cd799439022';
const savedKey = process.env.ENCRYPTION_MASTER_KEY;

beforeEach(() => { process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 3).toString('base64'); });
afterAll(() => {
  if (savedKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
  else process.env.ENCRYPTION_MASTER_KEY = savedKey;
});

type Row = Record<string, unknown>;
type AtRestSealed = Awaited<ReturnType<EncryptionService['sealAtRest']>>;
type Gate = ReturnType<typeof gate>;

/** Une étape que le témoin retient : `reached` dit qu'on y est, `release` la laisse finir. */
const gate = () => {
  const signals: { reached: () => void; release: () => void } = { reached: () => undefined, release: () => undefined };
  const reached = new Promise<void>((resolve) => { signals.reached = resolve; });
  const released = new Promise<void>((resolve) => { signals.release = resolve; });
  return {
    reached,
    release: () => signals.release(),
    pass: async () => { signals.reached(); await released; },
  };
};

const world = (holds: { readonly claim?: Gate; readonly read?: Gate } = {}, keys = new Map<string, Row>()) => {
  const designations = new Map<string, string>();
  const prisma = {
    conversation: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ serverEncryptionKeyId: designations.get(where.id) ?? null }),
    },
    serverEncryptionKey: {
      create: async ({ data }: { data: Row }) => { keys.set(String(data.id), data); return data; },
      findUnique: async ({ where }: { where: { id: string } }) => {
        await holds.read?.pass();
        return keys.get(where.id) ?? null;
      },
      findMany: async ({ where }: { where: Row }) => [...keys.values()].filter((row) => row.conversationId === where.conversationId),
      update: async ({ where, data }: { where: { id: string }; data: Row }) => {
        keys.set(where.id, { ...keys.get(where.id), ...data });
        return keys.get(where.id);
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Row }) => {
        await holds.claim?.pass();
        keys.set(where.id, { ...keys.get(where.id), ...data });
        return { count: 1 };
      },
    },
  };
  return { keys, designations, prisma: prisma as unknown as PrismaClient };
};

const envelopeOf = (sealed: AtRestSealed): AtRestEnvelope => ({ ciphertext: sealed.ciphertext, ...sealed.metadata });

const opensUnderNullKey = (sealed: AtRestSealed, conversationId: string): boolean => {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.alloc(32), Buffer.from(sealed.metadata.iv, 'base64'));
  decipher.setAAD(atRestAad(conversationId));
  decipher.setAuthTag(Buffer.from(sealed.metadata.authTag, 'base64'));
  decipher.update(Buffer.from(sealed.ciphertext, 'base64'));
  try { decipher.final(); return true; } catch { return false; }
};

describe('un coffre effacé', () => {
  it('refuse de sceller, et n’enregistre aucune clé neuve', async () => {
    const { keys, prisma } = world();
    const service = new EncryptionService(prisma);
    await service.sealAtRest({ plaintext: 'avant', conversationId: CONV });
    expect(keys.size).toBe(1);

    await service.shutdown();

    await expect(service.sealAtRest({ plaintext: 'après', conversationId: NEW_CONV })).rejects.toMatchObject({ code: 'SERVER_AT_REST_UNAVAILABLE' });
    await expect(service.getOrCreateConversationKey(NEW_CONV)).rejects.toMatchObject({ code: 'SERVER_AT_REST_UNAVAILABLE' });
    expect(keys.size).toBe(1);
  });

  it('dit « indisponible », et non « illisible », d’une clé dont la lecture était en cours', async () => {
    const read = gate();
    const { keys, prisma } = world({ read });
    const keyId = await new EncryptionService(prisma).getOrCreateConversationKey(CONV);
    expect(keys.has(keyId)).toBe(true);
    const vault = new ServerKeyVault(prisma);

    const loading = vault.loadKey(keyId);
    await read.reached;
    vault.clearAllKeys();
    read.release();

    await expect(loading).resolves.toEqual({ status: 'unavailable' });
  });
});

describe('une clé effacée pendant qu’un appelant la tient', () => {
  /** Une clé d'avant le rattachement : son premier usage attend la base APRÈS avoir reçu la clé. */
  const holdingAnOwnerlessKey = async () => {
    const before = world();
    const writer = new EncryptionService(before.prisma);
    const keyId = await writer.getOrCreateConversationKey();
    before.designations.set(CONV, keyId);
    const sealed = await writer.sealAtRest({ plaintext: 'un secret', conversationId: CONV, preferredKeyId: keyId });
    const claim = gate();
    const w = world({ claim }, new Map([[keyId, { ...before.keys.get(keyId), conversationId: null }]]));
    w.designations.set(CONV, keyId);
    return { service: new EncryptionService(w.prisma), claim, keyId, sealed };
  };

  it('ne scelle aucun message', async () => {
    const { service, claim, keyId } = await holdingAnOwnerlessKey();

    const sealing = service.sealAtRest({ plaintext: 'un secret', conversationId: CONV, preferredKeyId: keyId })
      .then((sealed) => ({ readableByAnyone: opensUnderNullKey(sealed, CONV) }), (error: unknown) => error);
    await claim.reached;
    await service.shutdown();
    claim.release();

    expect(await sealing).toMatchObject({ code: 'SERVER_AT_REST_UNAVAILABLE' });
  });

  it('ne fait pas passer un message intact pour un message altéré', async () => {
    const { service, claim, sealed } = await holdingAnOwnerlessKey();

    const opening = service.openAtRest(envelopeOf(sealed), CONV).catch((error: unknown) => error);
    await claim.reached;
    await service.shutdown();
    claim.release();

    expect(await opening).toMatchObject({ reason: 'master-key-unavailable' });
  });

  it('une clé effacée se reconnaît, une vraie clé jamais', () => {
    expect(isWipedKey(Buffer.alloc(32))).toBe(true);
    expect(isWipedKey(Buffer.concat([Buffer.alloc(31), Buffer.from([1])]))).toBe(false);
    expect(() => sealBytes({ key: Buffer.alloc(32), iv: Buffer.alloc(12, 1), plaintext: Buffer.from('x') })).toThrow();
  });
});

describe('l’arrêt de la passerelle', () => {
  it('laisse la requête en cours sceller sous sa vraie clé, puis efface les clés', async () => {
    const { prisma } = world();
    const service = await getEncryptionService(prisma);
    const inFlight = gate();
    const server = Fastify();
    server.post('/messages', async (_request, reply) => {
      reply.header('connection', 'close');
      await inFlight.pass();
      return service.sealAtRest({ plaintext: 'envoyé pendant l’arrêt', conversationId: CONV });
    });
    await server.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.server.address() as AddressInfo;

    const response = fetch(`http://127.0.0.1:${port}/messages`, { method: 'POST' });
    await inFlight.reached;
    const stopping = runTwoPhaseShutdown({
      drain: createShutdownDrain(),
      drainMs: 0,
      sleep: async () => undefined,
      close: async () => { await server.close(); },
      wipeKeys: shutdownEncryptionService,
    });
    await new Promise((resolve) => setImmediate(resolve));
    inFlight.release();

    const answered = await response;
    expect(answered.status).toBe(200);
    const sealed = (await answered.json()) as AtRestSealed;
    await stopping;
    await expect(new EncryptionService(prisma).openAtRest(envelopeOf(sealed), CONV)).resolves.toBe('envoyé pendant l’arrêt');
    await expect(service.sealAtRest({ plaintext: 'trop tard', conversationId: CONV })).rejects.toMatchObject({ code: 'SERVER_AT_REST_UNAVAILABLE' });
  });
});
