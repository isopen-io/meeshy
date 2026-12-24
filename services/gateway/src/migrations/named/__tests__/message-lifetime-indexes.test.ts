import type { Db } from 'mongodb';
import { NAMED_MIGRATIONS } from '../registry';
import { runNamedMigration } from '../runner';

/** #26334 — l'index partiel du balayage des durées de vie, jamais par `prisma db push` (#9035). */
const NAME = '2026-12-24-message-lifetime-indexes';

const run = async (params: { readonly existing: readonly string[]; readonly apply: boolean }) => {
  const writes: Array<{ key: unknown; options: unknown }> = [];
  const lines: string[] = [];
  const db = {
    collection: () => ({
      listIndexes: () => ({ toArray: async () => params.existing.map((name) => ({ name, key: {} })) }),
      createIndex: async (key: unknown, options: unknown) => { writes.push({ key, options }); return 'ok'; },
    }),
    listCollections: () => ({ toArray: async () => [{ name: 'Message' }] }),
  } as unknown as Db;
  await runNamedMigration({ name: NAME, apply: params.apply, db, env: {}, log: (line) => lines.push(line) });
  return { writes, log: lines.join('\n') };
};

describe('index de durée de vie des messages (#26334)', () => {
  it('est enregistrée parmi les migrations nommées', () => {
    expect(NAMED_MIGRATIONS.map((migration) => migration.name)).toContain(NAME);
  });

  it('pose un index PARTIEL : ni les messages sans échéance, ni les échus déjà annoncés, ni les supprimés n’y entrent', async () => {
    const { writes } = await run({ existing: ['_id_'], apply: true });
    expect(writes).toEqual([
      {
        key: { lifetimeEndsAt: 1 },
        options: { name: 'Message_lifetimeEndsAt_partial_idx', partialFilterExpression: { lifetimeEndsAt: { $type: 'date' }, lifetimeAnnouncedAt: null, deletedAt: null } },
      },
    ]);
  });

  it('rejouée, n’écrit rien', async () => {
    expect((await run({ existing: ['Message_lifetimeEndsAt_partial_idx'], apply: true })).writes).toEqual([]);
  });

  it('à blanc, dit ce qu’elle poserait et n’écrit rien', async () => {
    const { writes, log } = await run({ existing: [], apply: false });
    expect(writes).toEqual([]);
    expect(log).toContain('Message_lifetimeEndsAt_partial_idx');
  });
});
