/**
 * `POST /attachments/:attachmentId/status` — un média consulté par un sujet qui
 * RETIENT sa consommation (mode fantôme) part quand même, EN DIRECT, vers ses
 * Sangs (#25217).
 *
 * La feuille relue à la demande les sert déjà (`readerTraceGate`) ; le statut en
 * direct partait vers la seule room personnelle du sujet, sans exemption. La
 * loi est celle de `bloodBondedAmong` : lien RÉEL accordé des deux côtés, aucun
 * blocage, comptes utilisables, et ici participant VIVANT de la conversation.
 * Un mineur du Sang suit les règles du Sang (#25223).
 *
 * Le monde ÉVALUE chaque `where` ; seules les préférences et la ligne de pièce
 * jointe sont posées à la main.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

const mockMarkAudioAsListened = jest
  .fn<(...args: unknown[]) => Promise<{ position: number | null; complete: boolean }>>()
  .mockResolvedValue({ position: 30_000, complete: false });
jest.mock('../../../services/MessageReadStatusService', () => {
  const actual = jest.requireActual('../../../services/MessageReadStatusService') as Record<string, unknown>;
  return {
    ...actual,
    MessageReadStatusService: jest.fn().mockImplementation(() => ({
      markAudioAsListened: (...args: unknown[]) => mockMarkAudioAsListened(...args),
    })),
  };
});

import { registerMessagesWriteRoutes } from '../../../routes/messages-writes';
import type { MessagesRouteDeps } from '../../../routes/messages-shared';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { circleLink, messagingWorld, table, ADULT_BIRTH, MINOR_BIRTH, type CircleLink, type Row } from '../../helpers/messaging-circle-world';
import { relationStore } from '../../helpers/user-relation-store';

const CONV = 'cccccc0000000000000000b5';
const MESSAGE_ID = '507f1f77bcf86cd799439004';
const ATTACHMENT_ID = '507f1f77bcf86cd799439005';
const GHOST = '6400000000000000000000d1';
const SANG = '6400000000000000000000d2';
const AMI = '6400000000000000000000d3';
const SANG_SANS_ACCORD = '6400000000000000000000d4';
const SANG_MINEUR = '6400000000000000000000d5';

const LINKS: readonly CircleLink[] = [
  [GHOST, SANG, 'BLOOD'],
  [GHOST, AMI, 'FRIEND'],
  [GHOST, SANG_SANS_ACCORD, 'BLOOD'],
  [GHOST, SANG_MINEUR, 'BLOOD'],
];

const relationRows = (): Row[] =>
  LINKS.map((link, index) => {
    const row = circleLink(link, index);
    return link[1] === SANG_SANS_ACCORD ? { ...row, grantedByLow: 'CLOSE' } : row;
  });

function makeSocketDouble() {
  const emit = jest.fn();
  const rooms: string[] = [];
  const to = jest.fn((room: string) => {
    rooms.push(room);
    return { emit };
  });
  return { emit, to, rooms, manager: { getIO: () => ({ to }) } };
}

async function buildApp(options: { readonly withholds: boolean; readonly socket: ReturnType<typeof makeSocketDouble> }) {
  const members = [GHOST, SANG, AMI, SANG_SANS_ACCORD, SANG_MINEUR];
  const base = messagingWorld({
    users: members.map((id) => ({ id, birthDate: id === SANG_MINEUR ? MINOR_BIRTH : ADULT_BIRTH })),
    participants: members.map((userId, index) => ({
      id: `pd${String(index).padStart(22, '0')}`,
      conversationId: CONV,
      userId,
      isActive: true,
    })),
  });
  const relations = relationStore({ relations: relationRows() });
  const relationReads = jest.fn(relations.prisma.userRelation.findMany);
  const ghostParticipant = { id: 'pd0000000000000000000000', userId: GHOST };
  const prisma = {
    ...base.prisma,
    ...relations.prisma,
    userRelation: { ...relations.prisma.userRelation, findMany: relationReads },
    messageAttachment: {
      findFirst: jest.fn(async () => ({
        id: ATTACHMENT_ID,
        messageId: MESSAGE_ID,
        message: { id: MESSAGE_ID, conversationId: CONV, conversation: { participants: [ghostParticipant] } },
      })),
    },
    userPreferences: table(options.withholds ? [{ userId: GHOST, privacy: { showMediaConsumption: false } }] : []),
    userPreference: table([]),
  };

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const deps = {
    prisma,
    requiredAuth: async (request: { authContext?: unknown }) => {
      request.authContext = { type: 'registered', userId: GHOST, isAuthenticated: true, hasFullAccess: true };
    },
    attachmentService: {},
    translationService: undefined,
    socketIOHandler: { getManager: () => options.socket.manager },
    trackingLinkService: {},
  } as unknown as MessagesRouteDeps;
  registerMessagesWriteRoutes(app, deps);
  await app.ready();
  return { app, relationReads };
}

const listen = (app: FastifyInstance) =>
  app.inject({
    method: 'POST',
    url: `/attachments/${ATTACHMENT_ID}/status`,
    payload: { action: 'listened', playPositionMs: 30_000, durationMs: 60_000, complete: false },
  });

describe('POST /attachments/:attachmentId/status — le média consulté d’un fantôme part vers ses Sangs (#25217)', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    jest.clearAllMocks();
    clearPrivacyPreferencesCache();
  });

  afterEach(async () => {
    await app?.close();
    app = null;
    clearPrivacyPreferencesCache();
  });

  it('sujet fantôme : ses appareils ET son Sang reçoivent le statut, avec sa charge', async () => {
    const socket = makeSocketDouble();
    ({ app } = await buildApp({ withholds: true, socket }));

    const res = await listen(app);

    expect(res.statusCode).toBe(200);
    expect(socket.rooms).toEqual(expect.arrayContaining([ROOMS.user(GHOST), ROOMS.user(SANG)]));
    expect(socket.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.ATTACHMENT_STATUS_UPDATED,
      expect.objectContaining({ attachmentId: ATTACHMENT_ID, userId: GHOST, action: 'listened', playPositionMs: 30_000 }),
    );
    expect(socket.emit).toHaveBeenCalledTimes(socket.rooms.length);
  });

  it('sujet fantôme : un ami ordinaire ne reçoit rien, et rien ne part dans la room de la conversation', async () => {
    const socket = makeSocketDouble();
    ({ app } = await buildApp({ withholds: true, socket }));

    await listen(app);

    expect(socket.rooms).not.toContain(ROOMS.user(AMI));
    expect(socket.rooms).not.toContain(ROOMS.conversation(CONV));
  });

  it('sujet fantôme : un Sang dont l’accord n’est pas tenu des deux côtés ne reçoit rien', async () => {
    const socket = makeSocketDouble();
    ({ app } = await buildApp({ withholds: true, socket }));

    await listen(app);

    expect(socket.rooms).not.toContain(ROOMS.user(SANG_SANS_ACCORD));
  });

  it('sujet fantôme : un mineur du Sang reçoit comme le Sang (la loi n’y lit pas l’âge, #25223)', async () => {
    const socket = makeSocketDouble();
    ({ app } = await buildApp({ withholds: true, socket }));

    await listen(app);

    expect(socket.rooms).toContain(ROOMS.user(SANG_MINEUR));
    expect([...socket.rooms].sort()).toEqual([ROOMS.user(GHOST), ROOMS.user(SANG), ROOMS.user(SANG_MINEUR)].sort());
  });

  it('non-régression — sujet qui partage : la room de la conversation seule, et aucun lien de Sang n’est lu', async () => {
    const socket = makeSocketDouble();
    let relationReads: jest.Mock;
    ({ app, relationReads } = await buildApp({ withholds: false, socket }));

    await listen(app);

    expect(socket.rooms).toEqual([ROOMS.conversation(CONV)]);
    expect(relationReads).not.toHaveBeenCalled();
  });
});
