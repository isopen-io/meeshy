/**
 * Un double EN MÉMOIRE de `pairInteractionDay` (l'agrégat des cercles, #13932),
 * greffé sur celui du lien (`relationStore`) et sur `user` (âge déclaré, blocages),
 * pour des témoins qui lisent l'ÉTAT obtenu.
 *
 * Ce qu'il honore, et qu'un `mockResolvedValue` ne dit pas :
 * - l'unicité de (paire, jour) : une seconde création rend `P2002` ;
 * - `update` d'une ligne ABSENTE rend `P2025` — c'est ce qui force l'enregistreur
 *   à créer, puis à reprendre quand un autre écrivain a créé entre-temps ;
 * - `{ increment: n }` sur un compteur ;
 * - `racesOnFirstCreate` : un écrivain concurrent crée la ligne JUSTE avant la nôtre.
 * Toute forme dont il ne sait rien JETTE.
 */
import { findManyIn, matchesMongoWhere, type MongoDocument } from './mongo-where';
import { findFirstHonouringWhere, projectDocument } from './find-first-honouring-where';
import { relationStore } from './user-relation-store';

type Row = MongoDocument;

const unsupported = (what: string): never => {
  throw new Error(`double pairInteractionDay: ${what} non supporté`);
};

const dayOf = (row: Row): number => (row.day as Date).getTime();

const COUNTER_COLUMNS = [
  'byLowMessage', 'byLowReaction', 'byLowPostView', 'byLowComment', 'byLowShare',
  'byLowStoryReply', 'byLowMention', 'byLowCall', 'byLowAudio',
  'byHighMessage', 'byHighReaction', 'byHighPostView', 'byHighComment', 'byHighShare',
  'byHighStoryReply', 'byHighMention', 'byHighCall', 'byHighAudio',
] as const;

type SourceFindManyArgs = {
  readonly where?: Row;
  readonly orderBy?: { readonly id: 'asc' };
  readonly take?: number;
  readonly cursor?: { readonly id: string };
  readonly skip?: number;
  readonly select?: Record<string, unknown>;
  readonly include?: Record<string, unknown>;
};

/** `findMany` d'une source du rattrapage : `where`, tri `id` asc, curseur + `skip`, projection. Toute autre forme jette. */
const sourceFindMany = (rows: readonly Row[], label: string) => ({
  findMany: (args: SourceFindManyArgs): Promise<Row[]> => {
    const unknown = Object.keys(args).filter((key) => !['where', 'orderBy', 'take', 'cursor', 'skip', 'select', 'include'].includes(key));
    if (unknown.length > 0) throw new Error(`double ${label}: argument non supporté « ${unknown.join(', ')} »`);
    if (args.orderBy !== undefined && (Object.keys(args.orderBy).length !== 1 || args.orderBy.id !== 'asc')) {
      throw new Error(`double ${label}: orderBy non supporté`);
    }
    if (args.cursor !== undefined && (Object.keys(args.cursor).length !== 1 || typeof args.cursor.id !== 'string')) {
      throw new Error(`double ${label}: curseur non supporté`);
    }
    if ((args.take !== undefined && typeof args.take !== 'number') || (args.skip !== undefined && typeof args.skip !== 'number')) {
      throw new Error(`double ${label}: take/skip non supportés`);
    }
    const ordered = rows.filter((row) => matchesMongoWhere(row, args.where)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    let from = 0;
    if (args.cursor) {
      const index = ordered.findIndex((row) => row.id === args.cursor?.id);
      if (index < 0) throw new Error(`double ${label}: curseur introuvable « ${args.cursor.id} »`);
      from = index + (args.skip ?? 0);
    }
    const page = ordered.slice(from, args.take === undefined ? undefined : from + args.take);
    if (args.select === undefined && args.include === undefined) return Promise.resolve(page.map((row) => ({ ...row })));
    return Promise.resolve(page.map((row) => projectDocument(row, { select: args.select, include: args.include })));
  },
});

export function pairInteractionStore(
  seed: {
    days?: readonly Row[];
    users?: readonly Row[];
    relations?: readonly Row[];
    friendRequests?: readonly Row[];
    notifications?: readonly Row[];
    conversations?: readonly Row[];
    /** `UserPreferences` : { userId, privacy } — le document JSON des réglages. */
    preferences?: readonly Row[];
    messages?: readonly Row[];
    reactions?: readonly Row[];
    postReactions?: readonly Row[];
    commentReactions?: readonly Row[];
    postViews?: readonly Row[];
    postComments?: readonly Row[];
    posts?: readonly Row[];
    callSessions?: readonly Row[];
    callParticipants?: readonly Row[];
    racesOnFirstCreate?: boolean;
    failCreate?: Error;
  } = {},
) {
  const base = relationStore({ relations: seed.relations, friendRequests: seed.friendRequests });
  const state = {
    days: [...(seed.days ?? [])].map((r) => ({ ...r })) as Row[],
    users: [...(seed.users ?? [])].map((r) => ({ ...r })) as Row[],
    notifications: [...(seed.notifications ?? [])].map((r) => ({ ...r })) as Row[],
    conversations: [...(seed.conversations ?? [])].map((r) => ({ ...r })) as Row[],
    preferences: [...(seed.preferences ?? [])].map((r) => ({ ...r })) as Row[],
    messages: [...(seed.messages ?? [])].map((r) => ({ ...r })) as Row[],
    reactions: [...(seed.reactions ?? [])].map((r) => ({ ...r })) as Row[],
    postReactions: [...(seed.postReactions ?? [])].map((r) => ({ ...r })) as Row[],
    commentReactions: [...(seed.commentReactions ?? [])].map((r) => ({ ...r })) as Row[],
    postViews: [...(seed.postViews ?? [])].map((r) => ({ ...r })) as Row[],
    postComments: [...(seed.postComments ?? [])].map((r) => ({ ...r })) as Row[],
    posts: [...(seed.posts ?? [])].map((r) => ({ ...r })) as Row[],
    callSessions: [...(seed.callSessions ?? [])].map((r) => ({ ...r })) as Row[],
    callParticipants: [...(seed.callParticipants ?? [])].map((r) => ({ ...r })) as Row[],
    races: seed.racesOnFirstCreate === true,
    sequence: 0,
  };
  const nextId = (): string => `dd${String(++state.sequence).padStart(22, '0')}`;
  const findKey = (key: { userLowId: string; userHighId: string; day: Date }) =>
    state.days.find((r) => r.userLowId === key.userLowId && r.userHighId === key.userHighId && dayOf(r) === key.day.getTime());

  const pairInteractionDay = {
    update: (args: { where: { userLowId_userHighId_day: { userLowId: string; userHighId: string; day: Date } }; data: Row }): Promise<Row> => {
      const found = findKey(args.where.userLowId_userHighId_day);
      if (!found) return Promise.reject(Object.assign(new Error('pairInteractionDay.update: introuvable'), { code: 'P2025' }));
      Object.entries(args.data).forEach(([column, value]) => {
        const increment = (value as { increment?: unknown } | null)?.increment;
        if (typeof increment !== 'number') return unsupported(`data.${column}`);
        found[column] = ((found[column] as number | undefined) ?? 0) + increment;
      });
      return Promise.resolve({ ...found });
    },
    create: (args: { data: Row }): Promise<Row> => {
      if (seed.failCreate) return Promise.reject(seed.failCreate);
      const { userLowId, userHighId, day } = args.data as { userLowId: string; userHighId: string; day: Date };
      if (state.races) {
        state.races = false;
        state.days.push({ id: nextId(), userLowId, userHighId, day, expiresAt: args.data.expiresAt });
      }
      if (findKey({ userLowId, userHighId, day })) {
        return Promise.reject(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
      }
      const row: Row = { id: nextId(), ...args.data };
      state.days.push(row);
      return Promise.resolve({ ...row });
    },
    findMany: (args: { where?: Row; select?: Record<string, boolean>; take?: number; orderBy?: unknown; cursor?: { id: string }; skip?: number }): Promise<Row[]> => {
      const ordered = state.days.filter((row) => matchesMongoWhere(row, args.where)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const from = args.cursor ? ordered.findIndex((row) => row.id === args.cursor?.id) + (args.skip ?? 0) : 0;
      const page = ordered.slice(from, args.take === undefined ? undefined : from + args.take);
      const keys = args.select ? Object.keys(args.select) : null;
      return Promise.resolve(page.map((row) => (keys ? Object.fromEntries(keys.map((k) => [k, row[k]])) : { ...row })));
    },
    deleteMany: (args: { where?: Row }): Promise<{ count: number }> => {
      const before = state.days.length;
      state.days = state.days.filter((row) => !matchesMongoWhere(row, args.where));
      return Promise.resolve({ count: before - state.days.length });
    },
    /** SET du rattrapage (#14033) : la ligne existante est remplacée, jamais incrémentée ; l'unique (paire, jour) est respectée. */
    upsert: (args: {
      where: { userLowId_userHighId_day: { userLowId: string; userHighId: string; day: Date } };
      create: Row; update: Row;
    }): Promise<Row> => {
      const unknown = Object.keys(args).filter((key) => !['where', 'create', 'update'].includes(key));
      if (unknown.length > 0 || Object.keys(args.where).length !== 1) unsupported(`upsert.${unknown.join(',') || 'where'}`);
      const key = args.where.userLowId_userHighId_day;
      if (typeof key.userLowId !== 'string' || typeof key.userHighId !== 'string' || !(key.day instanceof Date)) unsupported('upsert.where');
      for (const [name, data] of [['update', args.update], ['create', args.create]] as const) {
        const expected = name === 'update' ? [...COUNTER_COLUMNS, 'expiresAt'] : [...COUNTER_COLUMNS, 'userLowId', 'userHighId', 'day', 'expiresAt'];
        if (Object.keys(data).length !== expected.length || expected.some((column) => !(column in data))) unsupported(`upsert.${name}`);
        for (const column of COUNTER_COLUMNS) {
          if (typeof data[column] !== 'number') unsupported(`upsert.${name}.${column}`);
        }
        if (!(data.expiresAt instanceof Date)) unsupported(`upsert.${name}.expiresAt`);
      }
      if (args.create.userLowId !== key.userLowId || args.create.userHighId !== key.userHighId
        || !(args.create.day instanceof Date) || args.create.day.getTime() !== key.day.getTime()) unsupported('upsert.create');
      const found = findKey(key);
      if (found) {
        Object.assign(found, args.update);
        return Promise.resolve({ ...found });
      }
      const row: Row = { id: nextId(), ...args.create };
      state.days.push(row);
      return Promise.resolve({ ...row });
    },
  };

  const user = {
    findFirst: (args?: unknown) => findFirstHonouringWhere(state.users)(args),
    findUnique: (args: { where: { id: string }; select?: Record<string, boolean> }): Promise<Row | null> => {
      const found = state.users.find((row) => row.id === args.where.id);
      if (!found) return Promise.resolve(null);
      const keys = args.select ? Object.keys(args.select) : null;
      return Promise.resolve(keys ? Object.fromEntries(keys.map((k) => [k, found[k]])) : { ...found });
    },
    /** Seul `blockedUserIds: { push }` est honoré : c'est l'écriture du blocage. */
    update: (args: { where: { id: string }; data: Row }): Promise<Row> => {
      const found = state.users.find((row) => row.id === args.where.id);
      const pushed = (args.data.blockedUserIds as { push?: unknown } | undefined)?.push;
      if (!found || typeof pushed !== 'string' || Object.keys(args.data).length !== 1) return unsupported('user.update');
      found.blockedUserIds = [...((found.blockedUserIds as string[] | undefined) ?? []), pushed];
      return Promise.resolve({ ...found });
    },
    findMany: (args: { where?: Row; select?: Record<string, boolean> }): Promise<Row[]> => {
      const keys = args.select ? Object.keys(args.select) : null;
      return Promise.resolve(
        state.users.filter((row) => matchesMongoWhere(row, args.where)).map((row) => (keys ? Object.fromEntries(keys.map((k) => [k, row[k]])) : { ...row })),
      );
    },
  };

  const conversation = {
    findUnique: (args: { where: { id: string }; select?: Record<string, unknown> }): Promise<Row | null> => {
      const found = state.conversations.find((c) => c.id === args.where.id);
      return Promise.resolve(found ? { id: found.id, type: found.type } : null);
    },
  };

  /** Les `participants` d'une conversation du monde : { userId, type, isActive }. */
  const participant = findManyIn(
    state.conversations.flatMap((c) => ((c.participants as Row[] | undefined) ?? []).map((p): Row => ({ isActive: true, ...p, conversationId: c.id }))),
  );

  const userPreferences = {
    findMany: (args: { where?: Row; select?: Record<string, boolean> }): Promise<Row[]> => {
      const keys = args.select ? Object.keys(args.select) : null;
      return Promise.resolve(
        state.preferences.filter((row) => matchesMongoWhere(row, args.where)).map((row) => (keys ? Object.fromEntries(keys.map((k) => [k, row[k]])) : { ...row })),
      );
    },
  };

  return {
    prisma: {
      ...base.prisma, pairInteractionDay, user, conversation, participant, userPreferences,
      message: sourceFindMany(state.messages, 'message'),
      reaction: sourceFindMany(state.reactions, 'reaction'),
      postReaction: sourceFindMany(state.postReactions, 'postReaction'),
      commentReaction: sourceFindMany(state.commentReactions, 'commentReaction'),
      postView: sourceFindMany(state.postViews, 'postView'),
      postComment: sourceFindMany(state.postComments, 'postComment'),
      post: sourceFindMany(state.posts, 'post'),
      callSession: sourceFindMany(state.callSessions, 'callSession'),
      callParticipant: sourceFindMany(state.callParticipants, 'callParticipant'),
    },
    participantReads: participant.calls,
    days: (): readonly Row[] => state.days.map((r) => ({ ...r })),
    relations: base.relations,
  };
}

export type PairInteractionStore = ReturnType<typeof pairInteractionStore>;
