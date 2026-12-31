/**
 * Des messages `server`/`hybrid` rangés comme la passerelle les range : le texte par `EncryptionService.sealAtRest`,
 * les traductions par `EncryptionHelper.encryptTranslation`. Rien n'est imité : un témoin qui trouve un mot l'a fait
 * ouvrir par la vraie clé de la conversation.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { EncryptionService } from '../../services/EncryptionService';
import { EncryptionHelper } from '../../services/message-translation/EncryptionHelper';

type Row = Record<string, unknown>;

export type KeyStore = {
  readonly keys: Map<string, Row>;
  readonly designated: Map<string, string>;
  /** Combien de fois une clé enveloppée a été lue en base. */
  readonly reads: string[];
};

export const keyStore = (): KeyStore => ({ keys: new Map(), designated: new Map(), reads: [] });

export const keyTables = (store: KeyStore) => ({
  conversationKeys: async ({ where }: { readonly where: { readonly id: string } }) => {
    const keyId = store.designated.get(where.id) ?? null;
    return { serverEncryptionKeyId: keyId, encryptionMode: 'server', serverEncryptionKey: keyId ? store.keys.get(keyId) ?? null : null };
  },
  serverEncryptionKey: {
    create: async ({ data }: { readonly data: Row }) => { store.keys.set(String(data.id), data); return data; },
    findUnique: async ({ where }: { readonly where: { readonly id: string } }) => { store.reads.push(where.id); return store.keys.get(where.id) ?? null; },
    findMany: async ({ where }: { readonly where: { readonly conversationId?: string } }) => [...store.keys.values()].filter((key) => key.conversationId === where.conversationId),
    update: async () => ({}),
    updateMany: async () => ({ count: 0 }),
  },
});

export function sealer(store: KeyStore) {
  const { conversationKeys, serverEncryptionKey } = keyTables(store);
  const prisma = { serverEncryptionKey, conversation: { findUnique: conversationKeys } } as unknown as PrismaClient;
  const service = new EncryptionService(prisma);
  const translations = new EncryptionHelper(prisma);

  const text = async (conversationId: string, plaintext: string, mode: 'server' | 'hybrid' = 'server'): Promise<Row> => {
    const sealed = await service.sealAtRest({ plaintext, conversationId, preferredKeyId: store.designated.get(conversationId) ?? null });
    store.designated.set(conversationId, sealed.metadata.keyId);
    return { content: '', isEncrypted: true, encryptionMode: mode, encryptedContent: sealed.ciphertext, encryptionMetadata: { mode, ...sealed.metadata, canTranslate: true } };
  };

  const translation = async (conversationId: string, plaintext: string): Promise<Row> => {
    const { encryptedContent, ...sealed } = await translations.encryptTranslation(plaintext, conversationId);
    return { text: encryptedContent, translationModel: 'basic', ...sealed };
  };

  return { text, translation };
}
