/**
 * Un monde en mémoire pour le résumé quotidien : des comptes, leurs notifications, et ce qui part par e-mail.
 *
 * Les lectures APPLIQUENT le `where` reçu et la fusion de l'état de livraison se joue comme chez MongoDB
 * (`$mergeObjects` ignore un état nul ou absent) : c'est l'état final des lignes que les témoins lisent.
 */
import { jest } from '@jest/globals';
import { NotificationDigestJob } from '../../jobs/notification-digest';
import { matchesNotificationWhere } from './notification-where';

type Delivery = Record<string, unknown> | null;
export type DigestRow = { id: string; userId: string; type: string; isRead: boolean; expiresAt: Date | null; createdAt: Date; context: unknown; delivery: Delivery };
type FindRows = { where?: Record<string, unknown>; take?: number; skip?: number; cursor?: { id: string } };
type Merge = { updates: Array<{ q: { _id: { $in: Array<{ $oid: string }> } }; u: Array<{ $set: { delivery: { $mergeObjects: [string, { $literal: Record<string, unknown> }] } } }> }> };

/** Ce qu'une fusion de l'état de livraison a écrit : sur quelles lignes, par-dessus quoi, et quels champs. */
export const mergesOf = (run: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }) =>
  run.mock.calls.flatMap(([command]) => (command as Merge).updates.map(({ q, u }) => {
    const [onto, { $literal: patch }] = u[0]!.$set.delivery.$mergeObjects;
    return { ids: q._id.$in.map(({ $oid }) => $oid), onto, patch };
  }));

export type SentDigest = { readonly to: string; readonly unreadCount: number; readonly magicUrl: string };
export type SendOutcome = { success: boolean; error?: string };

const byNewest = (a: DigestRow, b: DigestRow): number => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);

export const digestStore = (entries = new Map<string, string>()) => ({
  entries,
  setnxStrict: jest.fn(async (key: string, value: string, _ttl: number) => {
    if (entries.has(key)) return false;
    entries.set(key, value);
    return true;
  }),
  set: jest.fn(async (key: string, value: string, _ttl?: number) => void entries.set(key, value)),
  del: jest.fn(async (key: string) => void entries.delete(key)),
});

export type DigestStore = ReturnType<typeof digestStore>;

export function digestWorld(options: { readonly accounts: readonly string[]; readonly store?: DigestStore }) {
  const rows: DigestRow[] = [];
  const sent: SentDigest[] = [];
  const store = options.store ?? digestStore();
  const accounts = [...options.accounts].sort();
  const hooks: { send: (mail: SentDigest) => Promise<SendOutcome> | SendOutcome } = { send: () => ({ success: true }) };

  const notify = (userId: string, fields: Partial<DigestRow> = {}): DigestRow => {
    const n = rows.length + 1;
    const row: DigestRow = {
      id: `n${String(n).padStart(5, '0')}`, userId, type: 'new_message', isRead: false, expiresAt: null, createdAt: new Date(1_700_000_000_000 + n * 1_000),
      context: { conversationId: `conv-${n}` }, delivery: { emailSent: false, pushSent: false }, ...fields,
    };
    rows.push(row);
    return row;
  };

  const prisma = {
    user: {
      findMany: jest.fn(async ({ where, take }: { where: { id?: { gt: string } }; take: number }) =>
        accounts.filter((id) => where.id === undefined || id > where.id.gt).slice(0, take).map((id) => ({ id }))),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ email: `${where.id}@example.org`, displayName: null, username: where.id, isActive: true, systemLanguage: 'fr' })),
    },
    userPreferences: { findFirst: jest.fn(async (_args: unknown) => null) },
    notification: {
      findMany: jest.fn(async ({ where, take, skip = 0, cursor }: FindRows) => {
        const matching = rows.filter((row) => matchesNotificationWhere(row, where)).sort(byNewest);
        const from = cursor === undefined ? 0 : matching.findIndex((row) => row.id === cursor.id) + skip;
        return matching.slice(from, take === undefined ? undefined : from + take).map((row) => ({ ...row }));
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { delivery: Delivery } }) => Object.assign(rows.find((row) => row.id === where.id)!, data)),
    },
    $runCommandRaw: jest.fn(async (command: unknown) => {
      for (const { ids, patch } of mergesOf({ mock: { calls: [[command]] } })) {
        for (const row of rows.filter(({ id }) => ids.includes(id))) row.delivery = { ...(row.delivery ?? {}), ...patch };
      }
      return { ok: 1 };
    }),
  };
  const emailService = {
    sendNotificationDigestEmail: jest.fn(async (mail: SentDigest) => {
      sent.push(mail);
      return hooks.send(mail);
    }),
  };
  const magicLinkService = { issueLoginTokenForUser: jest.fn(async () => 'JETON') };
  const job = () => new NotificationDigestJob(prisma as never, emailService as never, magicLinkService as never, store as never);

  return { rows, sent, store, hooks, prisma, notify, job, sentTo: () => sent.map(({ to }) => to.split('@')[0]) };
}
