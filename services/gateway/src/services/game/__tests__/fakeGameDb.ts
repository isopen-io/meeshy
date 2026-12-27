/**
 * Un faux client Prisma EN MÉMOIRE pour les tests du jeu : il ne reproduit que
 * ce que les services du jeu lisent et écrivent, mais il reproduit CE QUE
 * MONGODB FAIT — un champ absent se relit null mais ne matche PAS `{ f: null }`
 * (seul `isSet: false` l'atteint), seuls les `@default` du schéma sont posés à la
 * création, un index unique rejette avec
 * `P2002`, une transaction s'annule en bloc, et **une négation n'apparie pas une
 * ligne dont la clé est ABSENTE** (la loi partagée `matchesNegation`).
 *
 * Un faux qui traiterait l'absence comme un zéro ferait passer pour correct le
 * code qui incrémente une colonne (leçon #6428). Cette ligne-ci disait
 * « `NOT`/absence ne s'inventent pas » alors que le `NOT` du faux était une
 * négation logique, donc l'inverse du connecteur sur une clé absente : la
 * réparation est #23627, et la phrase se lit maintenant sur le code qui la tient.
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { evaluateExpression, findAndModifyLikeMongo, type FindAndModifyCommand } from '../../engagement/__tests__/mongoLikeCounters';
import { matchesNegation } from '../../../__tests__/helpers/mongo-where';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

let sequence = 0;
const nextId = (): string => (++sequence).toString(16).padStart(24, '0');

export const uniqueViolation = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
export const writeConflict = () => Object.assign(new Error('write conflict'), { code: 'P2034' });

const isOperator = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !(value instanceof Date) && !Array.isArray(value);

const matchField = (actual: unknown, expected: unknown): boolean => {
  if (!isOperator(expected)) {
    // Prisma sur MongoDB : `{ f: null }` ne matche QUE le champ PRÉSENT à null,
    // jamais le champ ABSENT (leçon 318) — seul `isSet: false` l'atteint.
    if (expected === null) return actual === null;
    return actual instanceof Date && expected instanceof Date ? actual.getTime() === expected.getTime() : actual === expected;
  }
  return Object.entries(expected).every(([op, value]) => {
    if (op === 'in') return (value as unknown[]).includes(actual);
    if (op === 'gte') return typeof actual === 'number' ? actual >= (value as number) : actual instanceof Date ? actual >= (value as Date) : typeof actual === 'string' && actual >= (value as string);
    if (op === 'lt') return typeof actual === 'number' ? actual < (value as number) : actual instanceof Date ? actual < (value as Date) : typeof actual === 'string' && actual < (value as string);
    if (op === 'lte') return typeof actual === 'number' ? actual <= (value as number) : actual instanceof Date && actual <= (value as Date);
    if (op === 'notIn') return !(value as unknown[]).includes(actual);
    // Prisma sur MongoDB traduit `startsWith` en regex `^<valeur>` SANS l'échapper (mesuré sur mongod 8 + Prisma
    // 6.19, #11467) : un `|` y devient une alternative qui matche tout. Le faux rend la même chose que la base.
    if (op === 'startsWith') return typeof actual === 'string' && new RegExp(`^${value as string}`).test(actual);
    if (op === 'gt') return typeof actual === 'number' ? actual > (value as number) : actual instanceof Date ? actual > (value as Date) : typeof actual === 'string' && actual > (value as string);
    if (op === 'not') return value === null ? actual !== null && actual !== undefined : !matchField(actual, value);
    if (op === 'has') return Array.isArray(actual) && actual.includes(value);
    if (op === 'equals') return Array.isArray(value) ? Array.isArray(actual) && actual.length === value.length && actual.every((item, i) => item === value[i]) : matchField(actual, value);
    if (op === 'isSet') return (actual !== undefined) === value;
    throw new Error(`opérateur non reproduit par le faux : ${op}`);
  });
};

/**
 * **Toute négation exige la clé PRÉSENTE**, et le faux le reproduit depuis #23627
 * — par la loi PARTAGÉE `matchesNegation` (`__tests__/helpers/mongo-where.ts`)
 * depuis #23682, pour qu'il n'y ait plus de copie à faire dériver.
 *
 * `!matches(...)` était une négation LOGIQUE : sur une ligne SANS la clé,
 * `{ claimedSteps: { has: 3 } }` est faux, donc la négation rendait VRAI et la
 * ligne appariait — l'INVERSE de ce que fait le connecteur, qui reproduit la
 * logique trivaluée de SQL où l'absence est l'inconnu (mesuré contre `mongo:8`
 * avec le vrai client Prisma, #8309 ; loi partagée dans
 * `__tests__/helpers/mongo-where.ts` § `matchesNegation`).
 *
 * L'en-tête de ce fichier annonçait pourtant « `NOT`/absence ne s'inventent
 * pas » : c'est la forme d'affirmation que ce dépôt vérifie au lieu de la lire
 * (§ « un témoin qui ne peut pas tomber »). Le faux rendait VERT le seul chemin
 * du jeu que cette sémantique décide — la réclamation d'une étape de saison, qui
 * perdait sa récompense pour toujours sur une saison écrite avant la colonne.
 */
const matches = (row: Row, where: Where): boolean =>
  Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Where[]).some((clause) => matches(row, clause));
    if (key === 'AND') return (expected as Where[]).every((clause) => matches(row, clause));
    if (key === 'NOT') return matchesNegation(row, expected, matches);
    return matchField(row[key], expected);
  });

const applyData = (row: Row, data: Record<string, unknown>): void => {
  for (const [key, value] of Object.entries(data)) {
    if (isOperator(value) && ('increment' in value || 'decrement' in value || 'push' in value)) {
      if ('push' in value) {
        const current = Array.isArray(row[key]) ? (row[key] as unknown[]) : [];
        row[key] = [...current, ...(Array.isArray(value.push) ? value.push : [value.push])];
        continue;
      }
      const before = row[key];
      if (typeof before !== 'number') {
        row[key] = null;
        continue;
      }
      row[key] = before + ((value.increment as number | undefined) ?? 0) - ((value.decrement as number | undefined) ?? 0);
      continue;
    }
    // Mongo n'a pas de BigInt : une colonne `long` écrite par Prisma se relit en nombre par les commandes brutes
    // (`$add`, `$max`) — le faux range donc un BigInt en nombre, comme la base le rend à la couche brute.
    row[key] = typeof value === 'bigint' ? Number(value) : value;
  }
};

const project = (row: Row | undefined, select?: Record<string, boolean>): Row | null => {
  if (!row) return null;
  if (!select) return { ...row };
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) if (select[key]) out[key] = row[key] ?? null;
  return out as Row;
};

type ModelOptions = {
  readonly uniques?: readonly (readonly string[])[];
  readonly defaults?: () => Record<string, unknown>;
  /** Les champs optionnels du schéma : ABSENTS en base, relus `null` par Prisma. */
  readonly optional?: readonly string[];
  /** Les champs REQUIS à `@default` : absents d'un document ancien, relus à ce défaut, jamais appariés à lui par un filtre. */
  readonly required?: Readonly<Record<string, unknown>>;
};

class Model {
  rows: Row[] = [];
  constructor(private readonly options: ModelOptions = {}) {}

  private assertUnique(candidate: Row, ignore?: Row): void {
    for (const keys of this.options.uniques ?? []) {
      const clash = this.rows.some(
        (row) => row !== ignore && keys.every((key) => row[key] !== undefined && row[key] === candidate[key]),
      );
      if (clash) throw uniqueViolation();
    }
  }

  private find(where: Where): Row | undefined {
    return this.rows.find((row) => matches(row, where));
  }

  private read(row: Row | undefined, select?: Record<string, boolean>): Row | null {
    if (!row) return null;
    const served = { ...this.options.required, ...row };
    if (select) return project(served, select);
    const absent = (this.options.optional ?? []).filter((key) => row[key] === undefined);
    return { ...Object.fromEntries(absent.map((key) => [key, null])), ...project(served) } as Row;
  }

  async create(args: { data: Record<string, unknown>; select?: Record<string, boolean> }) {
    const row: Row = { id: nextId(), createdAt: new Date(), ...(this.options.defaults?.() ?? {}), ...args.data };
    this.assertUnique(row);
    this.rows.push(row);
    return project(row, args.select);
  }

  async createMany(args: { data: readonly Record<string, unknown>[] }) {
    for (const data of args.data) await this.create({ data });
    return { count: args.data.length };
  }

  async findUnique(args: { where: Where; select?: Record<string, boolean> }) {
    return this.read(this.find(args.where), args.select);
  }

  async findFirst(args: { where?: Where; select?: Record<string, boolean> }) {
    return this.read(this.rows.find((row) => matches(row, args.where ?? {})), args.select);
  }

  async findMany(
    args: { where?: Where; select?: Record<string, boolean>; orderBy?: Record<string, 'asc' | 'desc'> | readonly Record<string, 'asc' | 'desc'>[]; take?: number } = {},
  ) {
    const found = this.rows.filter((row) => matches(row, args.where ?? {}));
    // Prisma lit un tableau de clés de tri dans l'ordre : la suivante ne départage que les égalités de la précédente.
    const keys = (args.orderBy === undefined ? [] : Array.isArray(args.orderBy) ? args.orderBy : [args.orderBy]).flatMap((clause) => Object.entries(clause));
    const rank = (value: unknown): number | string => (value instanceof Date ? value.getTime() : (value as number | string));
    const compare = (a: Row, b: Row): number => {
      for (const [field, dir] of keys) {
        const left = rank(a[field]);
        const right = rank(b[field]);
        if (left !== right) return (left < right ? -1 : 1) * (dir === 'asc' ? 1 : -1);
      }
      return 0;
    };
    const sorted = keys.length === 0 ? found : [...found].sort(compare);
    return sorted.slice(0, args.take ?? sorted.length).map((row) => this.read(row, args.select));
  }

  async count(args: { where?: Where; take?: number } = {}) {
    const found = this.rows.filter((row) => matches(row, args.where ?? {})).length;
    return args.take === undefined ? found : Math.min(args.take, found);
  }

  async update(args: { where: Where; data: Record<string, unknown>; select?: Record<string, boolean> }) {
    const row = this.find(args.where);
    if (!row) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
    const copy = { ...row };
    applyData(copy, args.data);
    this.assertUnique(copy, row);
    Object.assign(row, copy);
    return project(row, args.select);
  }

  async updateMany(args: { where?: Where; data: Record<string, unknown> }) {
    const targets = this.rows.filter((row) => matches(row, args.where ?? {}));
    for (const row of targets) applyData(row, args.data);
    return { count: targets.length };
  }

  async upsert(args: { where: Where; create: Record<string, unknown>; update: Record<string, unknown>; select?: Record<string, boolean> }) {
    const row = this.find(args.where);
    if (row) return this.update({ where: args.where, data: args.update, ...(args.select ? { select: args.select } : {}) });
    return this.create({ data: args.create, ...(args.select ? { select: args.select } : {}) });
  }

  async delete(args: { where: Where }) {
    const row = this.find(args.where);
    if (!row) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
    this.rows = this.rows.filter((r) => r !== row);
    return { ...row };
  }

  async deleteMany(args: { where?: Where } = {}) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !matches(row, args.where ?? {}));
    return { count: before - this.rows.length };
  }

  async aggregate(args: { where?: Where; _sum?: Record<string, boolean> }) {
    const found = this.rows.filter((row) => matches(row, args.where ?? {}));
    const field = Object.keys(args._sum ?? {})[0];
    return { _sum: { [field ?? 'x']: found.length === 0 || !field ? null : found.reduce((s, r) => s + (r[field] as number), 0) } };
  }

  async groupBy(args: {
    by: string[];
    where?: Where;
    _count?: { _all?: boolean };
    _sum?: Record<string, boolean>;
    having?: Record<string, { _sum?: { gte?: number } }>;
  }) {
    const found = this.rows.filter((row) => matches(row, args.where ?? {}));
    const groups = new Map<string, Row[]>();
    for (const row of found) {
      const key = args.by.map((field) => String(row[field])).join('|');
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()]
      .map((rows) => ({
        ...Object.fromEntries(args.by.map((field) => [field, rows[0]![field]])),
        _count: { _all: rows.length },
        _sum: Object.fromEntries(Object.keys(args._sum ?? {}).map((field) => [field, rows.reduce((s, r) => s + (r[field] as number), 0)])),
      }))
      .filter((group) =>
        Object.entries(args.having ?? {}).every(([field, rule]) => rule._sum?.gte === undefined || (group._sum[field] ?? 0) >= rule._sum.gte),
      );
  }

  snapshot(): Row[] {
    return this.rows.map((row) => ({ ...row }));
  }

  restore(rows: Row[]): void {
    this.rows = rows.map((row) => ({ ...row }));
  }
}

/** Les clés composées de Prisma (`userId_requestId`) se lisent comme leurs champs. */
const flattenCompound = (model: Model): Model => {
  const proto = model as unknown as Record<string, (args: { where?: Where }) => unknown>;
  for (const method of ['findUnique', 'update', 'upsert', 'delete'] as const) {
    const original = proto[method]!.bind(model);
    proto[method] = (args: { where?: Where }) => {
      const where: Where = {};
      for (const [key, value] of Object.entries(args.where ?? {})) {
        if (key.includes('_') && isOperator(value)) Object.assign(where, value);
        else where[key] = value;
      }
      return original({ ...args, where });
    };
  }
  return model;
};

export type FakeGameDb = {
  readonly prisma: PrismaClient;
  readonly user: Model;
  readonly gloryLedger: Model;
  readonly meeshLedger: Model;
  readonly dailyMission: Model;
  readonly gameDay: Model;
  readonly engagementCounter: Model;
  readonly engagementQuota: Model;
  readonly engagementMilestone: Model;
  readonly participant: Model;
  readonly message: Model;
  readonly conversationEngagement: Model;
  readonly engagementConversationCredit: Model;
  readonly engagementSignatureCredit: Model;
  readonly engagementPostPoints: Model;
  readonly gameProfile: Model;
  readonly leaguePseudonym: Model;
  readonly leagueGroupWeek: Model;
  readonly leagueMembership: Model;
  readonly gameWeekPoints: Model;
  /** Le seau quotidien des étincelles (#20619) : un document par jour UTC, aucun compte. */
  readonly gameSparksDay: Model;
  readonly gameDuo: Model;
  readonly gameDuoSlot: Model;
  /** Le défi de groupe de la semaine (#21062) : un par conversation et par semaine. */
  readonly gameGroupChallenge: Model;
  /** La part de chaque membre au défi de la semaine (#21145) : un nombre, sans heure. */
  readonly gameGroupChallengePart: Model;
  readonly gameSeason: Model;
  readonly gameTrophy: Model;
  readonly atlasStamp: Model;
  readonly achievementRarityStat: Model;
  readonly friendRequest: Model;
  /** Le lien de proximité (#13927) : `friendship.ts` le lit avant le repli sur la demande acceptée. */
  readonly userRelation: Model;
  readonly userPreferences: Model;
  readonly notification: Model;
  readonly conversation: Model;
  readonly affiliateVisitSession: Model;
  readonly communityMember: Model;
  readonly mythicSeat: Model;
  readonly mythicEdition: Model;
  readonly gamePhotoMoment: Model;
  readonly userStickerPack: Model;
  readonly engagementActStreak: Model;
  /** Les jetons push du compte : qui peut recevoir un type neuf (#10267, `push-type-routing.ts`). */
  readonly pushToken: Model;
};

export function fakeGameDb(): FakeGameDb {
  const user = withBlockRawRead(flattenCompound(new Model({ required: { currentStreakDays: 0, longestStreakDays: 0 } })));
  const gloryLedger = flattenCompound(new Model({ uniques: [['userId', 'requestId']] }));
  const meeshLedger = flattenCompound(new Model({ uniques: [['userId', 'requestId']] }));
  const dailyMission = flattenCompound(new Model({ uniques: [['userId', 'dayKey', 'slot']], defaults: () => ({ progress: 0, seen: [], prism: false, glory: 0 }), optional: ['completedAt', 'paidPoints', 'rerolledAt', 'startsAt', 'endsAt', 'notifiedAt'] }));
  const gameDay = flattenCompound(new Model({ uniques: [['userId', 'dayKey']], defaults: () => ({ rerollCount: 0 }), optional: ['chestClaimedAt', 'chestPoints', 'chestFragment', 'chestFreeze', 'chestGlory', 'chestBonus', 'chestBonusPoints', 'chestMintBase'] }));
  const engagementCounter = flattenCompound(new Model({ uniques: [['userId', 'axisKey']] }));
  const engagementQuota = flattenCompound(new Model({ uniques: [['userId', 'operationKey', 'bucket']] }));
  const engagementMilestone = flattenCompound(new Model({ uniques: [['userId', 'milestoneType', 'milestoneKey']] }));
  const participant = new Model();
  const message = new Model();
  const conversationEngagement = flattenCompound(new Model({ uniques: [['userId', 'conversationId']] }));
  const engagementConversationCredit = flattenCompound(new Model({ uniques: [['userId', 'axisKey', 'conversationId']] }));
  const engagementSignatureCredit = flattenCompound(new Model({ uniques: [['userId', 'axisKey', 'signature']] }));
  const engagementPostPoints = flattenCompound(new Model({ uniques: [['userId', 'postId']] }));
  const gameProfile = flattenCompound(new Model({ uniques: [['userId']] }));
  const leaguePseudonym = flattenCompound(new Model({ uniques: [['userId'], ['pseudonymKey']] }));
  const leagueGroupWeek = flattenCompound(new Model({ uniques: [['groupId']], optional: ['snapshotDay', 'snapshot', 'settledAt'] }));
  const leagueMembership = flattenCompound(
    new Model({ uniques: [['userId', 'weekKey']], optional: ['finalRank', 'finalPoints', 'zone', 'cup', 'settledAt'] }),
  );
  const gameWeekPoints = flattenCompound(new Model({ uniques: [['userId', 'weekKey', 'dayKey']], defaults: () => ({ points: 0 }) }));
  const gameSparksDay = flattenCompound(new Model({ uniques: [['day']], defaults: () => ({ sparks: 0, earners: 0 }) }));
  const gameDuo = flattenCompound(
    new Model({
      defaults: () => ({ inviterProgress: 0, inviteeProgress: 0 }),
      optional: ['acceptedAt', 'endedAt', 'inviterPaidAt', 'inviteePaidAt', 'templateKey', 'signal', 'prism', 'partTarget', 'commonTarget'],
    }),
  );
  const gameDuoSlot = flattenCompound(new Model({ uniques: [['userId', 'weekKey']] }));
  const gameGroupChallenge = flattenCompound(new Model({ uniques: [['conversationId', 'weekKey']] }));
  const gameGroupChallengePart = flattenCompound(new Model({ uniques: [['challengeId', 'userId']] }));
  const gameSeason = flattenCompound(
    new Model({ uniques: [['userId', 'number']], defaults: () => ({ stars: 0, claimedSteps: [] }), optional: ['sealOwnedAt', 'settledAt'] }),
  );
  const gameTrophy = flattenCompound(new Model({ uniques: [['userId', 'key']] }));
  const atlasStamp = flattenCompound(new Model({ uniques: [['userId', 'language']], optional: ['sentAt', 'receivedAt', 'stampedOn'] }));
  const achievementRarityStat = flattenCompound(new Model({ uniques: [['milestoneKey']] }));
  const friendRequest = new Model();
  const userRelation = flattenCompound(new Model({ uniques: [['userLowId', 'userHighId']] }));
  const userPreferences = new Model();
  const notification = new Model();
  const conversation = new Model();
  const affiliateVisitSession = flattenCompound(new Model({ uniques: [['sessionKey']] }));
  const communityMember = new Model();
  // `_id` dérivé du numéro (`mythicSeatId`, `mythicEditionId`) : l'index `_id` existe toujours, d'où l'unique sur `id`.
  const mythicSeat = flattenCompound(new Model({ uniques: [['id'], ['number'], ['userId'], ['edition']] }));
  const mythicEdition = flattenCompound(new Model({ uniques: [['id'], ['edition']] }));
  // `_id` dérivé de (userId, stepId) (`photoMomentId`), plus l'unique posé par la migration du registre.
  const gamePhotoMoment = flattenCompound(new Model({ uniques: [['id'], ['userId', 'stepId']], optional: ['detectedAt', 'presentedAt', 'notifiedAt', 'keptAt'] }));
  const userStickerPack = flattenCompound(new Model({ uniques: [['userId', 'packSlug']], optional: ['installedAt'] }));
  // La série de chaque acte (#10389).
  const engagementActStreak = flattenCompound(new Model({ uniques: [['userId', 'act']] }));
  // Le calendrier des saisons servi (#10016) : vide, la loi rend la constante.
  const gameSeasonDefinition = flattenCompound(new Model({ uniques: [['number'], ['revision']] }));
  const pushToken = new Model();
  const models = {
    user,
    gloryLedger,
    meeshLedger,
    dailyMission,
    gameDay,
    engagementCounter,
    engagementQuota,
    engagementMilestone,
    participant,
    message,
    conversationEngagement,
    engagementConversationCredit,
    engagementSignatureCredit,
    engagementPostPoints,
    gameProfile,
    leaguePseudonym,
    leagueGroupWeek,
    leagueMembership,
    gameWeekPoints,
    gameSparksDay,
    gameDuo,
    gameDuoSlot,
    gameGroupChallenge,
    gameGroupChallengePart,
    gameSeason,
    gameTrophy,
    atlasStamp,
    achievementRarityStat,
    friendRequest,
    userRelation,
    userPreferences,
    notification,
    conversation,
    affiliateVisitSession,
    communityMember,
    mythicSeat,
    mythicEdition,
    gamePhotoMoment,
    userStickerPack,
    gameSeasonDefinition,
    engagementActStreak,
    pushToken,
  };

  /**
   * Les commandes brutes que les services émettent : le score (`User`) et le
   * compteur (`EngagementCounter`, #10541), évaluées comme MongoDB les évalue —
   * `$add` sur un champ absent ou `null` rend `null` (`mongoLikeCounters.ts`).
   */
  const $runCommandRaw = async (command: FindAndModifyCommand) => {
    if (command.findAndModify === 'EngagementCounter') {
      return findAndModifyLikeMongo(engagementCounter.rows, command, (fields) => ({ id: nextId(), ...fields }));
    }
    const row = user.rows.find((r) => r.id === (command.query._id as { $oid: string }).$oid);
    if (!row) return { ok: 1, value: null };
    for (const [key, expression] of Object.entries(command.update[0]!.$set)) {
      row[key] = evaluateExpression(expression, row);
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(command.fields ?? {})) out[key] = row[key] ?? null;
    return { ok: 1, value: out };
  };

  const client = { ...models, $runCommandRaw };
  // Les transactions se SÉRIALISENT : Mongo n'en laisse pas deux écrire le même
  // document, la perdante est annulée seule. Sans verrou, l'annulation d'une
  // transaction (restauration de son instantané) effacerait l'écriture d'une
  // autre qui s'est entrelacée — un défaut du faux, pas du code testé.
  let tail: Promise<unknown> = Promise.resolve();
  const $transaction = async <T>(work: (tx: typeof client) => Promise<T>): Promise<T> => {
    const run = async (): Promise<T> => {
      const saved = Object.entries(models).map(([name, model]) => [name, model.snapshot()] as const);
      try {
        return await work(client);
      } catch (error) {
        for (const [name, rows] of saved) models[name as keyof typeof models].restore(rows);
        throw error;
      }
    };
    const result = tail.then(run, run);
    tail = result.catch(() => undefined);
    return result;
  };
  const prisma = { ...client, $transaction } as unknown as PrismaClient;
  return { prisma, ...models };
}

export const USER = '68a000000000000000000001';
export const OTHER = '68a000000000000000000002';

/** Un compte tel qu'un test le pose — jamais plus que ce qu'il dit. */
/**
 * Le Rêve du jour d'un compte, entier et en attente d'un geste que le témoin ne fait pas (#17370 : sous le niveau
 * 5, le premier Rêve d'un acte se tire au premier geste et paie sur son axe). Pour un témoin qui mesure un crédit
 * de geste à l'exclusion de toute récompense d'acte.
 */
export const dreamAwaitingAnotherGesture = (db: FakeGameDb, userId: string = USER, dayKey: string = new Date().toISOString().slice(0, 10)): void => {
  db.dailyMission.rows.push({
    id: `dream-elsewhere-${userId}`, userId, dayKey, slot: 0, templateKey: 'send-voice', difficulty: 'easy',
    signal: 'axis:content.audio_message', prism: false, target: 2, progress: 0, reward: 40, glory: 0, seen: [],
    completedAt: null, paidPoints: null, rerolledAt: null,
  });
};

export const seedUser = (db: FakeGameDb, fields: Record<string, unknown> = {}, id = USER): Row => {
  const row: Row = { id, timezone: 'UTC', createdAt: new Date('2026-01-01T00:00:00Z'), blockedUserIds: [], guideSeen: [], ...fields };
  db.user.rows.push(row);
  return row;
};

/** Un lien de cercle entre deux comptes, à un niveau accordé par les DEUX (la loi lit le minimum). */
export const relateAt = (db: FakeGameDb, a: string, b: string, level: string): void => {
  const [userLowId, userHighId] = a < b ? [a, b] : [b, a];
  db.userRelation.rows.push({ id: `rel-${userLowId}-${userHighId}`, userLowId, userHighId, grantedByLow: level, grantedByHigh: level, transitions: [], updatedAt: new Date('2026-10-01T00:00:00Z') });
};
