/**
 * Une base en mémoire pour les diffusions d'administration : chaque lecture et
 * chaque écriture APPLIQUE son `where`, son tri et sa page. Un double qui rend
 * une page toute faite ne peut montrer ni un destinataire sauté, ni une
 * réservation prise deux fois.
 */
import { withRawBroadcastWrites } from './broadcast-raw-writes';
import { matchesMongoWhere, type MongoDocument } from './mongo-where';

export const DAY_MS = 86_400_000;
export const BROADCAST_ID = '6777000000000000000067b1';

type Args = { where?: MongoDocument; data?: MongoDocument; skip?: number; take?: number; orderBy?: Record<string, 'asc' | 'desc'> };

const rank = (value: unknown): number | string => (value instanceof Date ? value.getTime() : (value as number | string));

/** Un tour de boucle entre la lecture et l'écriture, comme un aller-retour vers la base. */
const roundTrip = () => new Promise<void>((resolve) => setImmediate(resolve));

function table(rows: MongoDocument[], options: { readonly touch?: boolean } = {}) {
  const found = (args: Args) => rows.filter((row) => matchesMongoWhere(row, args.where));
  const write = (row: MongoDocument, data: MongoDocument) => Object.assign(row, options.touch ? { updatedAt: new Date() } : {}, data);
  return {
    findUnique: async (args: Args) => { await roundTrip(); const row = found(args)[0]; return row ? { ...row } : null; },
    findMany: async (args: Args) => {
      const [[field, way]] = Object.entries(args.orderBy ?? { id: 'asc' as const });
      const sorted = [...found(args)].sort((a, b) => (rank(a[field]) < rank(b[field]) ? -1 : 1) * (way === 'asc' ? 1 : -1));
      const skip = args.skip ?? 0;
      return sorted.slice(skip, skip + (args.take ?? sorted.length)).map((row) => ({ ...row }));
    },
    count: async (args: Args) => found(args).length,
    update: async (args: Args) => {
      const row = found(args)[0];
      if (!row) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
      return { ...write(row, args.data ?? {}) };
    },
    updateMany: async (args: Args) => { const hit = found(args); hit.forEach((row) => write(row, args.data ?? {})); return { count: hit.length }; },
    delete: async (args: Args) => { rows.splice(rows.indexOf(found(args)[0]), 1); return {}; },
    create: async (args: Args) => { rows.push({ ...args.data }); return args.data; },
    groupBy: async () => [],
  };
}

export function sleepingAccount(n: number, over: MongoDocument = {}): MongoDocument {
  const id = n.toString(16).padStart(24, '0');
  return {
    id, email: `a${n}@example.test`, username: `a${n}`, displayName: `A${n}`, systemLanguage: 'fr', isActive: true,
    emailVerifiedAt: new Date(0), createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000), lastActiveAt: new Date(Date.now() - 60 * DAY_MS), ...over,
  };
}

/** Une diffusion vers les comptes inactifs depuis trente jours. */
export function broadcastRow(over: MongoDocument = {}): MongoDocument {
  return {
    id: BROADCAST_ID, name: 'Rentrée', subject: 'Bonjour', body: 'Corps', sourceLanguage: 'fr', targeting: { activityStatus: 'inactive', inactiveDays: 30 },
    status: 'SENDING', totalRecipients: 0, sentCount: 0, failedCount: 0, inAppSentCount: 0, inAppFailedCount: 0,
    createdById: '507f1f77bcf86cd799439099', updatedAt: new Date(), ...over,
  };
}

export function broadcastWorld(input: { readonly accounts?: MongoDocument[]; readonly broadcast?: MongoDocument; readonly preferences?: MongoDocument[]; readonly notifications?: MongoDocument[] } = {}) {
  const accounts = input.accounts ?? [];
  const broadcasts = [input.broadcast ?? broadcastRow()];
  const audits: MongoDocument[] = [];
  const prisma = withRawBroadcastWrites({
    user: table(accounts), adminBroadcast: table(broadcasts, { touch: true }),
    userPreferences: table(input.preferences ?? []), adminAuditLog: table(audits), notification: table(input.notifications ?? []),
  }, () => broadcasts);
  return { prisma, accounts, broadcasts, audits, broadcast: () => broadcasts[0] };
}
