/**
 * @jest-environment node
 *
 * Tous les processeurs de message de la passerelle scellent avec UN coffre.
 *
 * L'envoi par REST et l'envoi par socket ont chacun leur processeur. Un coffre
 * par processeur, c'était un verrou de création par processeur — deux clés pour
 * une conversation —, et des clés en clair que ni la purge périodique ni l'arrêt
 * n'atteignaient. Le VRAI coffre et le VRAI service tournent ici.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MessageProcessor } from '../../../../services/messaging/MessageProcessor';
import { ServerKeyVault } from '../../../../services/ServerKeyVault';
import { shutdownEncryptionService } from '../../../../services/EncryptionService';

const CONVERSATION_ID = '507f1f77bcf86cd799439011';
const savedKey = process.env.ENCRYPTION_MASTER_KEY;

type StoredKey = { readonly id: string; readonly conversationId: string | null };

const slowly = <T>(value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), 2));

function sealedConversation() {
  const keys: StoredKey[] = [];
  const prisma = {
    conversation: {
      findUnique: () => slowly({ encryptionMode: 'server', encryptionEnabledAt: new Date(), serverEncryptionKeyId: null }),
      updateMany: () => slowly({ count: 0 }),
    },
    serverEncryptionKey: {
      findMany: () => slowly([...keys]),
      findUnique: ({ where }: { where: { id: string } }) => slowly(keys.find(({ id }) => id === where.id) ?? null),
      create: async ({ data }: { data: StoredKey }) => { keys.push(data); return slowly(data); },
      update: () => slowly({}),
    },
  } as unknown as PrismaClient;
  return { prisma, keys };
}

const seals = (processor: MessageProcessor, content: string) => processor.getEncryptionContext(CONVERSATION_ID, content);

/** Les octets de clé que ce processus tient, relevés à l'entrée du cache. */
function heldKeys() {
  const prototype = ServerKeyVault.prototype as unknown as { cacheKey(keyId: string, key: Buffer, owner: string | null): void };
  const cacheKey = prototype.cacheKey;
  const held: Buffer[] = [];
  prototype.cacheKey = function spied(this: unknown, keyId, key, owner) {
    held.push(key);
    cacheKey.call(this, keyId, key, owner);
  };
  return { held, restore: () => { prototype.cacheKey = cacheKey; } };
}

beforeAll(() => { process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64'); });
afterEach(() => shutdownEncryptionService());
afterAll(() => {
  if (savedKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
  else process.env.ENCRYPTION_MASTER_KEY = savedKey;
});

describe('le coffre des messages scellés', () => {
  it('ne crée qu’une clé quand les deux premiers messages partent ensemble, par deux processeurs', async () => {
    const { prisma, keys } = sealedConversation();

    const sealed = await Promise.all([
      seals(new MessageProcessor(prisma), 'par REST'),
      seals(new MessageProcessor(prisma), 'par la socket'),
    ]);

    expect(sealed.every(({ encryptedContent }) => typeof encryptedContent === 'string')).toBe(true);
    expect(keys).toHaveLength(1);
  });

  it('efface à l’arrêt les clés dont un processeur s’est servi', async () => {
    const { prisma } = sealedConversation();
    const { held, restore } = heldKeys();

    try {
      await seals(new MessageProcessor(prisma), 'un secret');
      expect(held.map((key) => key.every((byte) => byte === 0))).toEqual([false]);

      await shutdownEncryptionService();

      expect(held.map((key) => key.every((byte) => byte === 0))).toEqual([true]);
    } finally {
      restore();
    }
  });
});
