/**
 * #19401 — « Mes cercles » nomme chaque personne : `GET /relations?expand=identity` joint à chaque
 * lien `identity` = `{ username, displayName, avatar, avatarRing }` — la forme publique, rien d'autre.
 *
 * Les témoins passent par le sérialiseur réel (`app.inject`) sur un double qui évalue les `where` et
 * HONORE le `select` : un champ voisin chargé par erreur (présence, pays, fuseau) doit rester muet.
 *
 * @jest-environment node
 */
import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

import Fastify from 'fastify';
import { registerRelationReads } from '../../../../routes/relations/read';
import { withRelationIdentities } from '../../../../services/relations/relationIdentities';
import type { RelationLinkView } from '@meeshy/shared/types/relation';
import { relationStore } from '../../../helpers/user-relation-store';
import { findManyIn, findUniqueIn, type MongoDocument } from '../../../helpers/mongo-where';
import { NOW, freezeClock, thawClock } from '../../../helpers/relation-app';

const MOI = '507f1f77bcf86cd799439011';
const AMI = '507f1f77bcf86cd799439022';
const BLOQUE = '507f1f77bcf86cd799439033';
const DESACTIVE = '507f1f77bcf86cd799439044';
const ETRANGER = '507f1f77bcf86cd799439055';
const BLOQUEUR = '507f1f77bcf86cd799439066';
const PREFIXE = '/api/v1/relations';

const compte = (id: string, extra: MongoDocument = {}): MongoDocument => ({
  id, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null, blockedUserIds: [], ...extra,
});
const lien = (a: string, b: string): MongoDocument => ({
  id: `aa${a.slice(-2)}${b.slice(-2)}00000000000000000000`,
  userLowId: a < b ? a : b,
  userHighId: a < b ? b : a,
  grantedByLow: 'FRIEND',
  grantedByHigh: 'FRIEND',
  origin: 'request',
  transitions: [],
  levelSince: new Date(NOW.getTime() - 100 * 86_400_000),
});

const IDENTITE_AMI = { username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.example/ada.png' };
const VOISINS_PRIVES = {
  isOnline: true, lastActiveAt: NOW, country: 'FR', timezone: 'Europe/Paris', city: 'Lyon',
  email: 'ada@example.com', phoneNumber: '+33600000000', systemLanguage: 'fr',
};

const comptesDuMonde = (): MongoDocument[] => [
  compte(MOI, { username: 'moi', displayName: 'Moi' }),
  compte(AMI, { ...IDENTITE_AMI, ...VOISINS_PRIVES, equippedAvatarRing: 'contours-essentiels/filet' }),
  compte(BLOQUE, { username: 'bob', displayName: 'Bob' }),
  compte(DESACTIVE, { username: 'dede', displayName: 'Dédé', deactivatedAt: new Date(NOW.getTime() - 1000) }),
  compte(ETRANGER, { username: 'zoe', displayName: 'Zoé' }),
  compte(BLOQUEUR, { username: 'carl', displayName: 'Carl', blockedUserIds: [MOI] }),
];

async function appli(comptes: MongoDocument[] = comptesDuMonde()) {
  const store = relationStore({
    friendRequests: [],
    relations: [lien(MOI, AMI), lien(MOI, BLOQUE), lien(MOI, DESACTIVE), lien(MOI, BLOQUEUR)],
  });
  const monde = comptes.map((c) => (c.id === MOI ? { ...c, blockedUserIds: [BLOQUE] } : c));
  const prisma = {
    user: withBlockRawRead({ findMany: findManyIn(monde).findMany, findUnique: findUniqueIn(monde) }),
    userRelation: store.prisma.userRelation,
    friendRequest: store.prisma.friendRequest,
    pairInteractionDay: { findMany: async () => [] },
  };
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (req: object) => { Object.assign(req, { user: { userId: MOI } }); });
  await app.register(async (scope) => registerRelationReads(scope), { prefix: PREFIXE });
  await app.ready();
  const call = async (url: string, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: 'GET', url, headers });
    return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
  };
  return { call, close: () => app.close() };
}

beforeEach(() => freezeClock(NOW));
afterEach(() => thawClock());

describe('#19401 — GET /relations?expand=identity', () => {
  it('joint à chaque lien SES quatre champs d’identité, et rien d’autre', async () => {
    const app = await appli();
    const res = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    const ami = res.body.data.find((l: { userId: string }) => l.userId === AMI);
    expect(res.status).toBe(200);
    expect(Object.keys(ami.identity).sort()).toEqual(['avatar', 'avatarRing', 'displayName', 'username']);
    expect(ami.identity).toEqual({
      ...IDENTITE_AMI,
      avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
    });
  });

  it('ne sert aucune présence ni aucun champ voisin du compte, ni dans le lien ni dans l’identité', async () => {
    const app = await appli();
    const res = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    const texte = JSON.stringify(res.body);
    for (const secret of ['isOnline', 'lastActiveAt', 'country', 'timezone', 'Lyon', 'ada@example.com', '+33600000000', 'equippedAvatarRing', 'systemLanguage']) {
      expect(texte).not.toContain(secret);
    }
  });

  it('sans contour équipé, avatarRing vaut null ; sans avatar, avatar vaut null', async () => {
    const app = await appli([...comptesDuMonde().filter((c) => c.id !== AMI), compte(AMI, { username: 'ada', displayName: null })]);
    const res = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    const ami = res.body.data.find((l: { userId: string }) => l.userId === AMI);
    expect(ami.identity).toEqual({ username: 'ada', displayName: null, avatar: null, avatarRing: null });
  });

  it('n’ajoute aucune identité pour un bloqué (dans un sens ou l’autre), un compte inutilisable ou un tiers hors de mes liens', async () => {
    const app = await appli();
    const res = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    expect(res.body.data.map((l: { userId: string }) => l.userId)).toEqual([AMI]);
    const texte = JSON.stringify(res.body);
    for (const absent of ['bob', 'dede', 'zoe', 'carl']) expect(texte).not.toContain(absent);
  });

  it('un compte devenu inutilisable entre la lecture des liens et celle des identités ne prête pas la sienne', async () => {
    const parti = (champ: MongoDocument): MongoDocument[] => [compte(AMI, { ...IDENTITE_AMI, ...champ })];
    const lienVers = (userId: string): RelationLinkView => ({
      userId, effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND', since: null,
      progress: { activeWeeks: 0, needed: null, missing: [] }, eligibleFor: null,
    });

    for (const etat of [{ deactivatedAt: NOW }, { isActive: false }, { deletedAt: NOW }]) {
      const servis = await withRelationIdentities({ user: withBlockRawRead({ findMany: findManyIn(parti(etat)).findMany }) } as never, [lienVers(AMI)]);
      expect(servis).toEqual([lienVers(AMI)]);
    }
  });

  it('un expand inconnu ne sert aucune identité', async () => {
    const app = await appli();
    const res = await app.call(`${PREFIXE}?expand=presence`);
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.data[0]).not.toHaveProperty('identity');
  });
});

describe('#19401 — rétrocompatibilité : sans expand, la réponse est celle d’avant', () => {
  it('aucun lien ne porte `identity`, et la liste est la même', async () => {
    const app = await appli();
    const sans = await app.call(PREFIXE);
    const avec = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    expect(sans.body.data.every((l: object) => !('identity' in l))).toBe(true);
    expect(avec.body.data.map(({ identity: _identity, ...lienSeul }: { identity: unknown }) => lienSeul)).toEqual(sans.body.data);
  });
});

describe('#19401 — ETag de la charge servie', () => {
  it('à contenu égal l’ETag est stable, et If-None-Match rend un 304 sans corps', async () => {
    const app = await appli();
    const premier = await app.call(`${PREFIXE}?expand=identity`);
    const second = await app.call(`${PREFIXE}?expand=identity`, { 'if-none-match': String(premier.headers.etag) });
    await app.close();

    expect(premier.headers.etag).toBeTruthy();
    expect(second.status).toBe(304);
    expect(second.headers.etag).toBe(premier.headers.etag);
    expect(second.body).toBeNull();
  });

  it('un nom qui change change l’ETag : jamais un 304 sur une identité périmée', async () => {
    const avant = await appli();
    const e1 = (await avant.call(`${PREFIXE}?expand=identity`)).headers.etag;
    await avant.close();
    const apres = await appli(comptesDuMonde().map((c) => (c.id === AMI ? { ...c, displayName: 'Ada L.' } : c)));
    const rendu = await apres.call(`${PREFIXE}?expand=identity`, { 'if-none-match': String(e1) });
    await apres.close();

    expect(rendu.status).toBe(200);
    expect(rendu.headers.etag).not.toBe(e1);
  });

  it('l’ETag de la liste avec identités diffère de celui de la liste sans', async () => {
    const app = await appli();
    const sans = await app.call(PREFIXE);
    const avec = await app.call(`${PREFIXE}?expand=identity`);
    await app.close();

    expect(avec.headers.etag).not.toBe(sans.headers.etag);
  });
});
