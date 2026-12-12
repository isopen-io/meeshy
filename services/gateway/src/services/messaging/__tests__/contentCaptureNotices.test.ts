/**
 * #9617 — une capture d'un contenu qui disparaît s'annonce à toute la
 * conversation ; une tentative sur une vue unique aussi. Chaque garde a son
 * témoin : participant (actif, non banni), conversation close, budget de
 * déclarations, conversation du message, auteur, loi de sortie, droit de
 * lecture (masquage illisible ⇒ refus, et le VRAI `readerMayReadMessage`),
 * affichage ATTESTÉ et récent, une annonce par (acteur, message, sorte), plafond
 * par déclaration et par heure (audit A1, A2, A5, A6).
 *
 * Le double Prisma HONORE les filtres qu'il reçoit (conversation, identifiants,
 * `isActive`, `bannedAt`, ligne d'accusés de CE participant).
 *
 * @jest-environment node
 */

import { describe, it, expect, afterEach } from '@jest/globals';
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
} from '../contentCaptureNotices';
import { CAPTURE_NOTICE_RETENTION_MS } from '../captureNoticeVisibility';
import { SOCKET_RATE_LIMITS, SocketRateLimiter } from '../../../utils/socket-rate-limiter';

const { EPHEMERAL, EPHEMERAL_AFTER_READ } = MESSAGE_EFFECT_FLAGS;

const CONV = '507f1f77bcf86cd799439011';
const OTHER_CONV = '507f1f77bcf86cd799439012';
const ACTOR = '507f1f77bcf86cd7994390a1';
const SENDER = '507f1f77bcf86cd7994390af';
const USER = '507f1f77bcf86cd7994390c1';
const WITNESS = '507f1f77bcf86cd7994390b1';

const TIMED = '507f1f77bcf86cd799439031';
const AFTER_READ = '507f1f77bcf86cd799439032';
const ONCE = '507f1f77bcf86cd799439033';
const PLAIN = '507f1f77bcf86cd799439034';
const OWN = '507f1f77bcf86cd799439035';
const FOREIGN = '507f1f77bcf86cd799439036';
const SECRET = '507f1f77bcf86cd799439037';

const NOW = new Date('2026-10-07T12:00:00.000Z');
const SENT_AT = new Date('2026-10-07T11:58:00.000Z');
const minutes = (n: number) => n * 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const many = (n: number) => Array.from({ length: n }, (_, i) => (0x100000 + i).toString(16).padStart(24, 'a'));

type MessageRow = {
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

type EntryRow = {
  messageId: string;
  participantId: string;
  deliveredAt: Date | null;
  readAt: Date | null;
  viewedOnceAt: Date | null;
  ephemeralExpiresAt: Date | null;
};

type ActorRow = {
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

const message = (overrides: Partial<MessageRow> & { id: string }): MessageRow => ({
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

const entry = (messageId: string, overrides: Partial<EntryRow> = {}): EntryRow => ({
  messageId,
  participantId: ACTOR,
  deliveredAt: ago(minutes(1)),
  readAt: ago(minutes(1)),
  viewedOnceAt: null,
  ephemeralExpiresAt: null,
  ...overrides,
});

const actorRow = (overrides: Partial<ActorRow> = {}): ActorRow => ({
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

const flame = (id: string) => message({ id, effectFlags: EPHEMERAL, ephemeralDuration: 86_400 });

const DEFAULT_MESSAGES: MessageRow[] = [
  message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: new Date('2026-10-14T12:00:00Z') }),
  message({ id: AFTER_READ, effectFlags: EPHEMERAL | EPHEMERAL_AFTER_READ, expiresAt: new Date('2026-10-14T12:00:00Z') }),
  message({ id: ONCE, isViewOnce: true }),
  message({ id: PLAIN }),
  message({ id: OWN, senderId: ACTOR, effectFlags: EPHEMERAL, ephemeralDuration: 60 }),
  message({ id: FOREIGN, conversationId: OTHER_CONV, effectFlags: EPHEMERAL, ephemeralDuration: 60 }),
  message({ id: SECRET, effectFlags: EPHEMERAL, ephemeralDuration: 60, content: 'le code est 4242' }),
];

const DEFAULT_ENTRIES: EntryRow[] = [
  entry(TIMED, { ephemeralExpiresAt: new Date(NOW.getTime() + 30_000) }),
  entry(AFTER_READ),
  entry(ONCE, { readAt: null, viewedOnceAt: ago(minutes(1)) }),
  entry(PLAIN),
  entry(OWN),
  entry(FOREIGN),
  entry(SECRET),
];

type World = {
  messages?: MessageRow[];
  entries?: EntryRow[];
  actor?: ActorRow | null;
  closed?: { isActive: boolean; closedAt: Date | null } | null;
  /** Injecté : sinon le VRAI `readerMayReadMessage` juge sur la base double. */
  mayRead?: ((messageId: string) => boolean | Promise<boolean>) | 'real';
  hiddenForActor?: readonly string[];
  allowDeclarations?: boolean;
  failWrites?: boolean;
  /** La police d'écriture de la conversation — que l'avis, fait de service, ne lit pas (#9628). */
  conversation?: Record<string, unknown>;
  failDeliver?: boolean;
  members?: { id: string; userId: string | null; role: string; joinedAt: Date; historyVisibleFrom?: Date | null }[];
};

const limiters: SocketRateLimiter[] = [];
afterEach(() => limiters.splice(0).forEach((limiter) => limiter.destroy()));

const isAbsent = (value: unknown) => value === undefined || value === null;

/** `unsetOrNull('bannedAt')` ⇒ `{ OR: [{ bannedAt: null }, { bannedAt: { isSet: false } }] }`. */
function actorMatches(row: ActorRow, where: Record<string, unknown>): boolean {
  if (where.conversationId !== row.conversationId) return false;
  if ('id' in where && where.id !== row.id) return false;
  if ('userId' in where && where.userId !== row.userId) return false;
  if (where.isActive === true && !row.isActive) return false;
  if ('OR' in where && !isAbsent(row.bannedAt)) return false;
  return true;
}

function harness(world: World = {}) {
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
  const control = { failWrites: world.failWrites ?? false };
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

const noticesOf = (created: Record<string, unknown>[]) => created.map((row) => parseCaptureNotice(row.metadata));

describe('recordContentCapture — ce qui s’annonce (#9617)', () => {
  it('annonce la capture d’une flamme à durée, par le chemin des avis système, remis à son audience', async () => {
    const h = harness();
    const outcome = await h.capture([TIMED]);

    expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({
      conversationId: CONV,
      senderId: ACTOR,
      messageType: 'system',
      messageSource: 'system',
      content: 'Alice (@alice) a capturé l’éphémère du 07/10/2026 à 11:58 (UTC)',
    });
    expect(noticesOf(h.created)[0]).toEqual({
      kind: 'content-capture',
      actor: { participantId: ACTOR, displayName: 'Alice', isAnonymous: false, username: 'alice' },
      capturedMessageId: TIMED,
      nature: 'timed-flame',
      outcome: 'announced',
      captureKind: 'screenshot',
      sentAt: SENT_AT.toISOString(),
    });
    expect(h.deliveries).toHaveLength(1);
  });

  it('annonce une flamme après lecture déjà consommée à la fermeture — la capture a eu lieu PENDANT l’affichage', async () => {
    const h = harness({ entries: [entry(AFTER_READ, { ephemeralExpiresAt: ago(minutes(1)) })] });
    expect(await h.capture([AFTER_READ])).toEqual({ kind: 'recorded', noticedMessageIds: [AFTER_READ] });
    expect(noticesOf(h.created)[0]).toMatchObject({ nature: 'after-read-flame', outcome: 'announced' });
  });

  it('dit la TENTATIVE sur une vue unique ouverte par l’acteur', async () => {
    const h = harness();
    await h.capture([ONCE], { kind: 'recording' });
    expect(noticesOf(h.created)[0]).toMatchObject({ nature: 'view-once', outcome: 'blocked', captureKind: 'recording' });
    expect(h.created[0]).toMatchObject({ content: 'Alice (@alice) a tenté d’enregistrer un message à vue unique — impossible' });
  });

  it('dit qu’un invité est un invité, et prend le surnom dans la conversation', async () => {
    const guest = harness({ actor: actorRow({ userId: null, user: null, displayName: 'Bob' }) });
    await guest.capture([TIMED]);
    expect(noticesOf(guest.created)[0]?.actor).toEqual({ participantId: ACTOR, displayName: 'Bob', isAnonymous: true });
    expect(guest.readCalls[0]).toMatchObject({ reader: { kind: 'anonymous', participantId: ACTOR } });

    const nick = harness({ actor: actorRow({ nickname: 'Ali' }) });
    await nick.capture([TIMED]);
    expect(noticesOf(nick.created)[0]?.actor.displayName).toBe('Ali');
  });

  it('n’emporte AUCUN contenu du message capturé — ni dans la métadonnée, ni dans le texte', async () => {
    const h = harness();
    await h.capture([SECRET]);
    expect(h.created).toHaveLength(1);
    expect(JSON.stringify(h.created[0])).not.toContain('4242');
  });
});

describe('recordContentCapture — ce qui ne s’annonce pas, sans dire pourquoi', () => {
  it('ignore un message système — un avis de capture, qui porte une échéance, ne s’annonce pas capturé (audit #9629, 5)', async () => {
    const notice = message({ id: TIMED, messageType: 'system', senderId: WITNESS, expiresAt: new Date('2026-10-14T12:00:00Z') } as Partial<MessageRow> & { id: string });
    const h = harness({ messages: [notice], entries: [entry(TIMED)] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message ordinaire, le sien, et celui d’une autre conversation', async () => {
    const h = harness();
    expect(await h.capture([PLAIN, OWN, FOREIGN])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message illisible, et juge la lecture avec le masquage illisible REFUSÉ', async () => {
    const h = harness({ mayRead: (id) => id !== TIMED });
    expect(await h.capture([TIMED, ONCE])).toEqual({ kind: 'recorded', noticedMessageIds: [ONCE] });
    expect(h.readCalls.every((call) => call.whenHidingUnreadable === 'refuse')).toBe(true);
    expect(h.readCalls[0]).toMatchObject({ reader: { kind: 'user', userId: USER }, now: NOW });
  });

  it('n’annonce rien d’une source à la projection incomplète — sa nature n’est pas prouvée (A3)', async () => {
    const { isBlurred: _forgotten, ...partial } = DEFAULT_MESSAGES[0];
    const h = harness({ messages: [partial as MessageRow] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  /**
   * #23409 — LA PREUVE EST PARTAGÉE, DONC SON ÉCHEC L'EST AUSSI.
   *
   * Ce témoin disait « refuse un message dont la lecture lève, et juge les
   * autres » : la preuve était relevée PAR MESSAGE, donc une levée n'emportait
   * que son message. Elle est maintenant relevée UNE fois pour la déclaration
   * (`readerMayReadMessages` + un `findMany`), et une levée refuse tous les
   * candidats — fail-closed, comme avant, mais sur la portée du relevé.
   *
   * **L'ESPÉRANCE est INCHANGÉE, et le premier jet de ce lot l'a écrite fausse**
   * (« ~150p contre ~200p ») en comptant trois lectures d'un côté et quatre de
   * l'autre. Le compte juste est le MÊME des deux côtés — même loi, même entrée
   * d'écran, soit `L+E` ≈ 5 — donc avec `q = (L+E)·p` : forme unitaire, chaque
   * message tombe indépendamment, espérance **50·q** ; forme groupée, les
   * cinquante tombent ensemble, espérance **50·q**. Égal par construction. Seule
   * la VARIANCE augmente, et c'est le mauvais côté ici : cinquante victimes
   * privées d'un coup au lieu d'une.
   *
   * **Et aucun client ne le rattrape** — le premier jet l'affirmait aussi, et
   * c'est faux : iOS ne se replie sur REST que dans son `catch`
   * (`ContentCaptureService.swift`), Android `if (!isSuccess && !isFinal)`
   * (`ContentCaptureReporter.kt`). Le rejeu est prescrit pour un ACK PERDU, pas
   * pour une déclaration qui a abouti à zéro avis : un succès termine la
   * tentative.
   *
   * D'où le réessai unique de la preuve, dont le témoin vit plus bas (§ « la
   * preuve groupée et l'échec ») : il ramène l'espérance à 50·q², ce qui rend la
   * forme groupée strictement meilleure au lieu d'égale avec plus de variance.
   * Ce témoin-ci garde la PORTÉE du refus, pas l'arbitrage.
   */
  it('une preuve qui LÈVE refuse tous les candidats de la déclaration — fail-closed sur la portée du relevé', async () => {
    const h = harness({
      mayRead: (id) => {
        if (id === TIMED) throw new Error('mongo down');
        return true;
      },
    });
    expect(await h.capture([TIMED, ONCE])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('un candidat NON annonçable ne fait pas lever la preuve des autres — il n’y entre pas', async () => {
    // `OWN` est écarté sans aucune lecture (c'est le message de l'acteur) : il
    // n'entre pas dans le relevé, donc il ne peut pas le faire échouer.
    const h = harness({ mayRead: (id) => id !== OWN });
    expect(await h.capture([OWN, TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });

  it('ignore un message REMIS mais jamais lu — une remise n’est pas un affichage (A5)', async () => {
    const h = harness({
      entries: [
        entry(AFTER_READ, { deliveredAt: ago(3 * 86_400_000), readAt: null }),
        entry(TIMED, { readAt: null }),
      ],
    });
    await h.capture([AFTER_READ, TIMED]);
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message jamais servi à l’acteur', async () => {
    const h = harness({ entries: [] });
    await h.capture([TIMED, AFTER_READ, ONCE]);
    expect(h.created).toHaveLength(0);
  });

  it('borne l’annonce d’un éphémère à la fin de son affichage plus la grâce', async () => {
    const within = harness({ entries: [entry(TIMED, { ephemeralExpiresAt: ago(CAPTURE_REPORT_GRACE_MS) })] });
    await within.capture([TIMED]);
    expect(within.created).toHaveLength(1);

    const late = harness({ entries: [entry(TIMED, { ephemeralExpiresAt: ago(CAPTURE_REPORT_GRACE_MS + 1) })] });
    await late.capture([TIMED]);
    expect(late.created).toHaveLength(0);
  });

  it('borne l’annonce depuis la LECTURE même sans aucune échéance — pas un an plus tard (A5)', async () => {
    const legacy = message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: null });
    const old = harness({ messages: [legacy], entries: [entry(TIMED, { readAt: ago(365 * 86_400_000) })] });
    await old.capture([TIMED]);
    expect(old.created).toHaveLength(0);

    const edge = harness({ messages: [legacy], entries: [entry(TIMED, { readAt: ago(CAPTURE_AFTER_DISPLAY_MAX_MS) })] });
    await edge.capture([TIMED]);
    expect(edge.created).toHaveLength(1);
  });

  it('retombe sur l’échéance du message quand la ligne n’en porte pas', async () => {
    const legacy = message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: ago(CAPTURE_REPORT_GRACE_MS + 1) });
    const h = harness({ messages: [legacy], entries: [entry(TIMED)] });
    await h.capture([TIMED]);
    expect(h.created).toHaveLength(0);
  });

  it('ignore une vue unique que l’acteur n’a pas ouverte, ou ouverte hors de la fenêtre', async () => {
    const sealed = harness({ entries: [entry(ONCE)] });
    await sealed.capture([ONCE]);
    expect(sealed.created).toHaveLength(0);

    const stale = harness({ entries: [entry(ONCE, { viewedOnceAt: ago(VIEW_ONCE_CAPTURE_WINDOW_MS + 1) })] });
    await stale.capture([ONCE]);
    expect(stale.created).toHaveLength(0);

    const fresh = harness({ entries: [entry(ONCE, { viewedOnceAt: ago(VIEW_ONCE_CAPTURE_WINDOW_MS) })] });
    await fresh.capture([ONCE]);
    expect(fresh.created).toHaveLength(1);
  });
});

describe('wasOnActorScreen — la borne d’affichage, pure (A6)', () => {
  const base = { readAt: null, viewedOnceAt: null, ephemeralExpiresAt: null };

  it('refuse une vue unique sans ouverture, sans lever', () => {
    expect(wasOnActorScreen({ nature: 'view-once', entry: { ...base, readAt: NOW }, messageExpiresAt: null, now: NOW })).toBe(false);
  });

  it('refuse une flamme non lue, même livrée et sans échéance', () => {
    expect(wasOnActorScreen({ nature: 'after-read-flame', entry: base, messageExpiresAt: null, now: NOW })).toBe(false);
  });

  it('refuse une lecture postérieure à l’instant jugé', () => {
    expect(
      wasOnActorScreen({ nature: 'timed-flame', entry: { ...base, readAt: new Date(NOW.getTime() + 1) }, messageExpiresAt: null, now: NOW }),
    ).toBe(false);
  });
});

describe('recordContentCapture — le VRAI readerMayReadMessage (A6)', () => {
  it('annonce un message lisible', async () => {
    const h = harness({ mayRead: 'real' });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
  });

  it('refuse un message retiré de la vue de l’acteur', async () => {
    const h = harness({ mayRead: 'real', hiddenForActor: [TIMED] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });

  it('refuse un message antérieur au plancher d’historique de l’acteur', async () => {
    const h = harness({ mayRead: 'real', actor: actorRow({ historyVisibleFrom: new Date(SENT_AT.getTime() + 1) }) });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });

  it('refuse un message supprimé pour tous', async () => {
    const h = harness({ mayRead: 'real', messages: [{ ...DEFAULT_MESSAGES[0], deletedAt: ago(1) }] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });
});

describe('recordContentCapture — qui peut déclarer', () => {
  it('refuse un appelant absent, inactif ou banni de la conversation', async () => {
    expect(await harness({ actor: null }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
    expect(await harness({ actor: actorRow({ isActive: false }) }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
    expect(await harness({ actor: actorRow({ bannedAt: ago(1) }) }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
  });

  it('refuse une participation déclarée dans une AUTRE conversation que celle de la capture', async () => {
    expect(await harness().capture([FOREIGN], { conversationId: OTHER_CONV })).toEqual({ kind: 'not-a-participant' });
  });

  it('refuse dans une conversation close, active ou non, sans rien écrire (A2)', async () => {
    const closed = harness({ closed: { isActive: true, closedAt: ago(1) } });
    expect(await closed.capture([TIMED])).toEqual({ kind: 'conversation-closed' });
    expect(closed.created).toHaveLength(0);
    expect(await harness({ closed: { isActive: false, closedAt: null } }).capture([TIMED])).toEqual({ kind: 'conversation-closed' });
  });

  it('refuse quand la conversation est INTROUVABLE, même pour un participant actif orphelin', async () => {
    const h = harness({ closed: null });
    expect(await h.capture([TIMED])).toEqual({ kind: 'conversation-closed' });
    expect(h.created).toHaveLength(0);
  });

  it('refuse quand le budget de déclarations est épuisé', async () => {
    const h = harness({ allowDeclarations: false });
    expect(await h.capture([TIMED])).toEqual({ kind: 'rate-limited' });
    expect(h.created).toHaveLength(0);
  });

  it('compte les déclarations par acteur ET conversation, au vrai limiteur', () => {
    expect(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV })).toBe(`${ACTOR}:${CONV}`);
  });
});

describe('recordContentCapture — une annonce par (acteur, message, sorte), et des plafonds (A1)', () => {
  it('ne réannonce jamais le même message pour la même sorte de capture, quel que soit captureId ou le temps qui passe', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    for (let i = 0; i < 40; i += 1) {
      h.clock.now = new Date(NOW.getTime() + i * 31_000);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
      // eslint-disable-next-line no-await-in-loop
      const outcome = await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
      expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    }
    expect(h.created).toHaveLength(1);
  });

  it('annonce l’enregistrement à part de la capture photo, mais pas deux fois', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    await h.capture([TIMED], { kind: 'screenshot' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000002' });
    expect(noticesOf(h.created).map((n) => n?.captureKind)).toEqual(['screenshot', 'recording']);
  });

  it(`n’écrit pas plus de ${MAX_NOTICES_PER_REPORT} avis pour une déclaration de 50 flammes`, async () => {
    const ids = many(50);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    const outcome = await h.capture(ids);
    expect(h.created).toHaveLength(MAX_NOTICES_PER_REPORT);
    expect(h.deliveries).toHaveLength(MAX_NOTICES_PER_REPORT);
    expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: ids.slice(0, MAX_NOTICES_PER_REPORT) });
  });

  it('n’écrit pas plus que le budget horaire par acteur et conversation, même en six déclarations', async () => {
    const ids = many(300);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    const outcomes = [];
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      outcomes.push(await h.capture(ids.slice(i * 50, i * 50 + 50), { captureId: `shot-real-${i}xx` }));
    }
    expect(outcomes.every((o) => o.kind === 'recorded')).toBe(true);
    expect(h.created).toHaveLength(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests);
  });

  it('un message refusé par le budget horaire reste annonçable plus tard (sa clé est libérée)', async () => {
    const ids = many(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests + 1);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    for (let i = 0; i < ids.length; i += MAX_NOTICES_PER_REPORT) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture(ids.slice(i, i + MAX_NOTICES_PER_REPORT));
    }
    const last = ids[ids.length - 1];
    expect(noticesOf(h.created).map((n) => n?.capturedMessageId)).not.toContain(last);

    h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    expect(await h.capture([last])).toEqual({ kind: 'recorded', noticedMessageIds: [last] });
  });

  it('une écriture échouée ne compte pas comme annoncée, et laisse le réessai l’écrire', async () => {
    const h = harness({ failWrites: true });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    h.control.failWrites = false;
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });
});

describe('recordContentCapture — un fait de service, pas un message de l’acteur (#9628)', () => {
  const policies: ReadonlyArray<[string, Record<string, unknown>, Partial<ActorRow>]> = [
    ['canal d’annonces, membre ordinaire', { isAnnouncementChannel: true }, {}],
    ['membre sans droit d’écriture', { defaultWriteRole: 'admin' }, { permissions: { canSendMessages: false } as never }],
    ['mode lent', { slowModeSeconds: 300 }, {}],
    ['fenêtre des nouveaux venus', {}, { joinedAt: ago(minutes(1)) }],
  ];

  it.each(policies)('écrit l’avis malgré la police d’écriture : %s', async (_label, conversation, actor) => {
    const h = harness({ conversation, actor: actorRow(actor) });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });

  it('ne compte pas dans la cadence de l’acteur : l’avis est `messageSource: system`, que le mode lent ignore', async () => {
    const h = harness({ conversation: { slowModeSeconds: 300 } });
    await h.capture([TIMED]);
    expect(h.created[0]).toMatchObject({ messageSource: 'system' });
  });
});

describe('recordContentCapture — une ligne silencieuse qui meurt (#9629 a, #9630)', () => {
  it('porte une échéance : 24 h après l’échéance globale du message capturé', async () => {
    const h = harness();
    await h.capture([TIMED]);
    const capturedExpiresAt = DEFAULT_MESSAGES[0].expiresAt as Date;
    expect(h.created[0]?.expiresAt).toEqual(new Date(capturedExpiresAt.getTime() + CAPTURE_NOTICE_RETENTION_MS));
  });

  it('porte une échéance : 24 h après l’avis quand le message capturé n’en a pas (vue unique)', async () => {
    const h = harness();
    await h.capture([ONCE]);
    expect(h.created[0]?.expiresAt).toEqual(new Date(NOW.getTime() + CAPTURE_NOTICE_RETENTION_MS));
  });

  it('n’avance pas l’horloge du fil', async () => {
    const h = harness();
    await h.capture([TIMED]);
    expect(h.created).toHaveLength(1);
    expect(h.clockAdvances).toEqual([]);
  });
});

describe('recordContentCapture — à qui l’avis est remis (#9629 b, #9630)', () => {
  it('le remet aux lecteurs du message capturé, et ne fait monter le non-lu que chez son auteur', async () => {
    const h = harness();
    await h.capture([TIMED]);
    const [delivery] = h.deliveries;
    expect(delivery.conversationId).toBe(CONV);
    expect(delivery.message).toBe(h.created[0]);
    expect(delivery.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER, WITNESS].sort());
    expect(delivery.unreadRecipients.map((r) => r.id)).toEqual([SENDER]);
  });

  it('ne le remet pas à un membre dont le plancher cache le message capturé', async () => {
    const h = harness({
      members: [
        { id: ACTOR, userId: USER, role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: SENDER, userId: 'u-sender', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: WITNESS, userId: 'u-witness', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z'), historyVisibleFrom: new Date(SENT_AT.getTime() + 1) },
      ],
    });
    await h.capture([TIMED]);
    expect(h.deliveries[0]?.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER].sort());
  });

  it('dans un canal d’annonces, ne le remet qu’à l’auteur, aux modérateurs et à celui qui capture', async () => {
    const h = harness({
      conversation: { isAnnouncementChannel: true },
      members: [
        { id: ACTOR, userId: USER, role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: SENDER, userId: 'u-sender', role: 'admin', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: WITNESS, userId: 'u-witness', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
      ],
    });
    await h.capture([TIMED]);
    expect(h.deliveries[0]?.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER].sort());
  });

  it('une remise qui échoue n’annule pas l’avis écrit', async () => {
    const h = harness({ failDeliver: true });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });
});

describe('recordContentCapture — combien de captures, combien de temps (#18830)', () => {
  const flameWorld = () => harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });

  it('compte une capture DISTINCTE sur l’avis existant, le réécrit et le remet de nouveau', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: 'shot-0000002' });
    await h.capture([TIMED], { captureId: 'shot-0000003' });

    expect(h.created).toHaveLength(1);
    expect(noticesOf(h.created)[0]).toMatchObject({ captureKind: 'screenshot', count: 3 });
    expect(h.created[0].content).toBe('Alice (@alice) a capturé l’éphémère du 07/10/2026 à 11:58 (UTC) · 3 captures');
    expect(h.deliveries).toHaveLength(3);
    expect(h.deliveries.map((d) => (d.message as { id: string }).id)).toEqual(['sys-0', 'sys-0', 'sys-0']);
  });

  it('ne compte pas deux fois la même capture redéclarée, ni une capture sans identifiant', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: null });
    expect(noticesOf(h.created)[0]?.count).toBeUndefined();
    expect(h.updates).toHaveLength(0);
    expect(h.deliveries).toHaveLength(1);
  });

  it('additionne la durée déclarée à la fin de chaque enregistrement, une fois par enregistrement', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 65 });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 65 });
    expect(noticesOf(h.created)[0]).toMatchObject({ captureKind: 'recording', recordedSeconds: 65 });
    expect(noticesOf(h.created)[0]?.count).toBeUndefined();

    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000002', recordingSeconds: 30 });
    expect(noticesOf(h.created)[0]).toMatchObject({ count: 2, recordedSeconds: 95 });
    expect(h.created[0].content).toContain('· 2 enregistrements · durée 1 min 35 s');
  });

  it('écrit la durée d’un enregistrement déclaré seulement à sa fin', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000009', recordingSeconds: 12 });
    expect(noticesOf(h.created)[0]).toMatchObject({ recordedSeconds: 12 });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000009', recordingSeconds: 12 });
    expect(noticesOf(h.created)[0]).toMatchObject({ recordedSeconds: 12 });
  });

  it('n’ajoute pas de durée à une capture photo', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001', recordingSeconds: 40 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBeUndefined();
  });

  it('ne touche pas un avis supprimé, et ne recrée rien', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    h.created[0] = { ...h.created[0], deletedAt: NOW };
    await h.capture([TIMED], { captureId: 'shot-0000002' });
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);
  });

  it('compte la réécriture dans le budget horaire des avis (audit #18830, 2)', async () => {
    const h = flameWorld();
    const max = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests;
    for (let i = 0; i < max + 5; i += 1) {
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
    }
    expect(h.deliveries).toHaveLength(max);
    expect(noticesOf(h.created)[0]?.count).toBe(max);
  });

  it('un budget épuisé ne perd ni la capture ni sa durée : le réessai les compte (audit #18830, a)', async () => {
    const h = flameWorld();
    const key = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.checkLimit(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    }
    expect(await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 40 })).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    h.limiter.reset(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    h.limiter.reset(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 40 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBe(40);
  });

  it(`plafonne le compte à ${MAX_CAPTURE_COUNT} (audit #18830, 3)`, async () => {
    const h = flameWorld();
    for (let i = 0; i < MAX_CAPTURE_COUNT + 3; i += 1) {
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
    }
    expect(noticesOf(h.created)[0]?.count).toBe(MAX_CAPTURE_COUNT);
  });

  it('ne compte pas plus de durée que le message n’a d’existence (audit #18830, 3)', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 86_400 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBe((NOW.getTime() - SENT_AT.getTime()) / 1000);
  });

  it('n’emporte toujours aucun contenu du message capturé', async () => {
    const h = harness();
    await h.capture([SECRET], { captureId: 'shot-0000001' });
    await h.capture([SECRET], { captureId: 'shot-0000002' });
    expect(JSON.stringify(h.created)).not.toContain('4242');
  });
});

describe('recordContentCapture — le budget d’une déclaration REJOUÉE (#23402)', () => {
  const KEY = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });

  it('cinq rejeux de la MÊME capture ne ferment pas l’annonce de la capture suivante', async () => {
    const h = harness();

    expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED],
    });
    expect(h.created).toHaveLength(1);

    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests - 1; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
        kind: 'recorded',
        noticedMessageIds: [TIMED],
      });
    }
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);

    const next = await h.capture([AFTER_READ], { captureId: 'shot-0000002' });
    expect(next).toEqual({ kind: 'recorded', noticedMessageIds: [AFTER_READ] });
    expect(h.created).toHaveLength(2);
  });

  it('ne rend RIEN à une déclaration qui n’annonce rien — sonder le juge reste payant', async () => {
    const h = harness();

    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await h.capture([OWN], { captureId: `shot-${String(i).padStart(8, '0')}` })).toEqual({
        kind: 'recorded',
        noticedMessageIds: [],
      });
    }

    expect(await h.capture([TIMED], { captureId: 'shot-0000099' })).toEqual({ kind: 'rate-limited' });
    expect(h.created).toHaveLength(0);
  });

  it('ne rend rien à une déclaration MIXTE — un message déjà annoncé plus une sonde (audit adversarial)', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // `OWN` est un message de l'acteur : `judge` l'écarte, donc il ne pousse
    // aucun `attempt` — mais il a COÛTÉ ses lectures. Une déclaration qui mêle
    // un rejeu à des sondes n'est pas un rejeu, et ne se rend pas : sans quoi
    // une sentinelle déjà annoncée ferait voyager quarante-neuf sondes
    // gratuitement (`CONTENT_CAPTURE_MAX_MESSAGES` vaut 50).
    await h.capture([TIMED, OWN], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(1);
    expect(h.created).toHaveLength(1);
  });

  it('ne brûle pas le budget HORAIRE des avis sur un rejeu — le second site de débit (#23402, 2e constat)', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(1);

    // L'avis écrit a coûté UN jeton horaire, dans `noticeOne`. Les rejeux
    // passent par `tallyOnExistingNotice`, qui débite AVANT sa garde de no-op :
    // sans rendu, cinq rejeux emportent cinq des trente jetons de l'HEURE.
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: 'shot-0000001' });
    }
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);

    const hourly = await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    expect(hourly.count).toBe(1);
  });

  it('rend le jeton SOUS l’allocation de rejeu, et le garde AU-DELÀ — la dégradation est monotone', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // SOUS l'allocation : le rejeu ne laisse aucun jeton derrière lui.
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(0);

    // On épuise l'allocation — elle seule, le seau de déclaration restant vide.
    for (let i = 1; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_REPLAY.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: 'shot-0000001' });
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    }

    // AU-DELÀ : le rejeu paie, exactement comme avant ce lot.
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(1);
  });
});

/**
 * #23406 — UN AVIS QUE LA BASE A REFUSÉ D'ÉCRIRE REND SON JETON HORAIRE.
 *
 * `noticeOne` consomme un jeton de `MESSAGE_CAPTURE_NOTICES_HOURLY` (**30 par
 * HEURE**, par acteur et par conversation) PUIS écrit l'avis. Quand l'écriture
 * échoue, la clé « déjà annoncé » est libérée et le jeton restait consommé.
 *
 * Ce n'est pas la classe de #21945 / #22036 / #23402 (« un geste idempotent ne
 * paie pas ») : le geste n'a rien d'idempotent. C'est la famille
 * `givenBackOnFailure` (#20795) — *un débit accepté dont l'écriture n'a PAS eu
 * lieu se rend* — et l'allocation de REJEU n'y a aucun sens, d'où un rendu
 * DIRECT plutôt que par `budget.rendre`.
 *
 * **Et la gravité se lit sur la SÉRIE, pas sur le coup.** Une écriture n'échoue
 * pas une fois : elle échoue en série (base indisponible, réplique en retard),
 * et le budget étant horaire, une rafale d'échecs fermait la fenêtre d'une
 * HEURE ENTIÈRE pour un acteur dont aucun avis n'a été écrit. Une panne de base
 * se transformait en perte d'annonce de confidentialité qui SURVIT à la panne.
 */
describe('un avis que la base a refusé d’écrire rend son jeton horaire (#23406)', () => {
  const hourlyKey = () => captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
  const hourlyCount = async (h: ReturnType<typeof harness>) =>
    (await h.limiter.getRateLimitInfo(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY)).count;

  it('UNE écriture qui lève ne consomme pas la fenêtre horaire', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)], failWrites: true });

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(0);
    expect(await hourlyCount(h)).toBe(0);
  });

  it('une SÉRIE d’échecs ne ferme pas la fenêtre : l’avis suivant, lui, s’écrit', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `507f1f77bcf86cd7994${String(390 + i).padStart(5, '0')}`);
    const h = harness({
      messages: ids.map((id) => flame(id)),
      entries: ids.map((id) => entry(id)),
      failWrites: true,
    });

    for (let i = 0; i < 35; i += 1) {
      h.limiter.reset(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([ids[i] as string], { captureId: `shot-fail-${String(i).padStart(3, '0')}` });
    }
    expect(h.created).toHaveLength(0);

    h.control.failWrites = false;
    h.limiter.reset(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    await h.capture([ids[35] as string], { captureId: 'shot-ok-000' });

    expect(h.created).toHaveLength(1);
  });

  it('un avis ÉCRIT paie son jeton — le rendu n’est pas automatique', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(1);
    expect(await hourlyCount(h)).toBe(1);
  });

  it('un REFUS du budget horaire ne rend rien (#20795) — sonder un seau plein resterait gratuit', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    const plafond = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests;
    for (let i = 0; i < plafond; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.spend(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    }

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(0);
    expect(await hourlyCount(h)).toBeGreaterThanOrEqual(plafond);
  });
});

/**
 * #23406, l'autre moitié — UN AVIS ÉCRIT PUIS SCELLÉ NE REND PAS SON JETON.
 *
 * `postSystemNotice` rend `null` pour deux situations, et c'est tout le sujet du
 * lot : la seconde est un avis **parfaitement écrit**, scellé parce que la
 * conversation est obsolète (#14643). Le geste a écrit ; il paie.
 *
 * L'arbitrage se décide sur CELA SEUL, et pas sur une surface d'abus : cet état
 * n'est atteignable que par la COURSE de #14643 (déclaration admise sur une
 * conversation vivante, obsolétée pendant la composition). `Conversation.deletedAt`
 * a un SEUL écrivain, qui le pose dans le même `data` qu'`isActive: false` et
 * `closedAt` — donc la garde d'entrée refuse la déclaration suivante, et personne
 * ne peut boucler sur ce chemin.
 *
 * La première rédaction de ce lot affirmait l'inverse (« atteignable à volonté,
 * la garde ne lit pas `deletedAt` »). Mesuré FAUX le jour même : la garde lit
 * `isActive`/`closedAt`, que l'obsolescence pose. Le verdict ne change pas, sa
 * raison change — et c'est le genre de justification qui coûte plus cher que
 * son absence, parce qu'elle envoie le lot suivant chercher une fuite qui
 * n'existe pas.
 */
describe('un avis écrit puis SCELLÉ paie son jeton (#23406)', () => {
  it('conversation obsolète : la ligne est écrite, scellée, et le jeton horaire reste consommé', async () => {
    const h = harness({
      messages: [flame(TIMED)],
      entries: [entry(TIMED)],
      conversation: { deletedAt: new Date('2026-10-01T00:00:00Z') },
    });

    await h.capture([TIMED]);

    /* La ligne a bien été CRÉÉE — c'est ce qui distingue ce cas du précédent. */
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({ deletedAt: new Date('2026-10-01T00:00:00Z') });
    expect(h.deliveries).toHaveLength(0);
    const compte = (
      await h.limiter.getRateLimitInfo(
        captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }),
        SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY,
      )
    ).count;
    expect(compte).toBe(1);
  });
});

/**
 * #23409 — UN JETON HORAIRE PRIS POUR UN MESSAGE QUI N'A RIEN ÉCRIT NE DÉPEND
 * PLUS DU VERDICT DE SES VOISINS.
 *
 * Le rendu posé par #23402 est gouverné par la DÉCLARATION entière : un jeton
 * collecté pour un message précis est jeté dès qu'un voisin a écrit, ou dès que
 * la boucle s'arrête. Deux symptômes, et le second perd un avis.
 *
 * Le premier est une imprécision : en déclaration MIXTE, le jeton du no-op est
 * collecté puis abandonné.
 *
 * Le second est le préjudice que #23402 invoque POUR SE JUSTIFIER, resté
 * atteignable par le rejeu même que ce lot existe pour absorber : à seau
 * horaire presque plein, un seul rejeu de deux messages déjà annoncés épingle
 * le plafond — le premier no-op prend l'avant-dernier jeton, le second est
 * refusé, la boucle `break`, et rien n'est rendu. **La capture suivante, neuve
 * et légitime, n'écrit plus aucun avis** : la victime n'apprend pas que son
 * contenu éphémère a été capturé (#9617).
 */
describe('recordContentCapture — le jeton horaire ne dépend pas du verdict des voisins (#23409)', () => {
  const KEY = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
  const HOURLY = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY;
  const hourlyCount = async (h: { limiter: SocketRateLimiter }) =>
    (await h.limiter.getRateLimitInfo(KEY, HOURLY)).count;

  it("déclaration MIXTE : le jeton du no-op ne reste pas pris parce qu'un VOISIN a écrit", async () => {
    const h = harness();
    expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED],
    });
    expect(await hourlyCount(h)).toBe(1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // `TIMED` est un rejeu pur (il passe par `tallyOnExistingNotice`, qui ne
    // réécrit rien) ; `AFTER_READ` est neuf et écrit. L'honnête est donc DEUX
    // jetons horaires : celui du premier avis, celui du second. Le jeton pris
    // par le no-op de `TIMED` doit être rendu — il n'a rien écrit, et le
    // verdict de son voisin ne le concerne pas.
    expect(await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED, AFTER_READ],
    });
    expect(h.created).toHaveLength(2);
    expect(await hourlyCount(h)).toBe(2);
  });

  it("ÉPINGLAGE : un rejeu à seau presque plein ne ferme pas la capture légitime SUIVANTE", async () => {
    const h = harness();

    // Deux avis écrits sous le MÊME `captureId` : le rejeu pourra les rejouer
    // tous les deux en une déclaration.
    expect(await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED, AFTER_READ],
    });
    expect(h.created).toHaveLength(2);
    expect(await hourlyCount(h)).toBe(2);

    // On amène le seau de l'HEURE à 29 : vingt-neuf avis légitimes dans
    // l'heure, ce qui est le cas nominal d'un acteur bavard, pas un montage.
    for (let i = await hourlyCount(h); i < HOURLY.maxRequests - 1; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.spend(KEY, HOURLY);
    }
    expect(await hourlyCount(h)).toBe(HOURLY.maxRequests - 1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // LE REJEU. Il n'écrit rien et ne diffuse rien. Le premier no-op prend le
    // 30e jeton, le second demande le 31e : refusé. Rien de ce qu'il a pris ne
    // doit rester pris.
    await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(2);
    expect(h.updates).toHaveLength(0);
    expect(await hourlyCount(h)).toBe(HOURLY.maxRequests - 1);

    // LA CAPTURE SUIVANTE, neuve et légitime. C'est elle que le défaut perd.
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    expect(await h.capture([SECRET], { captureId: 'shot-0000002' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [SECRET],
    });
    expect(h.created).toHaveLength(3);
  });
});

/**
 * #23409, LE REMÈDE DE FOND — LA PREUVE NE COÛTE PLUS CE QUE LA DÉCLARATION
 * DÉCLARE.
 *
 * `judge` appelait la forme UNITAIRE `readerMayReadMessage` dans la boucle,
 * alors que `readerMayReadMessages` existe et que son doc-comment dit exactement
 * pourquoi : « Cent messages coûtent les mêmes lectures qu'un seul, au lieu de
 * trois cents ». Avec l'entrée d'écran groupée, une déclaration coûte DEUX
 * INTERROGATIONS, quel que soit le nombre de messages — là où cinquante
 * messages en faisaient cent.
 *
 * Attention au mot : ce témoin compte les interrogations au point d'injection
 * (`readCalls`, `entryReads`), PAS les lectures de base. En lectures, la loi
 * vaut 4 pour un inscrit sans lien, 5 derrière un lien de partage et 2 à 3 pour
 * un invité anonyme (figées par `messageReadAccess.batch.test.ts`) — donc ~5
 * pour la déclaration entière, contre ~250 avant. Le premier jet de ce lot
 * écrivait « deux lectures », ce qui confondait les deux unités.
 *
 * C'est ce coût qui faisait de ce chemin le plus cher de la famille des budgets
 * (~4 800 lectures par minute contre ~240 et ~360 pour ses aînés), donc la
 * raison d'être de l'arithmétique de rendu construite autour.
 *
 * Le témoin porte sur l'INVARIANCE, pas sur un chiffre : un chiffre de lectures
 * dérive au premier `select` ajouté, l'invariance est la propriété.
 */
describe('recordContentCapture — la preuve est relevée UNE fois, quel que soit le nombre de messages (#23409)', () => {
  const flames = (count: number) =>
    Array.from({ length: count }, (_, i) => flame(`66${String(i).padStart(22, '0')}`));

  it('cinquante messages déclarés ⇒ UNE interrogation de la loi de lecture, UNE de l’entrée d’écran', async () => {
    const messages = flames(50);
    const h = harness({ messages, entries: messages.map((m) => entry(m.id)) });

    await h.capture(messages.map((m) => m.id));

    expect(h.readCalls).toHaveLength(1);
    expect(h.entryReads).toEqual([50]);
  });

  /**
   * Celui-ci NE PEUT PAS TOMBER, et c'est écrit pour qu'on ne le compte pas
   * comme une garde : à un seul candidat, la forme groupée et la forme unitaire
   * rendent le même nombre de lectures. C'est la règle du dépôt — « un témoin de
   * RANG s'écrit sur un rang AUTRE que le premier » — appliquée à un CARDINAL.
   * Il vaut comme l'autre moitié de l'invariance, pas comme sa preuve ; c'est le
   * témoin des cinquante qui rougit sous la mutation (mesuré).
   */
  it('un seul message déclaré coûte la MÊME chose que cinquante — c’est l’invariance qui est la propriété', async () => {
    const un = flames(1);
    const h = harness({ messages: un, entries: un.map((m) => entry(m.id)) });

    await h.capture(un.map((m) => m.id));

    expect(h.readCalls).toHaveLength(1);
    expect(h.entryReads).toEqual([1]);
  });

  it('la loi est interrogée pour les CANDIDATS, jamais pour ce qu’un filtre sans lecture a déjà écarté', async () => {
    const messages = [...flames(3), message({ id: OWN, senderId: ACTOR, effectFlags: EPHEMERAL, ephemeralDuration: 60 }), message({ id: PLAIN })];
    const h = harness({ messages, entries: messages.map((m) => entry(m.id)) });

    await h.capture(messages.map((m) => m.id));

    // `OWN` (le message de l'acteur) et `PLAIN` (un contenu ordinaire) sont
    // écartés sans aucune lecture : ils n'entrent pas dans la borne du `in`.
    expect(h.readCalls).toHaveLength(1);
    expect((h.readCalls[0] as { messages: readonly { id: string }[] }).messages.map((m) => m.id)).toEqual(
      flames(3).map((m) => m.id),
    );
    expect(h.entryReads).toEqual([3]);
  });
});

/**
 * #23409, APRÈS DEUX PASSAGES D'AUDIT — ce que la preuve GROUPÉE doit à l'échec.
 *
 * Trois verdicts se sont succédé, et les deux premiers étaient faux parce
 * qu'ils s'arrêtaient à la couche d'ENVOI :
 *
 * 1. « la perte est MOINDRE en espérance (~150p contre ~200p) » — FAUX. Le
 *    compte de lectures est le MÊME des deux côtés, donc l'espérance est
 *    IDENTIQUE : 50·q dans les deux régimes. Seule la variance augmente.
 * 2. « aucun client ne rattrape, donc j'ajoute un réessai serveur » — FAUX
 *    aussi, et c'est le second audit qui l'a mesuré. Il est vrai qu'iOS ne se
 *    replie sur REST que dans son `catch` et Android seulement sur un échec —
 *    mais `sendContentCapture` n'a qu'UN appelant de production, et c'est une
 *    FILE dont la règle (`ContentCaptureDispatchOutcome.of`, miroir exact entre
 *    Swift et Kotlin) rejoue un SUCCÈS dont la liste est incomplète, deux fois
 *    (`unnoticedRetries`), avec recul exponentiel, en survivant au relancement.
 *    Son doc-comment nomme le cas : « un message JUGÉ mais non annoncé ».
 * 3. Donc **pas de réessai serveur** : il était immédiat, sans recul, donc son
 *    « 50·q² » supposait une indépendance que l'absence de délai rend fausse
 *    (P(2e | 1er) proche de 1 pour les pannes qui comptent), et il doublait les
 *    lectures du chemin d'échec pour rien. La file cliente fait mieux.
 *
 * Ce que le SERVEUR garantit, et que ces témoins gardent : une tentative, un
 * refus fail-closed, aucun avis écrit — et un défaut du CODE qui remonte au
 * lieu de se déguiser en « rien à annoncer ».
 */
describe('recordContentCapture — la preuve groupée et l’échec (#23409, après audit)', () => {
  it('une preuve qui lève est tentée UNE fois : le serveur ne réessaie pas, la file cliente le fait', async () => {
    const h = harness({
      mayRead: () => {
        throw new Error('mongo down');
      },
    });

    expect(await h.capture([TIMED, AFTER_READ])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
    // `readCalls` compte les TENTATIVES de relevé, une par `readEvidenceOnce`.
    // Un compteur par MESSAGE ne dirait pas la même chose dès qu'une
    // déclaration en porte plus d'un — c'est ce que les deux témoins du
    // réessai retiré confondaient, et ils ne tenaient que parce qu'ils
    // déclaraient un seul message.
    expect(h.readCalls).toHaveLength(1);
  });

  /**
   * LE TÉMOIN QUI AURAIT ATTRAPÉ LE DÉFAUT DE CE LOT.
   *
   * Deux doubles de test restés au contrat unitaire rendaient `readable.has is
   * not a function` ; le `catch` l'avalait, la preuve sortait vide, et les DEUX
   * transports rendaient un ack VERT à zéro avis. Quatre témoins de bout en
   * bout sont tombés — mais seulement parce qu'ils assertaient la LISTE. Rien
   * n'interdisait à un défaut du langage de se présenter comme « rien à
   * annoncer », le pire déguisement possible sur ce chemin.
   */
  it('un défaut du CODE remonte au lieu de se déguiser en « rien à annoncer »', async () => {
    const h = harness({
      mayRead: () => {
        throw new TypeError('readable.has is not a function');
      },
    });

    await expect(h.capture([TIMED])).rejects.toThrow(TypeError);
    expect(h.created).toHaveLength(0);
  });

  // Le nom dit `SyntaxError` parce que c'est ce que ce témoin EXERCE : il ne
  // prouve ni que `ReferenceError` remonte, ni que `RangeError` est absorbé.
  it('un `SyntaxError` reste absorbé : la garde ne nomme que les défauts du CODE', async () => {
    // `SyntaxError` est canoniquement celle de `JSON.parse`, donc celle de la
    // DONNÉE : la nommer inverserait l'intention de la garde.
    const h = harness({
      mayRead: () => {
        throw new SyntaxError('Unexpected token < in JSON at position 0');
      },
    });

    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });
});
