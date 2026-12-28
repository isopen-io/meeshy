/**
 * #26215 — désigner un message par son seul identifiant pour le lire, voter, le modifier ou le supprimer : un message
 * que l'historique du lecteur ne lui ouvre pas répond exactement ce que répond un identifiant inconnu, et rien ne s'écrit.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  AUTHOR, CONV, FLOORED, MESSAGE, POLL, READER, TEXT, USER, WRITTEN_AT, at, authenticate, database, expectHiddenAnswersAsUnknown, hidden, knock, participant,
  type Door, type Row, type World,
} from '../helpers/hidden-message-world';

jest.mock('../../utils/conversation-id-cache', () => ({ resolveConversationId: jest.fn(async (_p: unknown, id: string) => id) }));

import { registerDeleteMessageRoute } from '../../routes/conversations/messages-advanced-delete';
import { registerEditMessagePatchRoute, registerEditMessagePutRoute } from '../../routes/conversations/messages-advanced-edit';
import { registerPollRoutes } from '../../routes/conversations/polls';
import { registerMessagesReadRoutes } from '../../routes/messages-reads';
import { registerMessagesWriteRoutes } from '../../routes/messages-writes';
import { admitMessageDelete } from '../../services/messaging/messageDeleteAdmission';
import { admitMessageEdit } from '../../services/messaging/messageEditAdmission';
import { idsOpenedByHistory, messageOpenedByHistory } from '../../services/messaging/messageReadAccess';
import { pollEmitterFromIO } from '../../services/polls/pollService';
import { MessageHandler } from '../../socketio/handlers/MessageHandler';

const polls: Door['register'] = (app, prisma) => registerPollRoutes(app, prisma, authenticate, () => ({}) as never, null);
const TEXT_DOORS: readonly Door[] = [
  { name: 'lire les traductions', register: (app, prisma) => registerMessagesReadRoutes(app, { prisma, requiredAuth: authenticate, readerAuth: authenticate } as never), request: { method: 'GET', url: `/messages/${MESSAGE}/translations` } },
  { name: 'lire un sondage', register: polls, request: { method: 'GET', url: `${at}/poll` } },
  { name: 'voter', register: polls, request: { method: 'PUT', url: `${at}/poll/vote`, payload: { optionIds: ['o1'] } } },
  { name: 'retirer son vote', register: polls, request: { method: 'DELETE', url: `${at}/poll/vote` } },
  { name: 'clore un sondage', register: polls, request: { method: 'POST', url: `${at}/poll/close` } },
];

/** Les messages d'autrui : le refus « pas le vôtre » dirait que le message existe. */
const writing: Door['register'] = (app, prisma) => registerMessagesWriteRoutes(app, { prisma, requiredAuth: authenticate } as never);
const edition = { content: 'autre texte' };
const OTHERS_MESSAGE_DOORS: readonly Door[] = [
  { name: 'modifier (conversation)', register: (app, prisma) => registerEditMessagePutRoute(app, prisma, authenticate, {} as never), request: { method: 'PUT', url: at, payload: edition } },
  { name: 'modifier (PATCH)', register: (app, prisma) => registerEditMessagePatchRoute(app, prisma, authenticate, {} as never), request: { method: 'PATCH', url: `/messages/${MESSAGE}`, payload: edition } },
  { name: 'supprimer (conversation)', register: (app, prisma) => registerDeleteMessageRoute(app, prisma, authenticate, {} as never), request: { method: 'DELETE', url: at } },
  { name: 'supprimer', register: writing, request: { method: 'DELETE', url: `/messages/${MESSAGE}` } },
];

describe.each([['texte', TEXT_DOORS], ['message d’autrui', OTHERS_MESSAGE_DOORS]] as const)('un message caché répond comme un message inconnu — %s (#26215)', (_family, doors) => {
  it.each(doors.map((door) => [door.name, door] as const))('%s', (_name, door) => expectHiddenAnswersAsUnknown(door));
});

/** Le rang de modérateur DANS la conversation ne lève pas le plancher, et donne pourtant le droit de retirer le message d'autrui. */
const MODERATOR = { role: 'moderator' };
const MODERATED: readonly Door[] = [
  ...OTHERS_MESSAGE_DOORS,
  ...OTHERS_MESSAGE_DOORS.filter(({ request }) => request.method === 'DELETE').map((door) => ({ ...door, name: `${door.name}, motif donné`, request: { ...door.request, payload: { reason: 'hors sujet' } } })),
];
it.each(MODERATED.map((door) => [door.name, door] as const))('%s : un modérateur sous plancher reçoit la réponse d’un message inconnu (#26215)', (_name, door) => expectHiddenAnswersAsUnknown(door, MODERATOR));

describe('l’admission partagée des modifications et des suppressions (#26215)', () => {
  const sealed = { isViewOnce: false, effectFlags: 0, isEncrypted: false, encryptionMode: null, attachments: [], messageType: 'text', metadata: null, conversationId: CONV, authorUserId: 'u-author' };
  const conversation = { isActive: true, closedAt: null, type: 'group', encryptionMode: null };
  const edit = (reader: Row, createdAt: Date | null = WRITTEN_AT) =>
    admitMessageEdit({ prisma: database({ reader, message: hidden() }).prisma, editorUserId: USER, message: { ...sealed, conversation, createdAt } });
  const remove = (reader: Row, createdAt: Date | null = WRITTEN_AT) =>
    admitMessageDelete({ prisma: database({ reader, message: hidden() }).prisma, deleterUserId: USER, message: { ...sealed, createdAt } });

  it.each([{}, { role: 'moderator' }])('sous plancher, le message d’autrui est caché avant tout jugement du rôle — %j', async (rank) => {
    expect(await edit({ ...FLOORED, ...rank })).toEqual({ admitted: false, reason: 'hidden-by-history' });
    expect(await remove({ ...FLOORED, ...rank })).toEqual({ admitted: false, hidden: true });
  });

  it('un lien d’entrée échu ne lève pas le plancher', async () => {
    const byDeadLink = { role: 'moderator', shareLinkId: 'l1', permissions: null };
    const { prisma } = database({ reader: byDeadLink, message: hidden() });
    const conversationShareLink = { findUnique: async () => ({ id: 'l1', allowViewHistory: false, expiresAt: new Date('2026-10-11T00:00:00.000Z') }) };
    const base = { participant: prisma.participant, user: prisma.user, conversation: prisma.conversation, conversationShareLink } as never;
    expect(await admitMessageDelete({ prisma: base, deleterUserId: USER, message: { ...sealed, createdAt: WRITTEN_AT } })).toEqual({ admitted: false, hidden: true });
    expect(await admitMessageEdit({ prisma: base, editorUserId: USER, message: { ...sealed, conversation, createdAt: WRITTEN_AT } })).toEqual({ admitted: false, reason: 'hidden-by-history' });
  });

  it('un message sans date lisible est caché dès qu’un plancher existe', async () => {
    expect(await edit(FLOORED, null)).toEqual({ admitted: false, reason: 'hidden-by-history' });
    expect(await remove({ ...FLOORED, role: 'moderator' }, null)).toEqual({ admitted: false, hidden: true });
  });

  it('l’équipe de modération de la plateforme n’a pas de plancher : elle lit et modère ce message', async () => {
    const staff = { ...FLOORED, user: { role: 'MODERATOR' } };
    expect(await messageOpenedByHistory(database({ reader: staff, message: hidden() }).prisma, { kind: 'user', userId: USER }, MESSAGE)).not.toBeNull();
    expect(await edit(staff)).toMatchObject({ admitted: true, asModerator: true });
    expect(await remove(staff)).toMatchObject({ admitted: true, byModeration: true });
  });

  it('au-dessus du plancher, chaque rang retrouve ses droits', async () => {
    expect(await edit({ ...FLOORED, role: 'moderator' }, new Date('2026-11-01T00:00:00.000Z'))).toEqual({ admitted: false, reason: 'not-author' });
    expect(await remove({ ...FLOORED, role: 'moderator' }, new Date('2026-11-01T00:00:00.000Z'))).toMatchObject({ admitted: true });
  });
});

describe('par la socket (#26215)', () => {
  it.each(['handleMessageEdit', 'handleMessageDelete'] as const)('socket, %s sur le message d’autrui : la réponse d’un message inconnu', async (gesture) => {
    const answer = async (world: World) => {
      const { prisma, writes } = database(world);
      const socket: any = { id: 's1', emit: jest.fn() };
      const handler = new MessageHandler({ prisma, stats: { messages_processed: 0, errors: 0 }, connectedUsers: new Map([[USER, { id: USER, userId: USER, isAnonymous: false }]]), socketToUser: new Map([['s1', USER]]) } as never);
      const ack = jest.fn();
      await handler[gesture](socket, { messageId: MESSAGE, ...(gesture === 'handleMessageEdit' ? edition : {}) } as never, ack as never);
      return { ack: ack.mock.calls, emitted: socket.emit.mock.calls, writes };
    };
    const unknown = await answer({ reader: FLOORED, message: null });
    expect(await answer({ reader: FLOORED, message: hidden() })).toEqual(unknown);
    expect(await answer({ reader: { ...FLOORED, ...MODERATOR }, message: hidden() })).toEqual(unknown);
    expect(unknown.ack).toHaveLength(1);
    if (gesture === 'handleMessageDelete') expect(await answer({ reader: {}, message: hidden() })).not.toEqual(unknown);
  });
});

it.each(TEXT_DOORS.map((door) => [door.name, door] as const))('%s : qui est parti ou banni reste refusé en 403 (#26215)', async (_name, door) => {
  const { statusCode, body, writes } = await knock(door, { reader: null, message: hidden() });
  expect({ statusCode, writes }).toEqual({ statusCode: 403, writes: [] });
  expect(body).not.toMatch(/4271/);
});

it('modifier par identifiant seul rend le même refus dans les trois cas (#26215)', async () => {
  const door: Door = { name: 'modifier', register: writing, request: { method: 'PUT', url: `/messages/${MESSAGE}`, payload: edition } };
  const unknown = await knock(door, { reader: FLOORED, message: null });
  expect(unknown.statusCode).toBe(404);
  expect(await knock(door, { reader: FLOORED, message: hidden() })).toEqual(unknown);
  expect(await knock(door, { reader: {}, message: hidden() })).toEqual(unknown);
});

describe('la garde d’un geste (#26215)', () => {
  const reader = { kind: 'user', userId: USER } as const;
  const opens = (world: Row | null) => messageOpenedByHistory(database({ reader: world, message: hidden() }).prisma, reader, MESSAGE);

  it('ouvre à qui a l’historique, un octroi antérieur, ou la charge de la conversation', async () => {
    for (const world of [{}, { historyVisibleFrom: new Date('2026-09-01T00:00:00.000Z') }, { ...FLOORED, role: 'admin' }]) {
      expect(await opens(world)).toEqual({ conversationId: CONV, createdAt: WRITTEN_AT, participantId: READER });
    }
  });

  it('ferme sous le plancher, sans participation vivante, sans lecteur et sur un identifiant mal formé', async () => {
    const { prisma } = database({ reader: {}, message: hidden() });
    expect(await opens(FLOORED)).toBeNull();
    expect(await opens(null)).toBeNull();
    expect(await messageOpenedByHistory(prisma, null, MESSAGE)).toBeNull();
    expect(await messageOpenedByHistory(prisma, reader, 'cid_1234')).toBeNull();
  });

  it('un message inconnu coûte la même lecture de participation qu’un message caché', async () => {
    const { prisma } = database({ reader: FLOORED, message: null });
    const findFirst = jest.fn(async () => null);
    await messageOpenedByHistory({ message: prisma.message, conversationShareLink: prisma.conversationShareLink, participant: { findFirst } } as never, reader, MESSAGE);
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('un lot lit une participation par conversation, et n’ouvre que ce qui suit le plancher', async () => {
    const findFirst = jest.fn(async () => participant(FLOORED));
    const messages = [{ id: 'below', conversationId: CONV, createdAt: WRITTEN_AT }, { id: 'above', conversationId: CONV, createdAt: new Date('2026-11-01T00:00:00.000Z') }];
    expect([...(await idsOpenedByHistory({ participant: { findFirst } } as never, reader, messages))]).toEqual(['above']);
    expect(findFirst).toHaveBeenCalledTimes(1);
  });
});

describe('les décomptes d’un sondage (#26215)', () => {
  const results = { pollId: POLL, messageId: MESSAGE, conversationId: CONV, question: TEXT, options: [] } as never;
  const announce = async (reader: Row, prismaOver: Row = {}) => {
    const emitted: Array<{ rooms: unknown; except: string[]; event: string }> = [];
    const io: any = { to: (rooms: unknown) => { const except: string[] = []; const target: any = { except: (room: string | string[]) => { except.push(...[room].flat()); return target; }, emit: (event: string) => { emitted.push({ rooms, except, event }); } }; return target; } };
    const { prisma } = database({ reader, message: hidden() });
    const emitter = pollEmitterFromIO({ message: prisma.message, participant: prisma.participant, conversationShareLink: prisma.conversationShareLink, userMessageDeletion: prisma.userMessageDeletion, messageStatusEntry: prisma.messageStatusEntry, ...prismaOver } as never, io);
    const poll = { conversationId: CONV, messageId: MESSAGE };
    await emitter.voted(poll, async () => results);
    await emitter.closed(poll, async () => results);
    return emitted;
  };

  it('ne partent pas vers qui le sondage est caché', async () => {
    const emitted = await announce(FLOORED);
    expect(emitted.map(({ event }) => event)).toEqual(['poll:voted', 'poll:closed']);
    for (const { except } of emitted) expect(except).toEqual([`user:${USER}`]);
  });

  it('partent à toute la conversation quand personne n’est sous plancher', async () => {
    expect((await announce({})).map(({ except }) => except)).toEqual([[], []]);
  });

  it('se lisent après l’audience, et un sondage fermé entre-temps ne s’annonce plus ouvert', async () => {
    const order: string[] = [];
    const io: any = { to: () => ({ emit: () => { order.push('emit'); } }) };
    const { prisma } = database({ reader: {}, message: hidden() });
    const participants = { findMany: async () => { order.push('audience'); return []; } };
    const emitter = pollEmitterFromIO({ message: prisma.message, participant: participants, conversationShareLink: prisma.conversationShareLink, userMessageDeletion: prisma.userMessageDeletion, messageStatusEntry: prisma.messageStatusEntry } as never, io);
    await emitter.voted({ conversationId: CONV, messageId: MESSAGE }, async () => { order.push('décompte'); return results; });
    expect(order.slice(-2)).toEqual(['décompte', 'emit']);
    expect(order.indexOf('audience')).toBeLessThan(order.indexOf('décompte'));
    order.length = 0;
    await emitter.voted({ conversationId: CONV, messageId: MESSAGE }, async () => null);
    expect(order).not.toContain('emit');
  });

  it('ne partent pas du tout quand l’audience ne se lit pas', async () => {
    expect(await announce({}, { participant: { findMany: async () => { throw new Error('base indisponible'); } } })).toEqual([]);
  });
});

describe('supprimer son message après être parti ou avoir été banni (#26215)', () => {
  it('la suppression passe, et la réponse ne rend aucun contenu', async () => {
    const door: Door = {
      name: 'supprimer', request: { method: 'DELETE', url: at },
      register: (app, prisma) => registerDeleteMessageRoute(app, prisma, authenticate as never, { attachmentService: { deleteAttachment: async () => undefined } } as never),
    };
    const { statusCode, body, writes } = await knock(door, { reader: null, message: hidden({ sender: { id: AUTHOR, userId: USER } }) });
    expect(statusCode).toBe(200);
    expect(writes).toContain('message.update');
    expect(JSON.parse(body)).toEqual({ success: true, data: { messageId: MESSAGE, deleted: true, meta: expect.anything() } });
    expect(body).not.toMatch(/4271|Équipe|Zoé/);
  });
});
