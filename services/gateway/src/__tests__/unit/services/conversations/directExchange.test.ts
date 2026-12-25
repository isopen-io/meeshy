/**
 * @jest-environment node
 *
 * « Avons-nous déjà parlé en tête-à-tête ? » se lit depuis les tête-à-tête du LECTEUR. Partir des candidats faisait
 * lire toutes leurs conversations, puis tous leurs messages, pour un simple oui ou non.
 */
import { describe, expect, it, jest } from '@jest/globals';
import { directlyWrittenAmong } from '../../../../services/conversations/directExchange';

const oid = (n: number): string => n.toString(16).padStart(24, '0');
const [READER, WROTE, SILENT, STRANGER, NOT_ASKED] = [1, 2, 3, 4, 5].map(oid);

type Conversation = { readonly id: string; readonly type: string; readonly members: readonly string[]; readonly sources: readonly string[] };

const world = (conversations: readonly Conversation[]) => {
  const rows = conversations.flatMap(({ id, type, members }) => members.map((userId) => ({ userId, conversationId: id, type })));
  const findMany = jest.fn(async ({ where }: { where: { userId?: string | { in: string[] }; conversation?: { type: string }; conversationId?: { in: string[] } } }) =>
    rows.filter(
      (row) =>
        (where.userId === undefined || (typeof where.userId === 'string' ? row.userId === where.userId : where.userId.in.includes(row.userId))) &&
        (where.conversation === undefined || row.type === where.conversation.type) &&
        (where.conversationId === undefined || where.conversationId.in.includes(row.conversationId)),
    ),
  );
  const $runCommandRaw = jest.fn(async ({ query }: { query: { conversationId: { $in: { $oid: string }[] }; messageSource: string } }) => ({
    values: query.conversationId.$in.filter(({ $oid }) => conversations.some((c) => c.id === $oid && c.sources.includes(query.messageSource))),
  }));
  return { prisma: { participant: { findMany }, $runCommandRaw } as never, findMany, $runCommandRaw };
};

const direct = (n: number, other: string, sources: readonly string[]): Conversation => ({ id: oid(n), type: 'direct', members: [READER, other], sources });

describe('directlyWrittenAmong', () => {
  it('rend les candidats avec qui un message a été échangé, ni ceux dont le tête-à-tête est vide, ni les autres', async () => {
    const w = world([
      direct(100, WROTE, ['user']),
      direct(101, SILENT, ['system']),
      direct(102, NOT_ASKED, ['user']),
      { id: oid(103), type: 'group', members: [READER, STRANGER], sources: ['user'] },
      { id: oid(104), type: 'direct', members: [WROTE, STRANGER], sources: ['user'] },
    ]);

    expect(await directlyWrittenAmong(w.prisma, READER, [WROTE, SILENT, STRANGER])).toEqual([WROTE]);
  });

  it('ne lit que les tête-à-tête du lecteur, et ne demande les messages que de ceux partagés avec un candidat', async () => {
    const w = world([direct(100, WROTE, ['user']), direct(102, NOT_ASKED, ['user'])]);
    await directlyWrittenAmong(w.prisma, READER, [WROTE]);

    expect(w.findMany.mock.calls.map(([args]) => args.where)).toEqual([
      { userId: READER, conversation: { type: 'direct' } },
      { conversationId: { in: [oid(100), oid(102)] }, userId: { in: [WROTE] } },
    ]);
    expect(w.$runCommandRaw.mock.calls[0][0].query.conversationId.$in).toEqual([{ $oid: oid(100) }]);
  });

  it('sans tête-à-tête partagé, aucun message n’est interrogé', async () => {
    const w = world([direct(102, NOT_ASKED, ['user'])]);

    expect(await directlyWrittenAmong(w.prisma, READER, [WROTE])).toEqual([]);
    expect(await directlyWrittenAmong(w.prisma, READER, [])).toEqual([]);
    expect(w.$runCommandRaw).not.toHaveBeenCalled();
  });
});
