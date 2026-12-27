/**
 * `message.aggregateRaw` pour un double qui ne sait que `findMany`.
 *
 * Le non-lu de plusieurs conversations se compte par lot, dans la base (`services/unreadCountsAcross.ts`). Les témoins
 * qui décrivent leurs messages par un `findMany` gardent cette description : ce double interroge ce même `findMany`,
 * branche par branche du `$or`, et groupe ce qu'il rend. La preuve sur base réelle est dans
 * `unit/services/unreadCountsAcross.mongo.test.ts`.
 */
type UnreadBranch = {
  readonly conversationId: { readonly $oid: string };
  readonly createdAt: { readonly $gt: { readonly $date: string } };
  readonly senderId: { readonly $ne: { readonly $oid: string } };
};
type StoredRow = {
  readonly createdAt: Date;
  readonly senderId: string;
  readonly messageSource?: string | null;
  readonly messageType?: string | null;
  readonly expiresAt?: Date | null;
};
type UnreadPipeline = { readonly pipeline: readonly [{ readonly $match: { readonly $or: readonly UnreadBranch[] } }, ...unknown[]] };

const isNotice = (row: StoredRow): boolean =>
  row.messageSource === 'system' && row.messageType === 'system' && row.expiresAt instanceof Date;

export const aggregateUnreadOver =
  (findMany: (args: never) => Promise<unknown>) =>
  async (args: unknown): Promise<unknown> => {
    const { pipeline: [{ $match }] } = args as UnreadPipeline;
    const groups = await Promise.all($match.$or.map(async (branch) => {
      const floor = new Date(branch.createdAt.$gt.$date);
      const where = { conversationId: branch.conversationId.$oid, deletedAt: null, createdAt: { gt: floor } };
      const rows = ((await findMany({ where } as never)) as readonly StoredRow[]).filter(
        (row) => row.senderId !== branch.senderId.$ne.$oid && row.createdAt.getTime() > floor.getTime());
      return { _id: branch.conversationId, unread: rows.length, notices: rows.filter(isNotice).length };
    }));
    return groups.filter((group) => group.unread > 0);
  };
