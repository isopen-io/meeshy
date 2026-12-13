/**
 * #23697 — `GET /conversations/:id/participants/banned` : la liste des bannis
 * d'une conversation, que le modérateur lit pour lever un bannissement.
 *
 * Sans elle, aucun client ne retrouvait une personne bannie : la liste des
 * membres ne sert que les lignes ACTIVES, et le geste « Lever le
 * bannissement » n'était joignable que dans la seconde qui suivait le ban.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: jest.fn<any>().mockResolvedValue(null),
}));

import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { findFirstIn, findManyIn } from '../../helpers/mongo-where';
import { registerBannedParticipantsRoute, BANNED_PARTICIPANTS_PAGE } from '../../../routes/conversations/participants-banned';

const ACTOR_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd7994390aa';

type Row = Record<string, unknown>;

const bannedRow = (over: Row = {}): Row => ({
  id: 'part-banned',
  userId: '507f1f77bcf86cd799439022',
  type: 'user',
  role: 'member',
  displayName: 'Bob local',
  avatar: null,
  bannedAt: new Date('2026-12-01T10:00:00.000Z'),
  user: { username: 'bob', displayName: 'Bob', avatar: 'https://cdn/bob.png', email: 'bob@example.com', phoneNumber: '+33600000000' },
  ...over,
});

function makePrisma(options: { actor?: Row | null; rows?: readonly Row[] } = {}) {
  const findMany = jest.fn<any>(async () => options.rows ?? [bannedRow()]);
  const findFirst = jest.fn<any>(async () => (options.actor === undefined ? { id: 'part-actor', role: 'moderator' } : options.actor));
  return { participant: { findFirst, findMany } };
}

async function buildApp(prisma: ReturnType<typeof makePrisma>, platformRole = 'USER') {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const requiredAuth = async (req: any) => {
    req.authContext = { isAuthenticated: true, userId: ACTOR_ID, registeredUser: { id: ACTOR_ID, role: platformRole } };
  };
  registerBannedParticipantsRoute(app, prisma as any, requiredAuth);
  await app.ready();
  return app;
}

const list = async (prisma: ReturnType<typeof makePrisma>, platformRole?: string) => {
  const app = await buildApp(prisma, platformRole);
  const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}/participants/banned` });
  await app.close();
  return res;
};

describe('GET /conversations/:id/participants/banned — qui lit', () => {
  it('refuse 404 à qui ne participe pas, sans lire un seul banni', async () => {
    const prisma = makePrisma({ actor: null });
    const res = await list(prisma);
    expect(res.statusCode).toBe(404);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('refuse 403 à un simple membre, sans lire un seul banni', async () => {
    const prisma = makePrisma({ actor: { id: 'part-actor', role: 'member' } });
    const res = await list(prisma);
    expect(res.statusCode).toBe(403);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it("ouvre la liste à l'administrateur de la plateforme membre simple du fil", async () => {
    const prisma = makePrisma({ actor: { id: 'part-actor', role: 'member' } });
    const res = await list(prisma, 'ADMIN');
    expect(res.statusCode).toBe(200);
  });

  it("ne lit que l'acteur à la participation VIVANTE (actif, non banni) de CETTE conversation", async () => {
    const prisma = makePrisma();
    await list(prisma);
    expect(prisma.participant.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { conversationId: CONV_ID, userId: ACTOR_ID, ...PARTICIPATION_VIVANTE },
    }));
  });
});

describe('GET /conversations/:id/participants/banned — ce qui est servi', () => {
  it('ne lit que les lignes bannies de cette conversation, les plus récentes d’abord, bornées', async () => {
    const prisma = makePrisma();
    await list(prisma);
    expect(prisma.participant.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { conversationId: CONV_ID, bannedAt: { isSet: true, not: null } },
      orderBy: { bannedAt: 'desc' },
      take: BANNED_PARTICIPANTS_PAGE,
    }));
  });

  it("sert l'identité, la date du bannissement, et si l'acteur peut le lever", async () => {
    const res = await list(makePrisma());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: [{
        participantId: 'part-banned',
        userId: '507f1f77bcf86cd799439022',
        username: 'bob',
        displayName: 'Bob local',
        avatar: 'https://cdn/bob.png',
        role: 'member',
        bannedAt: '2026-12-01T10:00:00.000Z',
        canLift: true,
      }],
    });
  });

  it("ne sert rien de ce que la ligne porte À CÔTÉ : ni e-mail, ni téléphone, ni présence", async () => {
    const res = await list(makePrisma({ rows: [bannedRow({ isOnline: true, lastActiveAt: new Date() })] }));
    const served = JSON.stringify(res.json());
    expect(served).not.toContain('bob@example.com');
    expect(served).not.toContain('+33600000000');
    expect(served).not.toContain('isOnline');
    expect(served).not.toContain('lastActiveAt');
  });

  it('un banni de rang égal ou supérieur est listé, mais non levable par ce modérateur', async () => {
    const res = await list(makePrisma({ rows: [bannedRow({ role: 'moderator' }), bannedRow({ id: 'part-admin', role: 'admin' })] }));
    expect(res.json().data.map((b: Row) => b.canLift)).toEqual([false, false]);
  });

  it("un visiteur sans compte banni a userId nul et son nom de passage", async () => {
    const res = await list(makePrisma({ rows: [bannedRow({ id: 'part-guest', userId: null, type: 'anonymous', displayName: 'Visiteur', user: null })] }));
    expect(res.json().data[0]).toEqual(expect.objectContaining({ participantId: 'part-guest', userId: null, username: null, displayName: 'Visiteur', avatar: null }));
  });

  it("un nom local vide retombe sur celui du compte, puis sur l'identifiant", async () => {
    const res = await list(makePrisma({ rows: [bannedRow({ displayName: '  ' }), bannedRow({ id: 'p2', displayName: '', user: { username: 'carol', displayName: null, avatar: null } })] }));
    expect(res.json().data.map((b: Row) => b.displayName)).toEqual(['Bob', 'carol']);
  });

  it('aucun banni : une liste vide', async () => {
    const res = await list(makePrisma({ rows: [] }));
    expect(res.json()).toEqual({ success: true, data: [] });
  });
});

/**
 * Le monde qui ÉVALUE le `where` (audit adversarial, m1-m2) : les deux témoins
 * de forme ci-dessus figent le prédicat, ceux-ci le prouvent — un acteur
 * banni-mais-actif ne lit rien, une ligne sans `bannedAt` n'est jamais servie.
 */
describe('GET /conversations/:id/participants/banned — le monde évalué', () => {
  const ligne = (over: Row): Row => ({
    conversationId: CONV_ID, isActive: false, role: 'member', displayName: 'X', avatar: null, user: null, userId: null, ...over,
  });
  const world = (rows: Row[]) => {
    const { findMany } = findManyIn(rows);
    return { participant: { findFirst: findFirstIn(rows), findMany } };
  };

  it('un modérateur banni-mais-actif (ligne héritée) ne lit pas les bannis : 404', async () => {
    const res = await list(world([
      ligne({ id: 'p-actor', userId: ACTOR_ID, isActive: true, role: 'moderator', bannedAt: new Date('2026-11-01T00:00:00.000Z') }),
    ]) as any);
    expect(res.statusCode).toBe(404);
  });

  it("ne sert que les lignes bannies de CETTE conversation : ni absente, ni nulle, ni d'ailleurs", async () => {
    const res = await list(world([
      ligne({ id: 'p-actor', userId: ACTOR_ID, isActive: true, role: 'moderator' }),
      ligne({ id: 'p-banned', bannedAt: new Date('2026-12-01T10:00:00.000Z') }),
      ligne({ id: 'p-null', bannedAt: null }),
      ligne({ id: 'p-absent' }),
      ligne({ id: 'p-elsewhere', conversationId: '507f1f77bcf86cd7994390bb', bannedAt: new Date('2026-12-02T10:00:00.000Z') }),
    ]) as any);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((b: Row) => b.participantId)).toEqual(['p-banned']);
  });

  it('une ligne rendue sans date de bannissement est écartée, jamais un 500', async () => {
    const res = await list(makePrisma({ rows: [bannedRow({ bannedAt: null }), bannedRow({ id: 'p-ok' })] }));
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((b: Row) => b.participantId)).toEqual(['p-ok']);
  });
});
