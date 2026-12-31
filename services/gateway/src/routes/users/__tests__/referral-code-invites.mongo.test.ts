/**
 * Le code de parrainage d'un compte (`ref_…`) INVITE : saisi à l'inscription, il
 * nomme son propriétaire, et le nouveau compte devient son filleul (#6585). Il
 * reste le code du compte, pas une campagne : ni la liste des liens d'invitation
 * ni le lien courant du profil ne le rendent.
 *
 * Les VRAIES routes et la vraie conversion, sur un MongoDB RÉEL.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';

jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../packages/shared/prisma/client'));

import affiliateRoutes from '../../affiliate';
import { getReferralCode } from '../referral-code';
import { getAffiliateToken } from '../devices';
import { AffiliateTrackingService } from '../../../services/AffiliateTrackingService';

jest.setTimeout(120_000);

describeWithMongod('un code de parrainage invite, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  let caller = '';
  let people = 0;

  const person = async (displayName: string) => {
    people += 1;
    return (await prisma.user.create({
      data: { username: `personne_${people}`, firstName: 'Zoé', lastName: 'Martin', displayName, email: `p${people}@example.org`, password: 'x' },
      select: { id: true },
    })).id;
  };
  const as = async (userId: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
    caller = userId;
    const answer = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    return { status: answer.statusCode, data: answer.json().data };
  };
  const codeOf = async (userId: string): Promise<string> => (await as(userId, 'GET', '/users/me/referral-code')).data.referralCode;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('referral_code'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', (async (request: FastifyRequest) => {
      Object.assign(request, {
        authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: caller, registeredUser: { id: caller, role: 'USER' } },
      });
    }) as never);
    await affiliateRoutes(app);
    await getReferralCode(app);
    await getAffiliateToken(app);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('saisi à l’inscription, il nomme son propriétaire', async () => {
    const zoe = await person('Zoé');
    const code = await codeOf(zoe);

    const { data } = await as('', 'GET', `/affiliate/validate/${code}`);

    expect(data).toMatchObject({ isValid: true, affiliateUser: { id: zoe, displayName: 'Zoé' } });
  });

  it('le nouveau compte devient le filleul de son propriétaire', async () => {
    const zoe = await person('Zoé');
    const code = await codeOf(zoe);
    const newcomer = await person('Léo');

    const converted = await AffiliateTrackingService.convertAffiliateVisit(prisma, code, newcomer);

    expect(converted.success).toBe(true);
    expect(await prisma.affiliateRelation.findMany({ where: { referredUserId: newcomer }, select: { affiliateUserId: true, status: true } }))
      .toEqual([{ affiliateUserId: zoe, status: 'completed' }]);
  });

  it('un code rendu avant d’inviter se met à inviter dès que son propriétaire le relit', async () => {
    const zoe = await person('Zoé');
    await prisma.user.update({ where: { id: zoe }, data: { referralCode: 'ref_ancien01' }, select: { id: true } });

    expect(await codeOf(zoe)).toBe('ref_ancien01');

    expect((await as('', 'GET', '/affiliate/validate/ref_ancien01')).data.isValid).toBe(true);
  });

  it('dix lectures simultanées rendent un seul code, et n’ouvrent qu’une invitation', async () => {
    const zoe = await person('Zoé');

    const codes = await Promise.all(Array.from({ length: 10 }, () => codeOf(zoe)));

    expect(new Set(codes).size).toBe(1);
    expect(await prisma.affiliateToken.count({ where: { createdBy: zoe } })).toBe(1);
  });

  it('un code que personne ne porte n’invite pas', async () => {
    expect((await as('', 'GET', '/affiliate/validate/ref_personne')).data).toEqual({ isValid: false });
  });

  it('il ne se mêle pas aux liens d’invitation créés par son propriétaire', async () => {
    const zoe = await person('Zoé');
    const created = await as(zoe, 'POST', '/affiliate/tokens', { name: 'Ma campagne' });
    const campaign = (await prisma.affiliateToken.findFirstOrThrow({ where: { createdBy: zoe } })).token;
    await codeOf(zoe);

    const listed = await as(zoe, 'GET', '/affiliate/tokens');

    expect(created.status).toBe(200);
    expect(listed.data.map((row: { token: string }) => row.token)).toEqual([campaign]);
    expect((await as(zoe, 'GET', `/users/${zoe}/affiliate-token`)).data).toEqual({ token: campaign });
  });

  it('ses statistiques comptent ses filleuls, mais pas son code parmi ses liens', async () => {
    const zoe = await person('Zoé');
    await as(zoe, 'POST', '/affiliate/tokens', { name: 'Ma campagne' });
    const campaign = (await prisma.affiliateToken.findFirstOrThrow({ where: { createdBy: zoe } })).token;
    await AffiliateTrackingService.convertAffiliateVisit(prisma, await codeOf(zoe), await person('Léo'));

    const { data } = await as(zoe, 'GET', '/affiliate/stats');

    expect(data.tokens.map((row: { token: string }) => row.token)).toEqual([campaign]);
    expect(data.totalReferrals).toBe(1);
  });
});
