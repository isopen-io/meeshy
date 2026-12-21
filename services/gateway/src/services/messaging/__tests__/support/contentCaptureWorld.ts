/**
 * LE MONDE PARTAGÉ DES TÉMOINS D'AVIS DE CAPTURE (#23480).
 *
 * Extrait de `contentCaptureNotices.test.ts`, qui avait atteint **1 349 lignes**
 * et faisait tomber le cliquet de budget (#4531) dans les DEUX sens — la suite
 * entrait hors budget, et le cumul remontait. Le fichier s'est découpé par
 * RESPONSABILITÉ : ce qui s'annonce et à qui d'un côté, ce que ça COÛTE de
 * l'autre.
 *
 * **Ce préambule est partagé, pas recopié**, et c'est la seule forme admissible :
 * le double Prisma ci-dessous HONORE les filtres qu'il reçoit (conversation,
 * identifiants, `isActive`, `bannedAt`, ligne d'accusés de CE participant), et
 * deux exemplaires jumeaux dériveraient en silence — `services/gateway/CLAUDE.md`
 * § « Un double PARTIEL d'un module perd en silence tout ce que le module GAGNE »
 * en nomme quatre cas mesurés, dont un qui a tenu une propriété de sécurité
 * non gardée pendant des mois.
 *
 * Il ne déclare AUCUN hook Jest : un hook est par FICHIER, donc le nettoyage des
 * limiteurs est une fonction (`releaseLimiters`) que chaque moitié branche.
 *
 * @jest-environment node
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { parseCaptureNotice } from '@meeshy/shared/utils/capture-notice';

import {
  CAPTURE_AFTER_DISPLAY_MAX_MS,
  CAPTURE_REPORT_GRACE_MS,
  MAX_CAPTURE_COUNT,
  MAX_NOTICES_PER_REPORT,
  VIEW_ONCE_CAPTURE_WINDOW_MS,
  captureRateLimitKey,
  recordContentCapture,
  wasOnActorScreen,
  type CaptureNoticeDelivery,
  type ContentCaptureDeps,
} from '../../contentCaptureNotices';
import { CAPTURE_NOTICE_RETENTION_MS } from '../../captureNoticeVisibility';
import { SOCKET_RATE_LIMITS, SocketRateLimiter } from '../../../../utils/socket-rate-limiter';

/** Les deux drapeaux employés par les deux moitiés, dépouillés UNE fois. */
export const { EPHEMERAL, EPHEMERAL_AFTER_READ } = MESSAGE_EFFECT_FLAGS;

export const CONV = '507f1f77bcf86cd799439011';
export const OTHER_CONV = '507f1f77bcf86cd799439012';
export const ACTOR = '507f1f77bcf86cd7994390a1';
export const SENDER = '507f1f77bcf86cd7994390af';
export const USER = '507f1f77bcf86cd7994390c1';
export const WITNESS = '507f1f77bcf86cd7994390b1';

export const TIMED = '507f1f77bcf86cd799439031';
export const AFTER_READ = '507f1f77bcf86cd799439032';
export const ONCE = '507f1f77bcf86cd799439033';
export const PLAIN = '507f1f77bcf86cd799439034';
export const OWN = '507f1f77bcf86cd799439035';
export const FOREIGN = '507f1f77bcf86cd799439036';
export const SECRET = '507f1f77bcf86cd799439037';

export const NOW = new Date('2026-10-07T12:00:00.000Z');
export const SENT_AT = new Date('2026-10-07T11:58:00.000Z');
export const minutes = (n: number) => n * 60_000;
export const ago = (ms: number) => new Date(NOW.getTime() - ms);
export const many = (n: number) => Array.from({ length: n }, (_, i) => (0x100000 + i).toString(16).padStart(24, 'a'));

export type MessageRow = {
  id: string;
  conversationId: string;
  createdAt: Date;
  deletedAt: Date | null;
  senderId: string;
  isViewOnce: boolean | null;
  isBlurred: boolean | null;
  effectFlags: number | null;
  ephemeralDuration: number | null;
  expiresAt: Date | null;
  content: string;
  messageType?: string;
  attachments: { isViewOnce: boolean | null; isBlurred: boolean | null; effectFlags: number | null }[];
};

export type EntryRow = {
  messageId: string;
  participantId: string;
  deliveredAt: Date | null;
  readAt: Date | null;
  viewedOnceAt: Date | null;
  ephemeralExpiresAt: Date | null;
};

export type ActorRow = {
  id: string;
  conversationId: string;
  userId: string | null;
  displayName: string;
  nickname: string | null;
  isActive: boolean;
  bannedAt: Date | null;
  user: { username: string } | null;
  role: string;
  joinedAt: Date;
  shareLinkId: string | null;
  historyVisibleFrom: Date | null;
  permissions: null;
  anonymousSession: null;
};

export const message = (overrides: Partial<MessageRow> & { id: string }): MessageRow => ({
  conversationId: CONV,
  createdAt: SENT_AT,
  deletedAt: null,
  senderId: SENDER,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  ephemeralDuration: null,
  expiresAt: null,
  content: 'texte',
  attachments: [],
  ...overrides,
});

export const entry = (messageId: string, overrides: Partial<EntryRow> = {}): EntryRow => ({
  messageId,
  participantId: ACTOR,
  deliveredAt: ago(minutes(1)),
  readAt: ago(minutes(1)),
  viewedOnceAt: null,
  ephemeralExpiresAt: null,
  ...overrides,
});

export const actorRow = (overrides: Partial<ActorRow> = {}): ActorRow => ({
  id: ACTOR,
  conversationId: CONV,
  userId: USER,
  displayName: 'Alice',
  nickname: null,
  isActive: true,
  bannedAt: null,
  user: { username: 'alice' },
  role: 'member',
  joinedAt: new Date('2026-01-01T00:00:00Z'),
  shareLinkId: null,
  historyVisibleFrom: null,
  permissions: null,
  anonymousSession: null,
  ...overrides,
});

export const flame = (id: string) => message({ id, effectFlags: EPHEMERAL, ephemeralDuration: 86_400 });

export const DEFAULT_MESSAGES: MessageRow[] = [
  message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: new Date('2026-10-14T12:00:00Z') }),
  message({ id: AFTER_READ, effectFlags: EPHEMERAL | EPHEMERAL_AFTER_READ, expiresAt: new Date('2026-10-14T12:00:00Z') }),
  message({ id: ONCE, isViewOnce: true }),
  message({ id: PLAIN }),
  message({ id: OWN, senderId: ACTOR, effectFlags: EPHEMERAL, ephemeralDuration: 60 }),
  message({ id: FOREIGN, conversationId: OTHER_CONV, effectFlags: EPHEMERAL, ephemeralDuration: 60 }),
  message({ id: SECRET, effectFlags: EPHEMERAL, ephemeralDuration: 60, content: 'le code est 4242' }),
];

export const DEFAULT_ENTRIES: EntryRow[] = [
  entry(TIMED, { ephemeralExpiresAt: new Date(NOW.getTime() + 30_000) }),
  entry(AFTER_READ),
  entry(ONCE, { readAt: null, viewedOnceAt: ago(minutes(1)) }),
  entry(PLAIN),
  entry(OWN),
  entry(FOREIGN),
  entry(SECRET),
];

export type World = {
  messages?: MessageRow[];
  entries?: EntryRow[];
  actor?: ActorRow | null;
  closed?: { isActive: boolean; closedAt: Date | null } | null;
  /** Injecté : sinon le VRAI `readerMayReadMessage` juge sur la base double. */
  mayRead?: ((messageId: string) => boolean | Promise<boolean>) | 'real';
  hiddenForActor?: readonly string[];
  allowDeclarations?: boolean;
  failWrites?: boolean;
  /** La RÉÉCRITURE d'un avis existant lève — le `catch` de `tallyOnExistingNotice` (#23408). */
  failUpdates?: boolean;
  /** La police d'écriture de la conversation — que l'avis, fait de service, ne lit pas (#9628). */
  conversation?: Record<string, unknown>;
  failDeliver?: boolean;
  members?: { id: string; userId: string | null; role: string; joinedAt: Date; historyVisibleFrom?: Date | null }[];
};

const limiters: SocketRateLimiter[] = [];
/**
 * LE NETTOYAGE DES LIMITEURS, branché par CHAQUE fichier (`afterEach(releaseLimiters)`).
 * Un hook Jest est par FICHIER : déclaré ici, il ne s'appliquerait à aucun lecteur de ce
 * module, et les intervalles de `SocketRateLimiter` fuiraient d'une suite à l'autre.
 */
export const releaseLimiters = (): void => limiters.splice(0).forEach((limiter) => limiter.destroy());

export const isAbsent = (value: unknown) => value === undefined || value === null;

/** `unsetOrNull('bannedAt')` ⇒ `{ OR: [{ bannedAt: null }, { bannedAt: { isSet: false } }] }`. */
export function actorMatches(row: ActorRow, where: Record<string, unknown>): boolean {
  if (where.conversationId !== row.conversationId) return false;
  if ('id' in where && where.id !== row.id) return false;
  if ('userId' in where && where.userId !== row.userId) return false;
  if (where.isActive === true && !row.isActive) return false;
  if ('OR' in where && !isAbsent(row.bannedAt)) return false;
  return true;
}

export function harness(world: World = {}) {
  const messages = world.messages ?? DEFAULT_MESSAGES;
  const entries = world.entries ?? DEFAULT_ENTRIES;
  const actor = world.actor === undefined ? actorRow() : world.actor;
  const created: Record<string, unknown>[] = [];
  const deliveries: CaptureNoticeDelivery[] = [];
  const clockAdvances: unknown[] = [];
  const readCalls: Record<string, unknown>[] = [];
  /** #23409 — combien de fois l'entrée d'écran est lue, et pour combien de messages. */
  const entryReads: number[] = [];
  const clock = { now: NOW };
  const control = { failWrites: world.failWrites ?? false, failUpdates: world.failUpdates ?? false };
  const store = new Map<string, number>();
  const values = new Map<string, string>();
  const updates: Record<string, unknown>[] = [];
  const limiter = new SocketRateLimiter();
  limiters.push(limiter);

  const prisma = {
    participant: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => (actor && actorMatches(actor, where) ? actor : null),
      findMany: async () =>
        (world.members ?? [
          { id: ACTOR, userId: USER, role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
          { id: SENDER, userId: 'u-sender', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
          { id: WITNESS, userId: 'u-witness', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        ]).map((m) => ({ shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' }, ...m })),
    },
    conversation: {
      findUnique: async () =>
        world.closed === undefined ? { isActive: true, closedAt: null, isAnnouncementChannel: false, ...world.conversation } : world.closed,
      update: async (args: unknown) => {
        clockAdvances.push(args);
        return {};
      },
    },
    conversationShareLink: { findUnique: async () => null, findMany: async () => [] },
    userConversationPreferences: { findFirst: async () => null, findMany: async () => [] },
    userMessageDeletion: {
      findMany: async () => (world.hiddenForActor ?? []).map((messageId) => ({ messageId, userId: USER })),
    },
    message: {
      findMany: async ({ where }: { where: { id: { in: string[] }; conversationId: string } }) =>
        messages.filter((m) => where.id.in.includes(m.id) && m.conversationId === where.conversationId),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (control.failWrites) throw new Error('write failed');
        const row = { ...data, id: `sys-${created.length}`, createdAt: clock.now };
        created.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) => created.find((row) => row.id === where.id) ?? null,
      /* Le SCEAU d'obsolescence passe par là (`sealMessageIfConversationObsoleted`,
         #14643). Sans cette méthode, son `try` avalait un `updateMany is not a
         function` et le monde répondait « pas scellé » à tout coup : le chemin
         `sealed` de #23406 n'était pas simulable. */
      updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const index = created.findIndex((row) => row.id === where.id);
        if (index < 0) return { count: 0 };
        created[index] = { ...created[index], ...data };
        updates.push(created[index]);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (control.failUpdates) throw new Error('update failed');
        const index = created.findIndex((row) => row.id === where.id);
        if (index < 0) throw new Error('not found');
        created[index] = { ...created[index], ...data };
        updates.push(created[index]);
        return created[index];
      },
    },
    messageStatusEntry: {
      // #23409 — l'entrée d'écran est relevée en UNE lecture pour la
      // déclaration : le double doit répondre à la forme groupée, sans quoi la
      // preuve arrive vide et chaque message est refusé.
      findMany: async ({ where }: { where: { messageId: { in: readonly string[] }; participantId: string } }) => {
        entryReads.push(where.messageId.in.length);
        return entries.filter((e) => where.messageId.in.includes(e.messageId) && e.participantId === where.participantId);
      },
    },
  } as unknown as PrismaClient;

  // #23409 — le point d'injection parle la forme GROUPÉE, comme la production.
  // Le monde garde sa décision PAR MESSAGE (c'est ce qu'un témoin veut écrire) ;
  // c'est ici qu'elle devient un ensemble.
  const injected = world.mayRead === 'real'
    ? {}
    : {
        mayRead: (async (_prisma, params) => {
          readCalls.push(params as unknown as Record<string, unknown>);
          const decide = world.mayRead;
          const verdicts = await Promise.all(
            params.messages.map(async (message) => [message.id, typeof decide === 'function' ? await decide(message.id) : true] as const),
          );
          return new Set(verdicts.filter(([, allowed]) => allowed).map(([id]) => id));
        }) as ContentCaptureDeps['mayRead'],
      };

  const deps: ContentCaptureDeps = {
    prisma,
    dedup: {
      setnx: async (key, _value, ttl) => {
        const until = store.get(key);
        if (until !== undefined && until > clock.now.getTime()) return false;
        store.set(key, clock.now.getTime() + (ttl ?? 0) * 1000);
        return true;
      },
      del: async (key) => {
        store.delete(key);
        values.delete(key);
      },
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => {
        values.set(key, value);
      },
    },
    limiter: {
      checkLimit: async (key, config) =>
        config === SOCKET_RATE_LIMITS.MESSAGE_CAPTURE && world.allowDeclarations === false ? false : limiter.checkLimit(key, config),
      // #23402 — la déclaration passe par `spend`, et c'est le VRAI limiteur qui
      // compte : les témoins de rejeu mesurent des jetons, pas un drapeau.
      spend: async (key, config) =>
        config === SOCKET_RATE_LIMITS.MESSAGE_CAPTURE && world.allowDeclarations === false
          ? { allowed: false, window: 0, resetInMs: 0, clusterCounted: false }
          : limiter.spend(key, config),
      giveBack: (key, config, spent) => limiter.giveBack(key, config, spent),
    },
    deliver: async (delivery) => {
      if (world.failDeliver) throw new Error('socket down');
      deliveries.push(delivery);
    },
    ...injected,
    now: () => clock.now,
  };

  const capture = (
    messageIds: string[],
    overrides: { kind?: 'screenshot' | 'recording'; captureId?: string | null; conversationId?: string; recordingSeconds?: number } = {},
  ) =>
    recordContentCapture(deps, {
      conversationId: overrides.conversationId ?? CONV,
      actorParticipantId: ACTOR,
      report: {
        messageIds,
        kind: overrides.kind ?? 'screenshot',
        ...(overrides.captureId === null ? {} : { captureId: overrides.captureId ?? 'capture-0001' }),
        ...(overrides.recordingSeconds === undefined ? {} : { recordingSeconds: overrides.recordingSeconds }),
      },
    });

  return { capture, created, updates, deliveries, clockAdvances, readCalls, entryReads, clock, control, limiter };
}

export const noticesOf = (created: Record<string, unknown>[]) => created.map((row) => parseCaptureNotice(row.metadata));
