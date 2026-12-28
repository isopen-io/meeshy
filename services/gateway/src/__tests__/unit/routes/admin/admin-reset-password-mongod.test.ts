/**
 * Le mot de passe d'un membre réinitialisé par l'administration, sur un MongoDB RÉEL : ses sessions se ferment et son
 * verrou se lève, comme par « mot de passe oublié ». Une suspension, elle, garde les lignes de session : `isActive`
 * ferme déjà l'accès, et le membre retrouve ses appareils à son retour.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { userAdminRoutes } from '../../../../routes/admin/users';
import { initSessionService } from '../../../../services/SessionService';
import { verifyPassword } from '../../../../utils/password-hash';

jest.setTimeout(120_000);

const ADMIN_ID = 'a'.repeat(24);
const MEMBER_ID = 'b'.repeat(24);
const OTHER_ID = 'c'.repeat(24);
const NEW_PASSWORD = 'Kx7#pQ2!vL9@zR4$wN6%';
const AT = { $date: '2026-09-01T00:00:00.000Z' };
const LATER = { $date: '2099-01-01T00:00:00.000Z' };

describeWithMongod('réinitialiser le mot de passe d’un membre, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  const cutSockets = jest.fn();

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('admin_reset'));
    initSessionService(prisma);
    app = Fastify({ logger: false });
    app.decorate('prisma', prisma as never);
    app.decorate('socketIOHandler', {
      getManager: () => ({ getIO: () => ({ in: (room: string) => ({ fetchSockets: async () => [{ rooms: [], emit: jest.fn(), disconnect: () => cutSockets(room) }] }) }) }),
    } as never);
    app.decorate('authenticate', async (request: { authContext?: unknown }) => {
      request.authContext = { isAuthenticated: true, registeredUser: { id: ADMIN_ID, role: 'BIGBOSS', username: 'chef' }, userId: ADMIN_ID };
    });
    await app.register(userAdminRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  beforeEach(async () => {
    cutSockets.mockClear();
    await prisma.$runCommandRaw({ delete: 'User', deletes: [{ q: {}, limit: 0 }] });
    await prisma.$runCommandRaw({ delete: 'UserSession', deletes: [{ q: {}, limit: 0 }] });
    const account = (_id: string, username: string, more: Record<string, unknown>) => ({
      _id: { $oid: _id }, username, email: `${username}@example.com`, firstName: 'A', lastName: 'B', role: 'USER', isActive: true,
      isOnline: false, systemLanguage: 'fr', createdAt: AT, updatedAt: AT, lastActiveAt: AT, ...more,
    });
    await prisma.$runCommandRaw({
      insert: 'User',
      documents: [
        account(MEMBER_ID, 'membre', { password: 'ancien', failedLoginAttempts: 5, lockedUntil: LATER, lockedReason: 'trop d’essais' }),
        account(OTHER_ID, 'autre', {}),
      ],
    } as never);
    await prisma.$runCommandRaw({
      insert: 'UserSession',
      documents: [MEMBER_ID, MEMBER_ID, OTHER_ID].map((userId, index) => ({
        userId: { $oid: userId }, sessionToken: `jeton-${index}`, isValid: true, isMobile: false, isTrusted: false, createdAt: AT, lastActivityAt: AT, expiresAt: LATER,
      })),
    } as never);
  });

  const openSessions = (userId: string) => prisma.userSession.count({ where: { userId, isValid: true } });
  const reset = () => app.inject({
    method: 'POST', url: `/admin/users/${MEMBER_ID}/reset-password`, payload: { newPassword: NEW_PASSWORD, reason: 'Compte signalé volé' },
  });

  it('ferme en base chaque session du membre, et elles seules, puis coupe ses connexions', async () => {
    const response = await reset();

    expect(response.statusCode).toBe(200);
    expect(await openSessions(MEMBER_ID)).toBe(0);
    expect(await openSessions(OTHER_ID)).toBe(1);
    expect(await prisma.userSession.findFirst({ where: { userId: MEMBER_ID }, select: { invalidatedReason: true, invalidatedAt: true } }))
      .toEqual({ invalidatedReason: 'admin_revoke', invalidatedAt: expect.any(Date) });
    expect(cutSockets).toHaveBeenCalledTimes(1);
  });

  it('lève le verrou des essais ratés et date le changement', async () => {
    await reset();

    const { password, ...state } = await prisma.user.findUniqueOrThrow({
      where: { id: MEMBER_ID },
      select: { password: true, failedLoginAttempts: true, lockedUntil: true, lockedReason: true, lastPasswordChange: true },
    });
    expect(state).toEqual({ failedLoginAttempts: 0, lockedUntil: null, lockedReason: null, lastPasswordChange: expect.any(Date) });
    expect(await verifyPassword(NEW_PASSWORD, password as string)).toBe(true);
  });

  it('une suspension coupe les connexions et garde les lignes de session', async () => {
    const response = await app.inject({ method: 'PATCH', url: `/admin/users/${MEMBER_ID}`, payload: { isActive: false, reason: 'Suspension courte' } });

    expect(response.statusCode).toBe(200);
    expect(cutSockets).toHaveBeenCalledTimes(1);
    expect(await openSessions(MEMBER_ID)).toBe(2);
  });
});
