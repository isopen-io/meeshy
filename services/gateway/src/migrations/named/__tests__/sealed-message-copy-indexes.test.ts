import type { Db } from 'mongodb';
import { LIFETIME_TO_SETTLE } from '../../../services/evidence/unsettledMessages';
import { NAMED_MIGRATIONS } from '../registry';
import { runNamedMigration } from '../runner';

/** #26336 — les index de la copie scellée et du règlement des échéances, jamais par `prisma db push` (#9035). */
const NAME = '2026-12-24-sealed-message-copy-indexes';

type Write = { readonly collection: string; readonly key: unknown; readonly options: unknown };

const run = async (params: { readonly existing?: Readonly<Record<string, readonly { name: string; key: object; unique?: boolean }[]>>; readonly apply: boolean }) => {
  const writes: Write[] = [];
  const lines: string[] = [];
  const existing = params.existing ?? {};
  const db = {
    collection: (collection: string) => ({
      listIndexes: () => ({ toArray: async () => existing[collection] ?? [] }),
      aggregate: () => ({ toArray: async () => [] }),
      createIndex: async (key: unknown, options: unknown) => { writes.push({ collection, key, options }); return 'ok'; },
    }),
    listCollections: (filter: { name?: string }) => ({
      toArray: async () => Object.keys(existing).filter((name) => filter.name === undefined || filter.name === name).map((name) => ({ name })),
    }),
  } as unknown as Db;
  await runNamedMigration({ name: NAME, apply: params.apply, db, env: {}, log: (line) => lines.push(line) });
  return { writes, log: lines.join('\n') };
};

describe('index de la copie scellée des messages (#26336)', () => {
  it('est enregistrée parmi les migrations nommées', () => {
    expect(NAMED_MIGRATIONS.map((migration) => migration.name)).toContain(NAME);
  });

  it('pose l’unique qui interdit deux copies d’un même message pour une même raison, et les index de recherche', async () => {
    const { writes } = await run({ existing: { Message: [] }, apply: true });
    expect(writes).toEqual([
      { collection: 'SealedMessageCopy', key: { messageId: 1, origin: 1, reportId: 1 }, options: { name: 'SealedMessageCopy_messageId_origin_reportId_key', unique: true } },
      { collection: 'SealedMessageCopy', key: { conversationId: 1, sentAt: 1 }, options: { name: 'SealedMessageCopy_conversationId_sentAt_idx' } },
      { collection: 'SealedMessageCopy', key: { senderUserId: 1 }, options: { name: 'SealedMessageCopy_senderUserId_idx' } },
      { collection: 'SealedMessageCopy', key: { reportId: 1 }, options: { name: 'SealedMessageCopy_reportId_idx' } },
      { collection: 'SealedMessageCopy', key: { destroyAfter: 1 }, options: { name: 'SealedMessageCopy_destroyAfter_idx' } },
      { collection: 'ReportEvidenceAccess', key: { reportId: 1, createdAt: 1 }, options: { name: 'ReportEvidenceAccess_reportId_createdAt_idx' } },
      { collection: 'Message', key: { lifetimeAnnouncedAt: 1 }, options: { name: 'Message_lifetimeAnnouncedAt_partial_idx', partialFilterExpression: LIFETIME_TO_SETTLE } },
    ]);
  });

  it('rejouée, n’écrit rien', async () => {
    const { writes } = await run({
      existing: {
        SealedMessageCopy: [
          { name: 'SealedMessageCopy_messageId_origin_reportId_key', key: { messageId: 1, origin: 1, reportId: 1 }, unique: true },
          { name: 'a', key: { conversationId: 1, sentAt: 1 } },
          { name: 'b', key: { senderUserId: 1 } },
          { name: 'c', key: { reportId: 1 } },
          { name: 'd', key: { destroyAfter: 1 } },
        ],
        ReportEvidenceAccess: [{ name: 'e', key: { reportId: 1, createdAt: 1 } }],
        Message: [{ name: 'Message_lifetimeAnnouncedAt_partial_idx', key: { lifetimeAnnouncedAt: 1 } }],
      },
      apply: true,
    });
    expect(writes).toEqual([]);
  });

  it('s’arrête sans rien écrire devant un index de même clé dont l’unicité diverge', async () => {
    const existing = { Message: [], SealedMessageCopy: [{ name: 'x', key: { messageId: 1, origin: 1, reportId: 1 }, unique: false }] };
    await expect(run({ existing, apply: true })).rejects.toThrow(/#26336/);
  });

  it('à blanc, dit ce qu’elle poserait et n’écrit rien', async () => {
    const { writes, log } = await run({ apply: false });
    expect(writes).toEqual([]);
    expect(log).toContain('SealedMessageCopy_messageId_origin_reportId_key');
    expect(log).toContain('Message_lifetimeAnnouncedAt_partial_idx');
  });
});
