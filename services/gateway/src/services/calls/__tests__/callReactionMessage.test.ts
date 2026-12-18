import { describe, it, expect, jest } from '@jest/globals';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { CALL_REACTION_MESSAGE_KIND } from '@meeshy/shared/utils/call-action-notice';
import { callReactionMessenger } from '../callReactionMessage';

/**
 * #24124 — une réaction envoyée pendant l'appel devient, dans la conversation
 * de l'appel, un message SIMPLE de son auteur dont le contenu est l'emoji
 * (directive du porteur du 2026-12-16 : « l'auteur avec l'emoji dedans comme un
 * message simple »).
 */

const CALL = '64b7f0c2a1b2c3d4e5f60718';
const CONV = '64b7f0c2a1b2c3d4e5f60719';

const world = (opts: { encryptionMode?: string | null; member?: { id: string } | null; createFails?: boolean } = {}) => {
  const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
    if (opts.createFails) throw new Error('db down');
    return { id: 'm-1', createdAt: new Date(), ...data };
  });
  const findFirst = jest.fn(async (_args: unknown) => (opts.member === undefined ? { id: 'p-karim' } : opts.member));
  const broadcast = jest.fn(async (_message: unknown, _conversationId: string) => undefined);
  const conversationUpdate = jest.fn(async () => ({}));
  const prisma = {
    callSession: {
      findUnique: jest.fn(async () => ({ conversationId: CONV, conversation: { encryptionMode: opts.encryptionMode ?? null } })),
    },
    participant: { findFirst, findMany: jest.fn(async () => []) },
    message: { create, findUnique: jest.fn(async () => null), updateMany: jest.fn(async () => ({ count: 0 })) },
    conversation: { count: jest.fn(async () => 0), findUnique: jest.fn(async () => ({ deletedAt: null })), update: conversationUpdate },
  };
  const post = callReactionMessenger({ prisma: prisma as never, broadcast: () => broadcast });
  return { post, create, findFirst, broadcast, conversationUpdate };
};

describe('callReactionMessenger — la réaction d’appel, message simple de son auteur (#24124)', () => {
  it('écrit un message texte de l’auteur dont le contenu est l’emoji, et le diffuse', async () => {
    const w = world();

    const posted = await w.post({ callId: CALL, userId: 'u-karim', emoji: '👏' });

    expect(posted).toBe(true);
    const data = w.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({ conversationId: CONV, senderId: 'p-karim', content: '👏', messageType: 'text', messageSource: 'user' });
    expect(data?.metadata).toEqual({ kind: CALL_REACTION_MESSAGE_KIND, callId: CALL });
    expect(w.broadcast).toHaveBeenCalledWith(expect.objectContaining({ content: '👏' }), CONV);
  });

  it('ne fait pas remonter la conversation : la bulle de l’appel reste son dernier geste', async () => {
    const w = world();

    await w.post({ callId: CALL, userId: 'u-karim', emoji: '❤️' });

    expect(w.conversationUpdate).not.toHaveBeenCalled();
  });

  it('lit l’auteur sous la participation VIVANTE : une personne bannie ne signe rien', async () => {
    const w = world({ member: null });

    const posted = await w.post({ callId: CALL, userId: 'u-karim', emoji: '👏' });

    expect(posted).toBe(false);
    expect(w.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u-karim', conversationId: CONV, ...PARTICIPATION_VIVANTE },
      select: { id: true },
    });
    expect(w.create).not.toHaveBeenCalled();
  });

  it('n’écrit rien en clair dans une conversation chiffrée de bout en bout', async () => {
    const w = world({ encryptionMode: 'e2ee' });

    const posted = await w.post({ callId: CALL, userId: 'u-karim', emoji: '👏' });

    expect(posted).toBe(false);
    expect(w.create).not.toHaveBeenCalled();
  });

  it('ne rejette jamais : une base en panne rend false', async () => {
    const w = world({ createFails: true });

    await expect(w.post({ callId: CALL, userId: 'u-karim', emoji: '👏' })).resolves.toBe(false);
  });
});
