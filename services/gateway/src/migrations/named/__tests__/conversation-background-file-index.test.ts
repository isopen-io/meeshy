import type { Db } from 'mongodb';
import { NAMED_MIGRATIONS } from '../registry';
import { runNamedMigration } from '../runner';

/** #26356 — l'index partiel des fichiers de fond, jamais par `prisma db push` (#9035). */
const NAME = '2026-12-24-conversation-background-file-index';
const INDEX = 'MessageAttachment_wallpaperConversationId_partial_idx';

const run = async (params: { readonly existing: readonly string[]; readonly apply: boolean }) => {
  const writes: Array<{ key: unknown; options: unknown }> = [];
  const lines: string[] = [];
  const db = {
    collection: () => ({
      listIndexes: () => ({ toArray: async () => params.existing.map((name) => ({ name, key: {} })) }),
      createIndex: async (key: unknown, options: unknown) => { writes.push({ key, options }); return 'ok'; },
    }),
    listCollections: () => ({ toArray: async () => [{ name: 'MessageAttachment' }] }),
  } as unknown as Db;
  await runNamedMigration({ name: NAME, apply: params.apply, db, env: {}, log: (line) => lines.push(line) });
  return { writes, log: lines.join('\n') };
};

describe('index des fichiers de fond (#26356)', () => {
  it('est enregistrée parmi les migrations nommées', () => {
    expect(NAMED_MIGRATIONS.map((migration) => migration.name)).toContain(NAME);
  });

  it('pose un index PARTIEL : les pièces des messages n’y entrent pas', async () => {
    const { writes } = await run({ existing: ['_id_'], apply: true });
    expect(writes).toEqual([
      { key: { wallpaperConversationId: 1 }, options: { name: INDEX, partialFilterExpression: { wallpaperConversationId: { $type: 'objectId' } } } },
    ]);
  });

  it('rejouée, n’écrit rien', async () => {
    expect((await run({ existing: [INDEX], apply: true })).writes).toEqual([]);
  });

  it('à blanc, dit ce qu’elle poserait et n’écrit rien', async () => {
    const { writes, log } = await run({ existing: [], apply: false });
    expect(writes).toEqual([]);
    expect(log).toContain(INDEX);
  });
});
