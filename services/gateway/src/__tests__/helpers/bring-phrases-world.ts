/** La conversation privée d'un Bring en mémoire (#26042, #26050) : ce qui s'écrit, se diffuse et se notifie. */
import type { BringSpokenPhrase } from '../../services/bring/bringService';
import type { BringPhraseDeps, WrittenBringMessage } from '../../services/bring/bringPhrases';
import { memCache } from './bring-world';
import { AUTRE, MOI } from './relation-app';

export const BRING = '0123456789abcdef01234567';
export const T0 = new Date('2026-12-23T10:00:00.000Z');
export const CONV = 'conv-1';
export type Row = Record<string, unknown>;
type Conversation = { id: string; encryptionMode: string | null; closedAt?: Date | null; encryptionEnabledAt?: Date | null };
export type Monde = { conversation?: Conversation | null; blind?: Conversation; langs?: Record<string, string>; member?: boolean; failWrite?: unknown; failLookup?: boolean; creators?: readonly string[]; allowed?: () => Promise<boolean>; preview?: boolean; modeAfterWrite?: string; noKey?: boolean; cache?: ReturnType<typeof memCache> };

export const sent = (extra: Partial<BringSpokenPhrase> = {}) => ({ bringId: BRING, direction: 'sent', phrase: 'need_help', fromUserId: MOI, toUserId: AUTRE, ...extra }) as BringSpokenPhrase;
export const reply = (phrase: string) => ({ bringId: BRING, direction: 'reply', phrase, fromUserId: MOI, toUserId: AUTRE }) as BringSpokenPhrase;

export function monde(opts: Monde = {}) {
  const born: Conversation[] = [];
  const removed: unknown[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const rows: Row[] = [];
  const broadcasts: Row[] = [];
  const delivered: Array<{ message: Row; recipients: unknown }> = [];
  const notes: Row[] = [];
  const reports: string[] = [];
  const effects: WrittenBringMessage[] = [];
  const created: unknown[] = [];
  const clocks: Row[] = [];
  const started: Row[] = [];
  const own: Row[] = [];
  const readable = opts.conversation === undefined ? { id: CONV, encryptionMode: 'server' } : opts.conversation;
  const shared = () => [opts.blind, readable ?? born[0]].flatMap((one) => (one ? [String(one.id)] : opts.failLookup ? [CONV] : []));
  const deps: BringPhraseDeps = {
    prisma: {
      user: { findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id, username: where.id === MOI ? 'awa' : 'mina', displayName: where.id === MOI ? 'Awa' : 'Mina', avatar: null,
        systemLanguage: opts.langs?.[where.id] ?? 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
      }) },
      conversation: {
        findMany: async () => shared().map((id) => ({ id })),
        findFirst: async ({ where }: { where: { AND: unknown[] } }) => {
          if (opts.failLookup) throw new Error('db');
          const row = where.AND.length === 4 ? opts.blind : opts.blind ?? readable ?? born[0];
          return row ? { lastMessageAt: T0, lastActivityAt: null, isActive: true, closedAt: null, ...row } : null;
        },
        findUnique: async ({ where }: { where: { id: string } }) => ({
          deletedAt: null, encryptionEnabledAt: null, serverEncryptionKeyId: null, ...(where.id === opts.blind?.id ? opts.blind : readable ?? born[0]),
          ...(rows.length > 0 && opts.modeAfterWrite ? { encryptionMode: opts.modeAfterWrite } : {}),
        }),
        count: async () => 0,
        update: async (args: Row) => { clocks.push(args); return {}; },
        updateMany: async (args: Row) => { started.push(args); return { count: 1 }; },
      },
      participant: {
        findFirst: async ({ where }: { where: { userId: string } }) => (opts.member === false ? null : { id: `p-${where.userId}`, userId: where.userId }),
        // Deux questions : les conversations d'une personne (`userId`), et les créateurs d'une conversation.
        findMany: async ({ where }: { where: { userId?: string } }) =>
          (where.userId === undefined ? (opts.creators ?? []).map((id) => ({ id: `p-${id}` })) : shared().map((conversationId) => ({ conversationId, role: 'member' }))),
      },
      ownConversationClock: { upsert: async (args: Row) => { own.push(args); return {}; } },
      message: {
        deleteMany: async ({ where }: { where: { id: string } }) => { removed.push(where.id); rows.splice(rows.findIndex((r) => r.id === where.id), 1); return { count: 1 }; },
        create: async ({ data }: { data: Row }) => {
          if (opts.failWrite) throw opts.failWrite;
          if (rows.some((r) => r.clientMessageId === data.clientMessageId)) throw Object.assign(new Error('dup'), { code: 'P2002' });
          const row = { id: `m-${rows.length + 1}`, createdAt: T0, ...data };
          rows.push(row);
          return row;
        },
      },
    } as never,
    notice: {
      broadcast: async (message) => { broadcasts.push(message as Row); },
      deliverTo: async (message, _conversationId, recipients) => { delivered.push({ message: message as Row, recipients }); },
    },
    createConversation: async (pair, birth) => {
      created.push({ ...pair, ...birth });
      await new Promise((resolve) => setImmediate(resolve));
      born.push({ id: 'conv-new', encryptionMode: 'server' });
      return { id: 'conv-new' };
    },
    allowed: opts.allowed ?? (async () => true),
    showsPreview: async () => opts.preview !== false,
    cache: opts.cache ?? memCache(),
    exclusively: (_key, run) => { const turn = queue.then(run); queue = turn.catch(() => undefined); return turn; },
    seal: async ({ content, translations, mode }) => {
      if (opts.noKey) throw new Error('no key');
      return {
        encryptionMode: mode, encryptedContent: `scelle(${content.length})`, encryptionMetadata: { mode },
        translations: Object.fromEntries(Object.entries(translations).map(([lang, t]) => [lang, { ...t, text: 'scelle', isEncrypted: true }])),
      };
    },
    notifications: { createNotification: async (n: Row) => { notes.push(n); return null; } } as never,
    afterWrite: async (written) => { effects.push(written); },
    now: () => T0,
    report: (message) => { reports.push(message); },
  };
  return { deps, removed, rows, broadcasts, delivered, notes, reports, effects, created, clocks, started, own };
}
