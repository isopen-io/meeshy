import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from 'mongodb';
import { NAMED_MIGRATIONS } from '../registry';
import { runNamedMigration } from '../runner';

/**
 * #22266 — les index des huit collections que le schéma de `dev` déclare depuis
 * la révision servie en production (My Kernel, nom de contact, suggestions
 * d'amis). Sans eux, MongoDB ne fait respecter AUCUNE unicité : deux requêtes
 * concurrentes créent deux coffres ou deux registres d'essais pour un compte, et
 * le compteur d'échecs 3/5/7/10 se contourne. Jamais par `prisma db push` (#9035).
 */

const NAME = '2026-12-06-kernel-contact-alias-friend-suggestion-indexes';
const COLLECTIONS = [
  'KernelVault',
  'KernelCategoryKey',
  'KernelItem',
  'KernelAttemptLedger',
  'KernelDestroyToken',
  'KernelSession',
  'KernelErasureNotice',
  'KernelRefusedFile',
  'ContactAlias',
  'FriendSuggestion',
] as const;

type Key = Record<string, number>;
type Index = {
  readonly name: string;
  readonly key: Key;
  readonly unique?: boolean;
  readonly sparse?: boolean;
  readonly partialFilterExpression?: Doc;
};
type Doc = Record<string, unknown>;
type Table = { docs: Doc[]; indexes: Index[] };
type World = Map<string, Table>;
type Write = { readonly collection: string; readonly op: string; readonly key?: Key; readonly options?: Doc };

class DuplicateKey extends Error {
  readonly code = 11000;
}

const sameKey = (a: Key, b: Key) => JSON.stringify(a) === JSON.stringify(b);
const tuple = (doc: Doc, key: Key) => JSON.stringify(Object.keys(key).map((field) => doc[field] ?? null));

const violatesUnique = (docs: readonly Doc[], index: Index) =>
  new Set(docs.map((doc) => tuple(doc, index.key))).size !== docs.length;

const ABSENT = '<absent>';

function groupValue(doc: Doc, expression: unknown): unknown {
  if (typeof expression === 'string') return expression.slice(1) in doc ? doc[expression.slice(1)] : ABSENT;
  const ifNull = (expression as { $ifNull?: [string, unknown] }).$ifNull;
  if (!ifNull) throw new Error(`expression non simulée : ${JSON.stringify(expression)}`);
  const value = doc[ifNull[0].slice(1)];
  return value === undefined || value === null ? ifNull[1] : value;
}

function groupDuplicates(docs: readonly Doc[], pipeline: readonly Doc[]): Doc[] {
  const group = pipeline.find((stage) => '$group' in stage)?.$group as { _id: Record<string, unknown> } | undefined;
  if (!group) throw new Error(`pipeline non simulée : ${JSON.stringify(pipeline)}`);
  const counts = docs.reduce((acc, doc) => {
    const id = JSON.stringify(Object.values(group._id).map((expression) => groupValue(doc, expression)));
    return acc.set(id, (acc.get(id) ?? 0) + 1);
  }, new Map<string, number>());
  return [...counts.entries()].filter(([, n]) => n > 1).map(([id, n]) => ({ _id: id, n }));
}

function fakeDb(world: World, writes: Write[]): Db {
  const table = (name: string) => {
    const existing = world.get(name);
    if (existing) return existing;
    const created: Table = { docs: [], indexes: [{ name: '_id_', key: { _id: 1 }, unique: true }] };
    world.set(name, created);
    return created;
  };
  const collection = (name: string) => ({
    collectionName: name,
    listIndexes: () => ({
      toArray: async () => {
        const found = world.get(name);
        if (!found) throw Object.assign(new Error(`ns does not exist: ${name}`), { codeName: 'NamespaceNotFound' });
        return [...found.indexes];
      },
    }),
    aggregate: (pipeline: Doc[]) => ({ toArray: async () => groupDuplicates(world.get(name)?.docs ?? [], pipeline) }),
    createIndex: async (key: Key, options: { name: string; unique?: boolean }) => {
      writes.push({ collection: name, op: 'createIndex', key, options });
      const target = table(name);
      const index: Index = { name: options.name, key, ...(options.unique ? { unique: true } : {}) };
      if (index.unique && violatesUnique(target.docs, index)) throw new DuplicateKey(`E11000 ${name}.${options.name}`);
      target.indexes.push(index);
      return options.name;
    },
    insertOne: async (inserted: Doc) => {
      writes.push({ collection: name, op: 'insertOne' });
      const target = table(name);
      const doc = { _id: `${name}-${target.docs.length + 1}-${Math.random()}`, ...inserted };
      const clash = target.indexes.find((index) => index.unique && violatesUnique([...target.docs, doc], index));
      if (clash) throw new DuplicateKey(`E11000 duplicate key error collection: ${name} index: ${clash.name}`);
      target.docs.push(doc);
      return { acknowledged: true };
    },
  });
  return {
    collection,
    listCollections: (filter?: { name?: string }) => ({
      toArray: async () =>
        [...world.keys()].filter((name) => !filter?.name || filter.name === name).map((name) => ({ name })),
    }),
  } as unknown as Db;
}

const migrate = async (world: World, apply: boolean) => {
  const writes: Write[] = [];
  const lines: string[] = [];
  const db = fakeDb(world, writes);
  const outcome = await runNamedMigration({ name: NAME, apply, db, env: {}, log: (line) => lines.push(line) }).then(
    () => null,
    (error: unknown) => error,
  );
  return { db, writes, log: lines.join('\n'), outcome };
};

const indexWrites = (writes: readonly Write[]) => writes.filter((write) => write.op === 'createIndex');

type DeclaredIndex = { readonly collection: string; readonly fields: readonly string[]; readonly unique: boolean };

function declaredInSchema(): DeclaredIndex[] {
  const schema = readFileSync(join(__dirname, '../../../../../../packages/shared/prisma/schema.prisma'), 'utf8');
  return COLLECTIONS.flatMap((model) => {
    const body = schema.match(new RegExp(`^model ${model} \\{([\\s\\S]*?)^\\}`, 'm'))?.[1];
    if (!body) throw new Error(`modèle ${model} introuvable dans schema.prisma`);
    const fieldUniques = [...body.matchAll(/^\s+(\w+)\s+[^\n]*@unique\b/gm)].map((match) => ({
      collection: model,
      fields: [match[1]],
      unique: true,
    }));
    const blockIndexes = [...body.matchAll(/^\s+@@(unique|index)\(\[([^\]]+)\]/gm)].map((match) => ({
      collection: model,
      fields: match[2].split(',').map((field) => field.trim()),
      unique: match[1] === 'unique',
    }));
    return [...fieldUniques, ...blockIndexes];
  });
}

describe('index de My Kernel, ContactAlias et FriendSuggestion (#22266)', () => {
  it('est enregistrée parmi les migrations nommées, donc embarquée dans l’image passerelle', () => {
    expect(NAMED_MIGRATIONS.map((migration) => migration.name)).toContain(NAME);
  });

  it('pose EXACTEMENT les index que schema.prisma déclare pour ces collections, unicité comprise', async () => {
    const { writes, outcome } = await migrate(new Map(), true);

    expect(outcome).toBeNull();
    const posed = indexWrites(writes)
      .map((write) => ({
        collection: write.collection,
        fields: Object.keys(write.key ?? {}),
        unique: write.options?.unique === true,
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const declared = [...declaredInSchema()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(declared.length).toBeGreaterThanOrEqual(17);
    expect(posed).toEqual(declared);
  });

  it('nomme chaque index comme Prisma le nommerait', async () => {
    const { writes } = await migrate(new Map(), true);

    expect(indexWrites(writes).map((write) => write.options?.name).sort()).toEqual(
      [
        'ContactAlias_ownerId_targetUserId_key',
        'ContactAlias_targetUserId_idx',
        'FriendSuggestion_suggestedUserId_idx',
        'FriendSuggestion_userId_day_idx',
        'FriendSuggestion_userId_suggestedUserId_day_key',
        'KernelAttemptLedger_vaultId_key',
        'KernelCategoryKey_vaultId_category_key',
        'KernelDestroyToken_tokenHash_key',
        'KernelDestroyToken_vaultId_idx',
        'KernelErasureNotice_dueAt_idx',
        'KernelErasureNotice_userId_idx',
        'KernelItem_state_createdAt_idx',
        'KernelItem_vaultId_category_state_createdAt_idx',
        'KernelItem_vaultId_clientItemId_key',
        'KernelItem_vaultId_depositKeyId_idx',
        'KernelRefusedFile_retryAt_idx',
        'KernelSession_expiresAt_idx',
        'KernelSession_tokenHash_key',
        'KernelSession_vaultId_idx',
        'KernelVault_state_idx',
        'KernelVault_userId_key',
      ].sort(),
    );
  });

  it('une fois posée, un compte ne peut plus avoir deux coffres ni deux registres d’essais', async () => {
    const world: World = new Map();
    const { db } = await migrate(world, true);

    await db.collection('KernelVault').insertOne({ userId: 'u1', state: 'ACTIVE' });
    await expect(db.collection('KernelVault').insertOne({ userId: 'u1', state: 'ACTIVE' })).rejects.toMatchObject({
      code: 11000,
    });
    await expect(db.collection('KernelVault').insertOne({ userId: 'u2', state: 'ACTIVE' })).resolves.toBeDefined();

    await db.collection('KernelAttemptLedger').insertOne({ vaultId: 'v1' });
    await expect(db.collection('KernelAttemptLedger').insertOne({ vaultId: 'v1' })).rejects.toMatchObject({ code: 11000 });

    await db.collection('KernelCategoryKey').insertOne({ vaultId: 'v1', category: 'ids' });
    await expect(db.collection('KernelCategoryKey').insertOne({ vaultId: 'v1', category: 'ids' })).rejects.toMatchObject({
      code: 11000,
    });
    expect(world.get('KernelVault')?.docs).toHaveLength(2);
  });

  it('sans la migration, la même course laisse deux coffres pour un compte (le défaut qu’elle ferme)', async () => {
    const world: World = new Map();
    const db = fakeDb(world, []);

    await db.collection('KernelVault').insertOne({ userId: 'u1' });
    await db.collection('KernelVault').insertOne({ userId: 'u1' });

    expect(world.get('KernelVault')?.docs).toHaveLength(2);
  });

  it('rejouée sur une base migrée, elle n’écrit plus rien', async () => {
    const world: World = new Map();
    await migrate(world, true);

    const { writes, outcome, log } = await migrate(world, true);

    expect(outcome).toBeNull();
    expect(writes).toEqual([]);
    expect(log).toContain('déjà présent');
  });

  it('sur une base migrée avant les dépôts (#25158), elle ne pose que l’index qui leur manque', async () => {
    const world: World = new Map();
    await migrate(world, true);
    const items = world.get('KernelItem');
    items?.indexes.splice(items.indexes.findIndex((index) => 'depositKeyId' in index.key), 1);

    const { writes } = await migrate(world, true);

    expect(indexWrites(writes).map((write) => write.options?.name)).toEqual(['KernelItem_vaultId_depositKeyId_idx']);
  });

  it('reconnaît un index à sa CLÉ, quel que soit son nom', async () => {
    const world: World = new Map([
      ['KernelVault', { docs: [], indexes: [{ name: 'userId_1', key: { userId: 1 }, unique: true }] }],
    ]);

    const { writes } = await migrate(world, true);

    expect(indexWrites(writes).filter((write) => write.collection === 'KernelVault' && 'userId' in (write.key ?? {}))).toEqual(
      [],
    );
  });

  it('à blanc (défaut), elle dit ce qu’elle créerait et n’écrit rien', async () => {
    const world: World = new Map([['FriendSuggestion', { docs: [{ userId: 'a', suggestedUserId: 'b', day: 'd' }], indexes: [] }]]);

    const { writes, log, outcome } = await migrate(world, false);

    expect(outcome).toBeNull();
    expect(writes).toEqual([]);
    expect(log).toContain('créerait');
    expect(log).toContain('KernelVault_userId_key');
    expect(log).toContain('collection absente');
    expect(world.has('KernelVault')).toBe(false);
  });

  it('des doublons sous un futur unique : elle refuse et n’écrit AUCUN index, même ailleurs', async () => {
    const twin = { userId: 'a', suggestedUserId: 'b', day: '2026-12-06' };
    const world: World = new Map([['FriendSuggestion', { docs: [twin, { ...twin }], indexes: [] }]]);

    const { writes, outcome, log } = await migrate(world, true);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
    expect(log).toContain('FriendSuggestion_userId_suggestedUserId_day_key');
    expect(log).toContain('doublon');
  });

  it('un index de même clé SANS l’unicité attendue : elle refuse au lieu de le croire présent', async () => {
    const world: World = new Map([
      ['KernelAttemptLedger', { docs: [], indexes: [{ name: 'KernelAttemptLedger_vaultId_key', key: { vaultId: 1 } }] }],
    ]);

    const { writes, outcome, log } = await migrate(world, true);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
    expect(log).toContain('KernelAttemptLedger');
  });

  it('à blanc, un blocage se dit aussi, et sort en erreur', async () => {
    const twin = { ownerId: 'o', targetUserId: 't' };
    const world: World = new Map([['ContactAlias', { docs: [twin, { ...twin }], indexes: [] }]]);

    const { writes, outcome, log } = await migrate(world, false);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
    expect(log).toContain('ContactAlias_ownerId_targetUserId_key : BLOQUÉ');
  });

  it.each([
    ['partiel', { partialFilterExpression: { state: 'ACTIVE' } }],
    ['sparse', { sparse: true }],
  ])('un unique de même clé mais %s n’est pas l’unique de Prisma : bloqué, jamais compté présent', async (_label, options) => {
    const world: World = new Map([
      ['KernelVault', { docs: [], indexes: [{ name: 'userId_1', key: { userId: 1 }, unique: true, ...options }] }],
    ]);

    const { writes, outcome, log } = await migrate(world, true);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
    expect(log).toContain('KernelVault_userId_key : BLOQUÉ');
  });

  it('le nom de Prisma déjà porté par une AUTRE clé : bloqué avant d’écrire', async () => {
    const world: World = new Map([
      ['KernelVault', { docs: [], indexes: [{ name: 'KernelVault_userId_key', key: { userId: -1 }, unique: true }] }],
    ]);

    const { writes, outcome } = await migrate(world, true);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
  });

  it('un champ null et un champ absent sont le même doublon pour un unique : refusé', async () => {
    const world: World = new Map([
      [
        'FriendSuggestion',
        { docs: [{ userId: 'a', suggestedUserId: 'b', day: null }, { userId: 'a', suggestedUserId: 'b' }], indexes: [] },
      ],
    ]);

    const { writes, outcome } = await migrate(world, true);

    expect(outcome).toBeInstanceOf(Error);
    expect(writes).toEqual([]);
  });
});
