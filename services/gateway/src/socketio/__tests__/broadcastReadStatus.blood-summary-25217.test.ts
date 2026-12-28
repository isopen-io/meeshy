/**
 * Une room servie AU TITRE DU SANG reçoit le résumé de CE lecteur (#25217) —
 * celui que REST lui servirait, jamais la copie d'éventail :
 *
 * - le Sang d'un acteur fantôme : sans lecteur, l'acteur n'est pas compté, le
 *   résumé d'un fil direct vaut `totalMembers: 0` et les clients le jettent ;
 * - un lecteur fantôme lié à l'acteur : il ne compte que ses Sangs, comme REST.
 *
 * Le VRAI moteur de résumés (`MessageReadStatusService`), la vraie loi des
 * niveaux et le vrai `PrivacyPreferencesService`, sur un monde en mémoire :
 * aucun double ne rend un résumé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { forgetOwedReceipts } from '../owedReceipts';
import { MessageReadStatusService } from '../../services/MessageReadStatusService';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';
import { bloodBondWorld, sangRelation, type WorldPrivacy } from '../../__tests__/helpers/blood-bond-world';

jest.mock('../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn<any>().mockResolvedValue(0),
  })),
}));

const CONVERSATION = '507f1f77bcf86cd799439701';
const MESSAGE = '507f1f77bcf86cd799439702';
const ACTOR = { participant: '507f1f77bcf86cd799439711', user: '507f1f77bcf86cd799439712' };
const SANG = { participant: '507f1f77bcf86cd799439713', user: '507f1f77bcf86cd799439714' };
const SENDER = { participant: '507f1f77bcf86cd799439715', user: '507f1f77bcf86cd799439716' };
const PEER = { participant: '507f1f77bcf86cd799439717', user: '507f1f77bcf86cd799439718' };

type Party = { readonly participant: string; readonly user: string };

const CREATED_AT = new Date('2026-12-01T10:00:00Z');
const DELIVERED_AT = new Date('2026-12-01T10:01:00Z');
const READ_AT = new Date('2026-12-01T10:02:00Z');

const GHOST = { showReadReceipts: false, showDeliveryReceipts: false };

type Summary = { readonly totalMembers: number; readonly deliveredCount: number; readonly readCount: number };
type Emission = {
  readonly event: string;
  readonly to: readonly string[];
  readonly except: readonly string[];
  readonly summary: Summary | undefined;
};

function makeIo() {
  const emissions: Emission[] = [];
  const open = (first: string | string[]) => {
    const to = [first].flat();
    const except: string[] = [];
    const chain = {
      to: (room: string | string[]) => (to.push(...[room].flat()), chain),
      except: (room: string | string[]) => (except.push(...[room].flat()), chain),
      emit: (event: string, payload: { summary?: Summary }) => (
        emissions.push({ event, to: [...to], except: [...except], summary: payload?.summary }), true
      ),
    };
    return chain;
  };
  return { emissions, io: { to: (room: string | string[]) => open(room) } };
}

const reaches = (emission: Emission, room: string) =>
  !emission.except.includes(room) && (emission.to.includes(room) || emission.to.includes(ROOMS.conversation(CONVERSATION)));

const counts = (summary: Summary | undefined) =>
  summary && { totalMembers: summary.totalMembers, deliveredCount: summary.deliveredCount, readCount: summary.readCount };

type Scene = {
  readonly parties: readonly Party[];
  readonly sender: Party;
  readonly actor: Party;
  readonly traced: readonly Party[];
  readonly privacy: WorldPrivacy;
  readonly type: 'read' | 'received';
  readonly exact?: boolean;
  readonly alreadyRead?: boolean;
  readonly bonded?: boolean;
  readonly source?: (engine: MessageReadStatusService) => Record<string, unknown>;
};

async function broadcast(scene: Scene) {
  const world = bloodBondWorld({
    users: scene.parties.map((party) => ({ id: party.user })),
    relations: scene.bonded === false ? [] : [sangRelation(ACTOR.user, SANG.user)],
    privacy: scene.privacy,
  });
  const message = { id: MESSAGE, createdAt: CREATED_AT, senderId: scene.sender.participant, conversationId: CONVERSATION };
  const rows = scene.parties.map((party) => ({ id: party.participant, userId: party.user }));
  const prisma = {
    ...world.prisma,
    message: {
      findMany: jest.fn<any>().mockResolvedValue([message]),
      findFirst: jest.fn<any>().mockResolvedValue(message),
    },
    participant: {
      findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) =>
        rows.filter((row) => !where.id || where.id.in.includes(row.id)).map((row) => ({ ...row })),
      ),
    },
    conversationReadCursor: { findMany: jest.fn<any>().mockResolvedValue([]), findUnique: jest.fn<any>().mockResolvedValue(null) },
    messageStatusEntry: {
      findMany: jest.fn<any>().mockResolvedValue(
        scene.traced.map((party) => ({
          messageId: MESSAGE,
          participantId: party.participant,
          deliveredAt: DELIVERED_AT,
          receivedAt: DELIVERED_AT,
          readAt: (scene.alreadyRead ?? scene.type === 'read') ? READ_AT : null,
        })),
      ),
    },
  };
  const engine = new MessageReadStatusService(prisma as never);
  const readStatusService = scene.source?.(engine) ?? {
    getLatestMessageSummary: engine.getLatestMessageSummary.bind(engine),
    getConversationReadStatuses: engine.getConversationReadStatuses.bind(engine),
    measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
  };
  const { io, emissions } = makeIo();
  await broadcastReadStatus(
    {
      io,
      privacyPreferencesService: new PrivacyPreferencesService(prisma as never),
      prisma: prisma as never,
      readStatusService,
    } as never,
    {
      conversationId: CONVERSATION,
      participantId: scene.actor.participant,
      userId: scene.actor.user,
      isAnonymous: false,
      type: scene.type,
      ...(scene.exact === false ? {} : { messageIds: [MESSAGE] }),
    },
  );
  const receipts = emissions.filter((e) => e.event === SERVER_EVENTS.READ_STATUS_UPDATED);
  return {
    receivedBy: (party: Party) => receipts.filter((e) => reaches(e, ROOMS.user(party.user))).map((e) => counts(e.summary)),
    badges: emissions.filter((e) => e.event === SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED),
  };
}

describe('read-status:updated — le résumé d’une room servie au titre du Sang est celui de son lecteur (#25217)', () => {
  const CUTOVER_ENV = 'EXACT_READ_TRACKING_SINCE';
  const cutoverOfThisRunner = process.env[CUTOVER_ENV];
  beforeEach(() => {
    clearPrivacyPreferencesCache();
    forgetOwedReceipts();
    delete process.env[CUTOVER_ENV];
  });
  afterAll(() => {
    if (cutoverOfThisRunner !== undefined) process.env[CUTOVER_ENV] = cutoverOfThisRunner;
  });

  const DIRECT = { parties: [ACTOR, SANG], sender: SANG, actor: ACTOR, traced: [ACTOR], privacy: { [ACTOR.user]: GHOST } };

  it('fil direct fantôme ↔ Sang : le Sang reçoit la lecture de l’acteur, comptée (lot exact)', async () => {
    const { receivedBy } = await broadcast({ ...DIRECT, type: 'read' });
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 1, deliveredCount: 1, readCount: 1 }]);
  });

  it('fil direct fantôme ↔ Sang : même chose sur le repli agrégé (dernier message)', async () => {
    const { receivedBy } = await broadcast({ ...DIRECT, type: 'read', exact: false });
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 1, deliveredCount: 1, readCount: 1 }]);
  });

  const GROUP = {
    parties: [ACTOR, SANG, SENDER, PEER],
    sender: SENDER,
    actor: ACTOR,
    traced: [ACTOR, PEER],
    privacy: { [SANG.user]: GHOST },
  };

  it('groupe : le lecteur fantôme lié ne reçoit que le compte de ses Sangs sur l’audience entière, un membre ordinaire l’éventail inchangé', async () => {
    const { receivedBy } = await broadcast({ ...GROUP, type: 'read' });
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 3, deliveredCount: 1, readCount: 1 }]);
    expect(receivedBy(SENDER)).toEqual([{ totalMembers: 2, deliveredCount: 2, readCount: 2 }]);
  });

  it('groupe, accusé de REMISE : le lecteur fantôme lié ne reçoit que la remise de ses Sangs', async () => {
    const { receivedBy } = await broadcast({ ...GROUP, type: 'received' });
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 3, deliveredCount: 1, readCount: 0 }]);
    expect(receivedBy(SENDER)).toEqual([{ totalMembers: 2, deliveredCount: 2, readCount: 0 }]);
  });

  const READ_HIDDEN = { showReadReceipts: false, showDeliveryReceipts: true };
  const SECOND_DEVICE = {
    parties: [ACTOR, SANG],
    sender: SANG,
    actor: ACTOR,
    traced: [ACTOR],
    privacy: { [SANG.user]: READ_HIDDEN },
    type: 'received' as const,
    alreadyRead: true,
  };

  it('remise d’un second appareil : le lecteur qui tait sa lecture, lié par le Sang, garde la lecture de son Sang', async () => {
    const { receivedBy } = await broadcast(SECOND_DEVICE);
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 1, deliveredCount: 1, readCount: 1 }]);
  });

  it('le même lecteur SANS lien reçoit toujours la copie masquée (#25121)', async () => {
    const { receivedBy } = await broadcast({ ...SECOND_DEVICE, bonded: false });
    expect(receivedBy(SANG)).toEqual([{ totalMembers: 1, deliveredCount: 1, readCount: 0 }]);
  });

  it('résumé illisible pour ce lecteur : rien ne part vers lui, l’éventail et la pastille de l’acteur partent', async () => {
    const failsForAViewer = (engine: MessageReadStatusService) => {
      const refuse = (viewer: unknown) => (viewer ? Promise.reject(new Error('mongo down')) : undefined);
      return {
        getLatestMessageSummary: (conversationId: string, viewer?: unknown) =>
          refuse(viewer) ?? engine.getLatestMessageSummary(conversationId),
        getConversationReadStatuses: (conversationId: string, ids: string[], floor: Date | null, viewer?: unknown) =>
          refuse(viewer) ?? engine.getConversationReadStatuses(conversationId, ids, floor),
        measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
      };
    };
    const { receivedBy, badges } = await broadcast({ ...GROUP, type: 'read', source: failsForAViewer });
    expect(receivedBy(SANG)).toEqual([]);
    expect(receivedBy(SENDER)).toEqual([{ totalMembers: 2, deliveredCount: 2, readCount: 2 }]);
    expect(badges.some((e) => e.to.includes(ROOMS.user(ACTOR.user)))).toBe(true);
  });
});
