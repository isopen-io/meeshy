/**
 * #26334 — un réglage qu'une personne ajuste trois fois de suite tient sur UNE
 * ligne du fil : la ligne existante change, et les clients le lisent par
 * `message:edited`, qu'ils connaissent déjà. Dès que quelqu'un d'autre a parlé,
 * la suivante est une ligne neuve.
 *
 * Le fil est en mémoire, ses filtres sont ÉVALUÉS, et le diffuseur est le vrai.
 *
 * @jest-environment node
 */
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { postRepeatableNotice, rewriteSystemNotice } from '../../../../services/conversations/repeatedNotice';
import { postConversationNotice } from '../../../../services/conversations/conversationNotice';
import { startMessageLifetimes } from '../../../../services/messaging/messageLifetime';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { startRewrittenLineLifetime } from '../../../../socketio/autoDeliveryReceipt';
import { BORN_MASKED_AT } from '../../../../socketio/maskedReaders';
import { EVERYTHING_BUT_THE_DATE } from '../../../helpers/date-only-clock';
import { findManyIn, findUniqueIn, matchesMongoWhere, updateIn, type MongoDocument } from '../../../helpers/mongo-where';
import { startsTimersIn } from '../../message-lifetime/fixtures';

const CONV = '507f1f77bcf86cd7994390bb';
const START = new Date('2026-12-24T10:00:00.000Z');
const HOUR = 3600;
const DAY = 24 * HOUR;
const awa = { id: 'p-awa', userId: 'u-awa', displayName: 'Awa' } as const;
const bob = { id: 'p-bob', userId: 'u-bob', displayName: 'Bob' } as const;

type Person = typeof awa | typeof bob;
type Wire = { readonly event: string; readonly rooms: readonly string[]; readonly payload: Record<string, any> };
type Panne = 'findMany' | 'update' | 'count' | 'getIO';

const plain = (text: unknown) => String(text).replace(/\s/g, ' ');

beforeEach(() => { jest.useFakeTimers({ doNotFake: [...EVERYTHING_BUT_THE_DATE], now: START }); });
afterEach(() => { jest.useRealTimers(); });

type ThreadOptions = {
  readonly type?: 'group' | 'direct';
  readonly silent?: boolean;
  readonly gateway?: boolean;
  readonly online?: readonly Person[];
  readonly ghosts?: readonly Person[];
};

function thread(options: ThreadOptions = {}) {
  clearPrivacyPreferencesCache();
  let written = 0;
  const now = () => new Date();
  const broken = new Set<Panne>();
  const touched: string[] = [];
  const guarded = (panne: Panne) => { if (broken.has(panne)) throw new Error(`${panne} down`); };
  const conversation: MongoDocument = {
    id: CONV, identifier: null, type: options.type ?? 'group', messageLifetimeSeconds: null,
    firstMessageSentAt: options.silent ? null : START, deletedAt: null, lastMessageAt: START,
  };
  const messages: MongoDocument[] = [];
  const receptions: MongoDocument[] = [];
  const members: MongoDocument[] = [awa, bob].map((person) => ({
    ...person, conversationId: CONV, isActive: true, bannedAt: null, role: person === awa ? 'creator' : 'member', joinedAt: new Date(0),
    shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, type: 'user', nickname: null, avatar: null,
    conversation: { type: conversation.type },
    user: { id: person.userId, username: person.displayName.toLowerCase(), role: 'USER', systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
  }));
  const newestFirst = (where: MongoDocument) => messages
    .filter((row) => matchesMongoWhere(row, where))
    .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
  const signed = (row: MongoDocument) => ({ ...row, sender: members.find((member) => member.id === row.senderId) ?? null });

  const prisma = {
    conversation: {
      findUnique: findUniqueIn([conversation]),
      count: async ({ where }: { where: MongoDocument }) => { guarded('count'); return matchesMongoWhere(conversation, where) ? 1 : 0; },
      update: async ({ data }: { data: MongoDocument }) => Object.assign(conversation, data),
    },
    participant: { findMany: async ({ where }: { where: MongoDocument }) => members.filter((row) => matchesMongoWhere(row, where)) },
    message: {
      create: async ({ data }: { data: MongoDocument }) => {
        const row = { id: `sys-${(written += 1)}`, createdAt: now(), updatedAt: now(), isEdited: false, editedAt: null, attachments: [], ...data };
        messages.push(row);
        return { ...row };
      },
      findMany: async ({ where, select, take }: { where: MongoDocument; select: MongoDocument; take?: number }) => {
        guarded('findMany');
        return findManyIn(newestFirst(where)).findMany({ select, take });
      },
      findFirst: async ({ where }: { where: MongoDocument }) => { const [row] = newestFirst(where); return row ? signed(row) : null; },
      findUnique: async ({ where }: { where: MongoDocument }) => messages.find((row) => matchesMongoWhere(row, where)) ?? null,
      update: async (args: { where: MongoDocument; data: MongoDocument; include?: MongoDocument }) => {
        guarded('update');
        touched.push(String(args.where.id));
        const row = await updateIn(messages).update(args);
        return args.include?.sender ? signed(row) : row;
      },
      updateMany: async ({ where, data }: { where: MongoDocument; data: MongoDocument }) => {
        const matched = messages.filter((row) => matchesMongoWhere(row, where));
        matched.forEach((row) => Object.assign(row, data));
        return { count: matched.length };
      },
    },
    messageStatusEntry: { findMany: findManyIn(receptions).findMany },
    notification: { updateMany: async () => ({ count: 0 }) },
    userMessageDeletion: { findMany: async () => [] },
    userConversationPreferences: { findMany: async () => [] },
    conversationShareLink: { findMany: async () => [] },
    userPreferences: { findMany: async () => (options.ghosts ?? []).map(({ userId }) => ({ userId, privacy: { showDeliveryReceipts: false } })) },
    userPreference: { findMany: async () => [] },
    userRelation: { findMany: async () => [] },
    friendRequest: { findMany: async () => [] },
    user: { findMany: async () => [], findUnique: async () => null },
    $runCommandRaw: startsTimersIn(messages),
  };
  const connectedUsers = new Map((options.online ?? []).map(({ userId }) => [userId, {}])) as never;

  const wire: Wire[] = [];
  const queued: Array<Record<string, any>> = [];
  const target = (rooms: readonly string[]): unknown => ({
    to: (more: string | string[]) => target([...rooms, ...[more].flat()]),
    except: () => target(rooms),
    emit: (event: string, payload: Record<string, any>) => { wire.push({ event, rooms, payload: JSON.parse(JSON.stringify(payload)) }); },
  });
  const manager = {
    broadcastMessage: async (message: Record<string, any>) => { wire.push({ event: SERVER_EVENTS.MESSAGE_NEW, rooms: [`conversation:${CONV}`], payload: message }); },
    getIO: () => { guarded('getIO'); return target([]) as { to(rooms: string | string[]): unknown }; },
    enqueueOfflineMessageMutation: async (params: Record<string, any>) => { queued.push(params); },
    startRewrittenLineLifetime: (line: never, conversationId: string) => startRewrittenLineLifetime({ prisma: prisma as never, connectedUsers }, line, conversationId),
  };
  const deps = { prisma: prisma as never, gateway: options.gateway === false ? null : ({ getManager: () => manager } as never) };

  const sets = (person: Person, seconds: number | null) => {
    conversation.messageLifetimeSeconds = seconds;
    return postRepeatableNotice(deps, {
      conversationId: CONV,
      actorUserId: person.userId,
      notice: { kind: 'message-lifetime', actor: { participantId: person.id, displayName: person.displayName }, seconds },
    });
  };

  const paints = (person: Person, change: 'set' | 'reset') => postRepeatableNotice(deps, {
    conversationId: CONV,
    actorUserId: person.userId,
    notice: { kind: 'conversation-background', actor: { participantId: person.id, displayName: person.displayName }, change },
  });

  return {
    wire, queued, touched, deps, sets, paints,
    breaks: (panne: Panne) => { broken.add(panne); },
    wait: (seconds: number) => { jest.setSystemTime(Date.now() + seconds * 1000); },
    at: (seconds: number) => new Date(START.getTime() + seconds * 1000),
    writes: (row: MongoDocument = {}) => {
      const message = {
        id: `m-${(written += 1)}`, conversationId: CONV, senderId: bob.id, content: 'on se voit où ?', messageType: 'text', messageSource: 'user',
        metadata: null, createdAt: now(), deletedAt: null, expiresAt: null, lifetimeEndsAt: null, attachments: [], userDeletions: [], ...row,
      };
      messages.push(message);
      return message;
    },
    renames: (person: Person) => postConversationNotice(
      { prisma: prisma as never },
      { conversationId: CONV, notice: { kind: 'conversation-renamed', actor: { participantId: person.id, displayName: person.displayName } } },
    ),
    receives: (person: Person, messageId: string) => {
      const row = messages.find(({ id }) => id === messageId) as MongoDocument;
      receptions.push({ messageId, participantId: person.id, deliveredAt: now() });
      return startMessageLifetimes(prisma as never, { conversationId: CONV, participantId: person.id, messages: [row as never], at: now() });
    },
    lines: () => messages.filter((row) => (row.metadata as { kind?: string } | null)?.kind === 'message-lifetime'),
    said: () => newestFirst({ deletedAt: null }).map((row) => plain(row.content)).reverse(),
    heard: (event: string) => wire.filter((entry) => entry.event === event),
  };
}

const NEW = SERVER_EVENTS.MESSAGE_NEW;
const EDITED = SERVER_EVENTS.MESSAGE_EDITED;
const LIST_ROW = SERVER_EVENTS.CONVERSATION_UPDATED;

describe('trois réglages de suite', () => {
  it('une seule ligne : la première naît, les deux suivantes la mettent à jour', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(5);
    await t.sets(awa, 12 * HOUR);
    t.wait(5);
    await t.sets(awa, 7 * DAY);

    expect(t.said()).toEqual(['Awa a réglé la durée de vie sur 7 jours']);
    expect(t.lines()[0]).toMatchObject({
      id: 'sys-1', createdAt: START, isEdited: false, editedAt: null, senderId: awa.id,
      metadata: { kind: 'message-lifetime', actor: { participantId: awa.id, displayName: 'Awa' }, seconds: 7 * DAY },
    });
    expect(t.heard(NEW)).toHaveLength(1);
    expect(t.heard(EDITED).map(({ payload }) => [payload.id, payload.metadata.seconds])).toEqual([['sys-1', 12 * HOUR], ['sys-1', 7 * DAY]]);
  });

  it('l’événement porte la ligne ENTIÈRE, que personne n’a « modifiée »', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(5);
    await t.sets(awa, 12 * HOUR);

    const [{ payload, rooms }] = t.heard(EDITED);
    expect(rooms).toContain(`conversation:${CONV}`);
    expect(payload).toMatchObject({
      id: 'sys-1', conversationId: CONV, senderId: awa.userId, messageType: 'system', messageSource: 'system', originalLanguage: 'fr',
      createdAt: START.toISOString(), updatedAt: t.at(5).toISOString(), isEdited: false, editedAt: t.at(5).toISOString(),
      metadata: { kind: 'message-lifetime', actor: { participantId: awa.id, displayName: 'Awa' }, seconds: 12 * HOUR },
      systemEvent: { key: 'system.message-lifetime', params: { actor: 'Awa', seconds: 12 * HOUR } },
      sender: { id: awa.id, userId: awa.userId, displayName: 'Awa', username: 'awa' },
      lifetimeSeconds: 12 * HOUR, lifetimeEndsAt: t.at(5 + 12 * HOUR).toISOString(),
    });
    expect(plain(payload.content)).toBe('Awa a réglé la durée de vie sur 12 h');
    expect(plain(payload.originalContent)).toBe(plain(payload.content));
    expect(payload).not.toHaveProperty('clientMessageId');
  });

  it('la ligne de liste suit, et un absent retrouvera la dernière version', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    await t.sets(awa, 12 * HOUR);

    const rows = t.heard(LIST_ROW);
    expect(rows.map(({ rooms }) => rooms).flat().sort()).toEqual(['user:u-awa', 'user:u-bob']);
    rows.forEach(({ payload }) => expect(payload).toMatchObject({
      conversationId: CONV, lastMessageId: 'sys-1', lastMessageAt: START.toISOString(), updatedBy: { id: awa.userId },
      lastMessageSystemEvent: { key: 'system.message-lifetime', params: { actor: 'Awa', seconds: 12 * HOUR } },
    }));
    expect(t.queued).toEqual([expect.objectContaining({ eventType: 'edited', messageId: 'sys-1', conversationId: CONV, actorUserId: awa.userId, atRest: false })]);
    expect(t.queued[0].payload.metadata.seconds).toBe(12 * HOUR);
  });

  it('revenue à sa valeur d’avant, la ligne reste et le dit', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    await t.sets(awa, null);
    expect(t.said()).toEqual(['Awa a désactivé la durée de vie des messages']);
    expect(t.lines()[0]).toMatchObject({ deletedAt: null, metadata: { seconds: null } });
  });

  it('envoyés sans attendre, ils ne font toujours qu’une ligne, dans leur ordre', async () => {
    const t = thread();
    await Promise.all([t.sets(awa, HOUR), t.sets(awa, 12 * HOUR), t.sets(awa, 7 * DAY)]);
    expect(t.lines()).toHaveLength(1);
    expect(t.lines()[0].metadata).toMatchObject({ seconds: 7 * DAY });
    expect(t.heard(NEW)).toHaveLength(1);
  });
});

describe('une ligne NEUVE dès que le fil a avancé', () => {
  type Thread = ReturnType<typeof thread>;
  it.each([
    ['quelqu’un a écrit depuis', (t: Thread) => t.writes()],
    ['la même personne a écrit depuis', (t: Thread) => t.writes({ senderId: awa.id })],
    ['l’autre membre l’a changée depuis', (t: Thread) => t.sets(bob, 2 * HOUR)],
    ['un autre avis de la même personne est venu depuis', (t: Thread) => t.renames(awa)],
    ['la ligne a été supprimée', (t: Thread) => { t.lines()[0].deletedAt = t.at(1); }],
    ['la ligne est arrivée à échéance', (t: Thread) => { t.wait(HOUR); }],
  ] as ReadonlyArray<[string, (t: Thread) => unknown]>)('%s', async (_since, happens) => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(1);
    await happens(t);
    t.wait(1);
    const before = t.heard(NEW).length;
    await t.sets(awa, 12 * HOUR);

    const [first, ...others] = t.lines();
    expect(first.metadata).toMatchObject({ seconds: HOUR });
    expect(others.at(-1)).toMatchObject({ senderId: awa.id, createdAt: new Date(), metadata: { seconds: 12 * HOUR } });
    expect(t.heard(NEW)).toHaveLength(before + 1);
    expect(t.heard(EDITED)).toEqual([]);
    expect(t.touched).toEqual([]);
  });
});

describe('la MÊME ligne, quand ce qui suit n’est pas dans le fil de tous', () => {
  it.each([
    ['un message supprimé', { deletedAt: new Date(START.getTime() + 1) }],
    ['un message arrivé à échéance', { lifetimeEndsAt: START }],
    ['un avis de capture, lu des seuls intéressés', { messageType: 'system', messageSource: 'system', expiresAt: new Date(START.getTime() + DAY * 1000), metadata: { kind: 'content-capture' } }],
    ['une ligne née masquée à quelqu’un', { userDeletions: [{ userId: bob.userId, deletedAt: BORN_MASKED_AT }] }],
  ] as ReadonlyArray<[string, MongoDocument]>)('%s ne révèle pas sa présence par une seconde ligne', async (_what, row) => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(1);
    t.writes(row);
    t.wait(1);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()).toHaveLength(1);
    expect(t.lines()[0].metadata).toMatchObject({ seconds: 12 * HOUR });
  });
});

it('une ligne qu’un membre a supprimée pour lui se met à jour pour les autres', async () => {
  const t = thread();
  await t.sets(awa, HOUR);
  t.lines()[0].userDeletions = [{ userId: bob.userId, deletedAt: START }];
  await t.sets(awa, 12 * HOUR);
  expect(t.lines()).toHaveLength(1);
});

describe('la ligne suit le réglage qu’elle annonce', () => {
  it('en groupe, elle repart du moment où elle change', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(600);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()[0]).toMatchObject({ lifetimeSeconds: 12 * HOUR, lifetimeStartedAt: t.at(600), lifetimeEndsAt: t.at(600 + 12 * HOUR) });
  });

  it('désactivée, elle n’a plus d’échéance, et l’événement le dit par des nuls', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    await t.sets(awa, null);
    expect(t.lines()[0]).toMatchObject({ lifetimeSeconds: null, lifetimeStartedAt: null, lifetimeEndsAt: null });
    expect(t.heard(EDITED)[0].payload).toMatchObject({ lifetimeSeconds: null, lifetimeEndsAt: null });
    t.wait(7 * DAY);
    await t.sets(awa, HOUR);
    expect(t.lines()).toHaveLength(1);
    expect(t.lines()[0]).toMatchObject({ lifetimeEndsAt: t.at(7 * DAY + HOUR) });
  });

  it('en directe, elle attend encore qui ne l’a pas reçue', async () => {
    const t = thread({ type: 'direct' });
    await t.sets(awa, HOUR);
    t.wait(60);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()[0]).toMatchObject({ lifetimeSeconds: 12 * HOUR, lifetimeStartedAt: null, lifetimeEndsAt: t.at(60 + 30 * DAY + 12 * HOUR) });
    // Elle ne dit pas sa durée sans son échéance : un client la compterait depuis la version d'avant, et la retirerait trop tôt.
    expect(t.heard(EDITED)[0].payload).toMatchObject({ lifetimeSeconds: null, lifetimeEndsAt: null });

    t.wait(60);
    await t.receives(bob, 'sys-1');
    expect(t.lines()[0]).toMatchObject({ lifetimeStartedAt: t.at(120), lifetimeEndsAt: t.at(120 + 12 * HOUR) });
  });

  it('en directe, déjà reçue, elle attend de nouveau : personne n’a encore reçu ce qu’elle dit maintenant', async () => {
    const t = thread({ type: 'direct' });
    await t.sets(awa, HOUR);
    t.wait(10);
    await t.receives(bob, 'sys-1');
    t.wait(50);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()[0]).toMatchObject({ lifetimeStartedAt: null, lifetimeEndsAt: t.at(60 + 30 * DAY + 12 * HOUR) });
  });
});

describe('en directe, une ligne réécrite repart quand le pair EN LIGNE la reçoit', () => {
  const rewrites = async (options: ThreadOptions) => {
    const t = thread({ type: 'direct', ...options });
    await t.sets(awa, HOUR);
    t.wait(10);
    await t.receives(bob, 'sys-1');
    t.wait(50);
    await t.sets(awa, 12 * HOUR);
    return t;
  };

  it('Bob a l’application ouverte : la durée court de l’instant où la nouvelle version l’atteint', async () => {
    const t = await rewrites({ online: [awa, bob] });
    expect(t.lines()[0]).toMatchObject({ lifetimeSeconds: 12 * HOUR, lifetimeStartedAt: t.at(60), lifetimeEndsAt: t.at(60 + 12 * HOUR) });
  });

  it('seule Awa l’a ouverte : la ligne attend toujours', async () => {
    const t = await rewrites({ online: [awa] });
    expect(t.lines()[0]).toMatchObject({ lifetimeStartedAt: null, lifetimeEndsAt: t.at(60 + 30 * DAY + 12 * HOUR) });
  });
});

describe('ce que la réécriture dit de la réception (#26334)', () => {
  it('Bob retient ses accusés : l’échéance, partie du changement, ne se dit pas à la conversation', async () => {
    const t = thread({ type: 'direct', ghosts: [bob] });
    await t.sets(awa, HOUR);
    t.wait(60);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()[0]).toMatchObject({ lifetimeStartedAt: t.at(60), lifetimeEndsAt: t.at(60 + 12 * HOUR) });
    expect(t.heard(EDITED)[0].payload).toMatchObject({ lifetimeSeconds: null, lifetimeEndsAt: null });
  });
});

describe('le fond commun suit la même règle (#26356)', () => {
  it('changé puis rétabli sans rien entre les deux : une ligne, qui dit le dernier geste', async () => {
    const t = thread();
    await t.paints(awa, 'set');
    expect(t.said()).toEqual(['Awa a changé le fond']);
    t.wait(5);
    await t.paints(awa, 'reset');

    expect(t.said()).toEqual(['Awa a rétabli le fond d’origine']);
    expect(t.heard(NEW)).toHaveLength(1);
    expect(t.heard(EDITED).map(({ payload }) => [payload.id, payload.metadata, payload.systemEvent])).toEqual([[
      'sys-1',
      { kind: 'conversation-background', actor: { participantId: awa.id, displayName: 'Awa' }, change: 'reset' },
      { key: 'system.conversation-background', params: { actor: 'Awa', state: 'reset' } },
    ]]);
  });

  it('une ligne de durée ne devient jamais une ligne de fond, ni l’inverse', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(1);
    await t.paints(awa, 'set');
    t.wait(1);
    await t.sets(awa, 12 * HOUR);
    expect(t.said()).toEqual(['Awa a réglé la durée de vie sur 1 h', 'Awa a changé le fond', 'Awa a réglé la durée de vie sur 12 h']);
    expect(t.heard(EDITED)).toEqual([]);
  });
});

describe('une conversation encore silencieuse (#14659)', () => {
  it('la mise à jour ne part que vers le créateur : ni la room, ni la liste, ni la file', async () => {
    const t = thread({ silent: true });
    await t.sets(awa, HOUR);
    await t.sets(awa, 12 * HOUR);
    expect(t.lines()).toHaveLength(1);
    expect(t.wire.map(({ event, rooms }) => [event, rooms])).toEqual([[NEW, ['user:u-awa']], [EDITED, ['user:u-awa']]]);
    expect(t.wire[1].payload.metadata.seconds).toBe(12 * HOUR);
    expect(t.queued).toEqual([]);
  });
});

describe('un avis est un accessoire du geste : rien ne le fait échouer', () => {
  it.each(['findMany', 'update'] as const)('%s en panne : une ligne neuve', async (panne) => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.breaks(panne);
    await expect(t.sets(awa, 12 * HOUR)).resolves.toMatchObject({ id: 'sys-2' });
    expect(t.lines().map((row) => (row.metadata as { seconds: number }).seconds)).toEqual([HOUR, 12 * HOUR]);
  });

  it.each(['count', 'getIO'] as const)('%s en panne : la ligne est à jour, personne n’est prévenu à tort', async (panne) => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.breaks(panne);
    await expect(t.sets(awa, 12 * HOUR)).resolves.toMatchObject({ id: 'sys-1' });
    expect(t.lines().map((row) => (row.metadata as { seconds: number }).seconds)).toEqual([12 * HOUR]);
    expect(t.heard(EDITED)).toEqual([]);
  });

  it('sans passerelle temps réel, la ligne se met à jour quand même', async () => {
    const t = thread({ gateway: false });
    await t.sets(awa, HOUR);
    await t.sets(awa, null);
    expect(t.said()).toEqual(['Awa a désactivé la durée de vie des messages']);
  });
});

describe('rewriteSystemNotice — la réécriture seule, pour qui a sa propre règle de regroupement (#26335)', () => {
  const trace = { kind: 'message-lifetime', actor: { participantId: awa.id, displayName: 'Awa' }, seconds: 90 * 60 };
  const rewrite = (t: ReturnType<typeof thread>, messageId: string) => rewriteSystemNotice(t.deps, {
    conversationId: CONV, messageId, senderParticipantId: awa.id, content: 'repli', metadata: trace, actorUserId: awa.userId,
  });

  it('réécrit la ligne qu’on lui désigne, même quand d’autres messages l’ont suivie', async () => {
    const t = thread();
    await t.sets(awa, HOUR);
    t.wait(1);
    t.writes();
    await expect(rewrite(t, 'sys-1')).resolves.toMatchObject({ id: 'sys-1', content: 'repli', metadata: trace });
    expect(t.heard(EDITED)).toHaveLength(1);
  });

  it.each([
    ['supprimée', { deletedAt: START }],
    ['arrivée à échéance', { lifetimeEndsAt: START }],
    ['écrite par une personne', { messageSource: 'user' }],
    ['signée par quelqu’un d’autre', { senderId: bob.id }],
    ['d’une autre conversation', { conversationId: '507f1f77bcf86cd7994390cc' }],
  ] as ReadonlyArray<[string, MongoDocument]>)('une ligne %s ne se touche pas : rien n’est écrit, rien ne part', async (_state, elsewhere) => {
    const t = thread();
    await t.sets(awa, HOUR);
    Object.assign(t.lines()[0], elsewhere);
    await expect(rewrite(t, 'sys-1')).resolves.toBeNull();
    expect(t.lines()).toHaveLength(1);
    expect(t.lines()[0].metadata).toMatchObject({ seconds: HOUR });
    expect(t.heard(EDITED)).toEqual([]);
  });
});
