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
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { EPHEMERAL_TEST_FLAG } from './fixtures';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'm1', conversationId: 'c1', senderId: 'p1', content: 'bonjour', metadata: { a: 1 }, messageType: 'text', deletedAt: null,
  expiresAt: null, isViewOnce: false, effectFlags: 0, ephemeralDuration: null, lifetimeEndsAt: NOW,
  attachments: [{ mimeType: 'image/png', isViewOnce: false }], ...over,
});

type Claim = { readonly where: MongoDocument; readonly data: Record<string, unknown> };

/** `stored` : la ligne telle que la base la porte au moment de la réclamation, `null` si une autre passe l'a prise. */
const setup = (rows: readonly ReturnType<typeof row>[], stored: (read: MongoDocument) => MongoDocument | null = (read) => read, now: () => Date = () => NOW) => {
  const updateMany = jest.fn(async ({ where }: Claim) => {
    const target = rows.find(({ id }) => id === where.id);
    const current = target ? stored(target) : null;
    return { count: current !== null && matchesMongoWhere(current, where) ? 1 : 0 };
  });
  const findRaw = jest.fn(async (_args: { filter: Record<string, unknown>; options: Record<string, unknown> }) => rows.map(({ id }) => ({ _id: { $oid: id } })));
  const findMany = jest.fn(async (_args: { where: Record<string, unknown>; orderBy: unknown; take: number }) => rows);
  const prisma = { message: { findRaw, findMany, updateMany }, participant: { findMany: async () => [{ id: 'p1', userId: 'u1' }] } };
  const service = new MessageLifetimeSweepService(prisma as never, { now, resolveManager: () => ({}) as never });
  return { service, updateMany, findRaw, findMany };
};

beforeEach(() => [broadcast, effects, recompute, retract].forEach((mock) => mock.mockClear()));

describe('MessageLifetimeSweepService', () => {
  it('demande les échéances PASSÉES et jamais annoncées dans les mots de l’index partiel', async () => {
    const { service, findRaw } = setup([row()]);
    await service.sweep(undefined);
    expect(findRaw.mock.calls.map(([args]) => args)).toEqual([{
      filter: { lifetimeAnnouncedAt: null, deletedAt: null, lifetimeEndsAt: { $type: 'date', $lte: { $date: NOW.toISOString() } } },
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

  it.each([
    ['réclamée par une autre passe', { lifetimeAnnouncedAt: new Date(NOW.getTime() - 1), deletedAt: new Date(NOW.getTime() - 1) }],
    ['supprimée par son auteur entre le relevé et la réclamation', { deletedAt: new Date(NOW.getTime() - 1) }],
    ['prolongée entre le relevé et la réclamation (un avis réécrit)', { lifetimeEndsAt: new Date(NOW.getTime() + 60_000) }],
  ])('une ligne %s ne reçoit ni marque, ni effet, ni annonce', async (_name, since) => {
    const { service } = setup([row()], (read) => ({ ...read, ...since }));
    expect(await service.sweep(undefined)).toEqual({ announced: 0 });
    expect(broadcast).not.toHaveBeenCalled();
    expect(effects).not.toHaveBeenCalled();
  });

  it('un message supprimé par son auteur ne reçoit JAMAIS la marque de l’échu conservé', async () => {
    const { service, updateMany } = setup([row({ deletedAt: new Date(0) })]);
    expect(await service.sweep(undefined)).toEqual({ announced: 0 });
    expect(await Promise.all(updateMany.mock.results.map(({ value }) => value))).toEqual([{ count: 0 }]);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('chaque ligne porte l’heure de SA fermeture, jamais celle du début de la passe', async () => {
    const start = NOW.getTime();
    let clock = start;
    broadcast.mockImplementation(async () => { clock += 30_000; });
    const { service, updateMany } = setup([row(), row({ id: 'm2' })], undefined, () => new Date(clock));
    await service.sweep(undefined);
    broadcast.mockImplementation(async () => undefined);
    const closedAt = (at: Date) => ({ lifetimeAnnouncedAt: at, deletedAt: at });
    expect(updateMany.mock.calls.map(([args]) => args.data)).toEqual([closedAt(NOW), closedAt(new Date(start + 30_000))]);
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
    const { service } = setup([row({ lifetimeEndsAt: null })]);
    expect(await service.sweep(undefined)).toEqual({ announced: 0 });
    expect(broadcast).not.toHaveBeenCalled();
    expect(effects).not.toHaveBeenCalled();
  });

  it('une annonce en échec n’arrête pas les suivantes', async () => {
    broadcast.mockRejectedValueOnce(new Error('panne'));
    const { service } = setup([row(), row({ id: 'm2' })]);
    expect(await service.sweep(undefined)).toEqual({ announced: 1 });
    expect(broadcast).toHaveBeenCalledTimes(2);
  });
});
