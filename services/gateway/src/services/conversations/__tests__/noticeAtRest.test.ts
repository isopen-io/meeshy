/** #26042 — le VRAI chiffrement au repos d'une ligne du serveur : une conversation neuve, sans clé encore, puis la relecture. */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { EncryptionService } from '../../EncryptionService';
import { revealAtRestRows, lazyKeyring } from '../../messaging/serverAtRest';
import { noticeSealerOf, noticeWriting } from '../noticeAtRest';

const CONV = '507f1f77bcf86cd799439011';

beforeAll(() => { process.env.ENCRYPTION_MASTER_KEY ??= Buffer.alloc(32, 7).toString('base64'); });

const keyWorld = () => {
  const keys = new Map<string, Record<string, unknown>>();
  let preferred: string | null = null;
  const prisma = {
    conversation: {
      findUnique: async () => ({ id: CONV, encryptionMode: 'server', serverEncryptionKeyId: preferred, serverEncryptionKey: preferred ? keys.get(preferred) : null }),
      update: async ({ data }: { data: { serverEncryptionKeyId?: string } }) => { preferred = data.serverEncryptionKeyId ?? preferred; return {}; },
      updateMany: async ({ data }: { data: { serverEncryptionKeyId?: string } }) => { preferred = data.serverEncryptionKeyId ?? preferred; return { count: 1 }; },
    },
    serverEncryptionKey: {
      create: async ({ data }: { data: Record<string, unknown> }) => { keys.set(String(data.id), data); return data; },
      findUnique: async ({ where }: { where: { id: string } }) => keys.get(where.id) ?? null,
      findMany: async () => [...keys.values()],
      update: async () => ({}),
    },
  } as unknown as PrismaClient;
  return { prisma, designate: async () => { preferred = await new EncryptionService(prisma).activationKeyId(CONV, null); } };
};

const TEXT = {
  conversationId: CONV, mode: 'server', preferredKeyId: null, content: 'J’ai besoin d’aide',
  translations: { en: { text: 'I need help', translationModel: 'basic', confidenceScore: 1, createdAt: new Date(0) } as never },
};

describe('noticeSealerOf', () => {
  it('chiffre le texte ET ses traductions, et la relecture ordinaire les rend', async () => {
    const { prisma, designate } = keyWorld();
    await designate();
    const sealed = await noticeSealerOf(prisma)(TEXT);

    expect(JSON.stringify(sealed)).not.toMatch(/besoin|need help/);
    expect(sealed.translations.en).toMatchObject({ isEncrypted: true });

    const [row] = await revealAtRestRows(
      [{ id: 'm', conversationId: CONV, content: '', isEncrypted: true, ...sealed }] as never,
      lazyKeyring(async () => new EncryptionService(prisma)),
    ) as unknown as { content: string; translations: Record<string, { text: string }> }[];
    expect(row.content).toBe('J’ai besoin d’aide');
    expect(row.translations.en.text).toBe('I need help');
  });

  it('sans clé désignée pour les traductions, le texte se scelle quand même et aucune traduction ne se range en clair', async () => {
    const sealed = await noticeSealerOf(keyWorld().prisma)(TEXT);
    expect(sealed.encryptedContent).toBeTruthy();
    expect(sealed.translations).toEqual({});
  });
});

describe('noticeWriting', () => {
  const regime = (encryptionMode: string | null) => ({ encryptionMode, encryptionEnabledAt: new Date(0), serverEncryptionKeyId: null });
  it.each([
    [null, 'closed'],
    [regime('e2ee'), 'closed'],
    [regime('inconnu'), 'closed'],
    [regime('server'), 'sealed'],
    [regime('hybrid'), 'sealed'],
  ])('%j ⇒ %s', (given, expected) => {
    expect(noticeWriting(given)).toBe(expected);
  });
});
