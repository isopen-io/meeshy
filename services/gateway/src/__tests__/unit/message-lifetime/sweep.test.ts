/** #26334 — le balayage annonce une seule fois, tait partout, ne détruit rien. */
import { jest } from '@jest/globals';

const broadcast = jest.fn(async (_params: unknown) => undefined);
jest.mock('../../../socketio/broadcastMessageMutation', () => ({ broadcastMessageMutation: (params: unknown) => broadcast(params) }));
const effects = jest.fn(async (..._args: unknown[]) => undefined);
const recompute = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('../../../services/messaging/messageRemovalEffects', () => ({
  applyMessageRemovalEffects: (...args: unknown[]) => effects(...args),
  recomputeConversationLastMessageAt: (...args: unknown[]) => recompute(...args),
}));
const retract = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('../../../services/messaging/retractMessageNotifications', () => ({ retractMessageNotifications: (...args: unknown[]) => retract(...args) }));

import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { EPHEMERAL_TEST_FLAG } from './fixtures';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'm1', conversationId: 'c1', senderId: 'p1', content: 'bonjour', metadata: { a: 1 }, messageType: 'text', deletedAt: null,
  expiresAt: null, isViewOnce: false, effectFlags: 0, ephemeralDuration: null, lifetimeEndsAt: NOW,
  attachments: [{ mimeType: 'image/png', isViewOnce: false }], ...over,
});

const setup = (rows: readonly ReturnType<typeof row>[], claimed = 1) => {
  const updateMany = jest.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({ count: claimed }));
  const findRaw = jest.fn(async (_args: { filter: Record<string, unknown>; options: Record<string, unknown> }) => rows.map(({ id }) => ({ _id: { $oid: id } })));
  const findMany = jest.fn(async (_args: { where: Record<string, unknown>; orderBy: unknown; take: number }) => rows);
  const prisma = { message: { findRaw, findMany, updateMany }, participant: { findMany: async () => [{ id: 'p1', userId: 'u1' }] } };
  const service = new MessageLifetimeSweepService(prisma as never, { now: () => NOW, resolveManager: () => ({}) as never });
  return { service, updateMany, findRaw, findMany };
};

beforeEach(() => [broadcast, effects, recompute, retract].forEach((mock) => mock.mockClear()));

describe('MessageLifetimeSweepService', () => {
  it('demande les échéances PASSÉES et jamais annoncées dans les mots de l’index partiel', async () => {
    const { service, findRaw } = setup([row()]);
    await service.sweep(undefined);
    expect(findRaw.mock.calls.map(([args]) => args)).toEqual([{
      filter: { lifetimeAnnouncedAt: null, lifetimeEndsAt: { $type: 'date', $lte: { $date: NOW.toISOString() } } },
      options: { projection: { _id: 1 }, sort: { lifetimeEndsAt: 1 }, limit: 500 },
    }]);
  });

  it('relit ces lignes par leur identifiant, et rien quand il n’y en a pas', async () => {
    const some = setup([row(), row({ id: 'm2' })]);
    await some.service.sweep(undefined);
    expect(some.findMany.mock.calls.map(([args]) => [args.where, args.take])).toEqual([[{ id: { in: ['m1', 'm2'] } }, 2]]);

    const none = setup([]);
    expect(await none.service.sweep(undefined)).toEqual({ announced: 0 });
    expect(none.findMany).not.toHaveBeenCalled();
  });

  it('réclame la ligne, pose la pierre tombale et n’efface aucun contenu', async () => {
    const { service, updateMany } = setup([row()]);
    expect(await service.sweep(undefined)).toEqual({ announced: 1 });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0]?.[0].data).toEqual({ lifetimeAnnouncedAt: NOW, deletedAt: NOW });
    expect(effects.mock.calls[0]?.[1]).toMatchObject({ id: 'm1', senderUserId: 'u1', content: 'bonjour', attachmentMimeTypes: ['image/png'] });
    expect(effects.mock.calls[0]?.[3]).toEqual({ cause: 'expired', keepsContent: true });
  });

  it('annonce `message:expired` à la conversation', async () => {
    const { service } = setup([row()]);
    await service.sweep(undefined);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast.mock.calls[0]?.[0]).toMatchObject({ eventType: 'expired', conversationId: 'c1', messageId: 'm1', payload: { messageId: 'm1', conversationId: 'c1' } });
  });

  it('une ligne réclamée par une autre passe n’est pas annoncée deux fois', async () => {
    const { service } = setup([row()], 0);
    expect(await service.sweep(undefined)).toEqual({ announced: 0 });
    expect(broadcast).not.toHaveBeenCalled();
    expect(effects).not.toHaveBeenCalled();
  });

  it('un message déjà supprimé est tamponné sans annonce', async () => {
    const { service, updateMany } = setup([row({ deletedAt: new Date(0) })]);
    await service.sweep(undefined);
    expect(updateMany.mock.calls.map(([args]) => args.data)).toEqual([{ lifetimeAnnouncedAt: NOW }]);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it.each([
    ['une flamme', { ephemeralDuration: 30, effectFlags: EPHEMERAL_TEST_FLAG, expiresAt: new Date(NOW.getTime() + 1) }],
    ['une vue unique', { isViewOnce: true }],
    ['une pièce à vue unique', { attachments: [{ mimeType: 'image/png', isViewOnce: true }] }],
  ])('%s est annoncée et tue, mais reste au balayage qui la DÉTRUIT', async (_name, over) => {
    const { service, updateMany } = setup([row(over)]);
    await service.sweep(undefined);
    expect(updateMany.mock.calls[0]?.[0].data).toEqual({ lifetimeAnnouncedAt: NOW });
    expect(effects).not.toHaveBeenCalled();
    expect(retract).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('refuse une ligne sans échéance que la base aurait rendue', async () => {
    const { service, updateMany } = setup([row({ lifetimeEndsAt: null })]);
    expect(await service.sweep(undefined)).toEqual({ announced: 0 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une annonce en échec n’arrête pas les suivantes', async () => {
    broadcast.mockRejectedValueOnce(new Error('panne'));
    const { service } = setup([row(), row({ id: 'm2' })]);
    expect(await service.sweep(undefined)).toEqual({ announced: 1 });
    expect(broadcast).toHaveBeenCalledTimes(2);
  });
});
