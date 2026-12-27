/**
 * `admitLinkEntry` — la loi d'admission UNIQUE d'un lien de partage (#4167).
 *
 * Chaque témoin porte les DEUX identités quand la règle doit s'appliquer aux
 * deux : c'est le point même de #4167 — une loi écrite à deux endroits est une
 * loi dont la version la plus permissive décide.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// #19503 — la loi lit le pays de l'IP dans la base locale : le double rend le
// pays posé par chaque témoin (ou `null` quand la base est absente), et compte
// les lectures pour prouver qu'une liste vide n'ouvre pas la base.
jest.mock('../../../../services/GeoIPService', () => ({
  GeoIPService: jest.fn().mockImplementation(() => ({
    lookup: (ip: string) => geoLookup(ip),
  })),
  lookupGeoIp: jest.fn((ip: string) => geoLookup(ip)),
}));

import {
  admitLinkEntry,
  type LinkAdmissionShareLink,
  type LinkAdmissionIdentity,
  type LinkAdmissionReader,
} from '../../../../services/conversations/linkAdmission';
import type { ConversationEntryReader } from '../../../../services/conversations/conversationEntryAdmission';
import { matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439022';
const LINK_ID = '507f1f77bcf86cd799439099';

const geoState = { country: 'FR' as string | null, calls: [] as string[] };
const geoLookup = async (ip: string) => {
  geoState.calls.push(ip);
  if (geoState.country === null) return null;
  return { ip, country: geoState.country, countryName: null, city: null, region: null, timezone: null, location: null };
};
beforeEach(() => {
  geoState.country = 'FR';
  geoState.calls = [];
});

const OPEN_CONVERSATION = { isActive: true, closedAt: null };
const GUEST: LinkAdmissionIdentity = { kind: 'guest' };
const REGISTERED: LinkAdmissionIdentity = { kind: 'registered', userId: USER_ID };
const HERE = { ip: '203.0.113.10' };

/** Un lien sans AUCUNE restriction — chaque témoin surcharge ce qu'il teste. */
const openLink = (overrides: Partial<LinkAdmissionShareLink> = {}): LinkAdmissionShareLink => ({
  id: LINK_ID,
  conversationId: CONV_ID,
  isActive: true,
  expiresAt: null,
  maxUses: null,
  currentUses: 0,
  maxConcurrentUsers: null,
  maxUniqueSessions: null,
  currentUniqueSessions: 0,
  allowedIpRanges: [],
  requireAccount: false,
  ...overrides,
});

/**
 * Double structural de `resolveConversationEntry` : `findMany` rend les
 * lignes fournies, et compte ses appels — un invité ne doit JAMAIS
 * l'atteindre (aucun `User.id` à chercher). `seated` sont les participations
 * en base, que le comptage des places filtre avec la clause reçue.
 */
function readerOf(
  rows: Array<{ id: string; isActive?: boolean | null; bannedAt?: Date | null; joinedAt?: Date | null }>,
  seated: readonly MongoDocument[] = [],
): LinkAdmissionReader & { findManyCalls: number } {
  const reader = {
    findManyCalls: 0,
    participant: {
      findMany: jest.fn(async () => {
        reader.findManyCalls += 1;
        return rows;
      }) as unknown as ConversationEntryReader['participant']['findMany'],
      count: async ({ where, take }: { where: object; take: number }) =>
        seated.filter((row) => matchesMongoWhere(row, where as MongoDocument)).slice(0, take).length,
    },
  };
  return reader;
}

const guestOf = (shareLinkId: string): MongoDocument => ({ type: 'anonymous', isActive: true, shareLinkId, anonymousSession: { shareLinkId } });
/** Un invité d'avant la colonne : seule sa session dit par où il est entré (#10440). */
const sessionOnlyGuestOf = (shareLinkId: string): MongoDocument => ({ type: 'anonymous', isActive: true, anonymousSession: { shareLinkId } });

describe.each([
  ['invité', GUEST],
  ['inscrit', REGISTERED],
])('admitLinkEntry — %s', (_label, identity) => {
  it('refuse 410 LINK_EXPIRED quand le lien est inactif', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ isActive: false }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 410, code: 'LINK_EXPIRED', message: expect.any(String) });
  });

  it('refuse 410 LINK_EXPIRED quand `expiresAt` est passé', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ expiresAt: new Date('2020-01-01') }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 410, code: 'LINK_EXPIRED', message: expect.any(String) });
  });

  it('refuse 410 CONVERSATION_CLOSED quand le fil est terminé, même si le lien est valide', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink(),
      conversation: { isActive: false, closedAt: new Date('2026-01-01') },
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 410, code: 'CONVERSATION_CLOSED', message: expect.any(String) });
  });

  it('refuse 409 LINK_EXHAUSTED quand `maxUses` est atteint', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ maxUses: 1, currentUses: 1 }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 409, code: 'LINK_EXHAUSTED', message: expect.any(String) });
  });

  const enter = (places: number, seated: readonly MongoDocument[]) => {
    // Le compteur du lien n'a pas bougé quand l'hôte a retiré des invités : il ne décide plus de rien (#26473).
    const link = { ...openLink({ maxConcurrentUsers: places }), currentConcurrentUsers: 99 };
    return admitLinkEntry({ prisma: readerOf([], seated), link, conversation: OPEN_CONVERSATION, identity, request: HERE });
  };

  it('refuse 409 LINK_EXHAUSTED quand `maxConcurrentUsers` est atteint, d\'où que l\'invité porte son lien', async () => {
    expect(await enter(2, [guestOf(LINK_ID), sessionOnlyGuestOf(LINK_ID)])).toEqual({
      granted: false, status: 409, code: 'LINK_EXHAUSTED', message: expect.any(String),
    });
  });

  it('une place est libre quand un des invités manque', async () => {
    expect(await enter(2, [guestOf(LINK_ID)])).toMatchObject({ granted: true });
  });

  it.each([
    ['parti, retiré ou révoqué', { isActive: false, leftAt: new Date('2026-01-01') }],
    ['banni', { bannedAt: new Date('2026-01-01') }],
    ['entré par un autre lien', { shareLinkId: 'autre', anonymousSession: { shareLinkId: 'autre' } }],
    ['devenu un compte inscrit', { type: 'user' }],
  ])('un invité %s ne tient pas de place', async (_state, change) => {
    const gone = { ...guestOf(LINK_ID), ...change };
    expect(await enter(2, [gone, gone, guestOf(LINK_ID)])).toMatchObject({ granted: true });
  });

  it('refuse 409 LINK_EXHAUSTED quand `maxUniqueSessions` est atteint', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ maxUniqueSessions: 3, currentUniqueSessions: 3 }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 409, code: 'LINK_EXHAUSTED', message: expect.any(String) });
  });

  it('refuse 403 REGION_NOT_ALLOWED quand l\'IP n\'est dans aucune plage autorisée', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ allowedIpRanges: ['192.168.1.0/24'] }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: { ip: '203.0.113.10' },
    });
    expect(verdict).toEqual({ granted: false, status: 403, code: 'REGION_NOT_ALLOWED', message: expect.any(String) });
  });

  it('admet quand l\'IP tombe dans une plage autorisée', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ allowedIpRanges: ['192.168.1.0/24'] }),
      conversation: OPEN_CONVERSATION,
      identity,
      request: { ip: '192.168.1.42' },
    });
    expect(verdict.granted).toBe(true);
  });
});

const restrictedLink = (allowedCountries: readonly string[]): LinkAdmissionShareLink =>
  ({ ...openLink(), allowedCountries }) as LinkAdmissionShareLink;

describe.each([
  ['invité', GUEST],
  ['inscrit', REGISTERED],
])('admitLinkEntry — allowedCountries (#19503) — %s', (_label, identity) => {
  it('admet quand le pays lu dans la base locale est dans la liste', async () => {
    geoState.country = 'FR';
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: restrictedLink(['FR', 'US']),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict.granted).toBe(true);
    expect(geoState.calls).toEqual([HERE.ip]);
  });

  it('refuse 403 COUNTRY_NOT_ALLOWED quand le pays lu est hors liste', async () => {
    geoState.country = 'DE';
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: restrictedLink(['FR', 'US']),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({
      granted: false, status: 403, code: 'COUNTRY_NOT_ALLOWED', message: expect.any(String),
    });
  });

  it('refuse 403 COUNTRY_NOT_ALLOWED quand la base ne rend aucun pays (fail-closed)', async () => {
    geoState.country = null;
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: restrictedLink(['FR', 'US']),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict).toEqual({
      granted: false, status: 403, code: 'COUNTRY_NOT_ALLOWED', message: expect.any(String),
    });
  });

  it('admet une liste vide sans lire la base GeoIP', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: restrictedLink([]),
      conversation: OPEN_CONVERSATION,
      identity,
      request: HERE,
    });
    expect(verdict.granted).toBe(true);
    expect(geoState.calls).toEqual([]);
  });
});

describe('admitLinkEntry — requireAccount ne ferme la porte qu\'à un invité', () => {
  it('refuse 403 ACCOUNT_REQUIRED un invité sur un lien qui exige un compte', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ requireAccount: true }),
      conversation: OPEN_CONVERSATION,
      identity: GUEST,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 403, code: 'ACCOUNT_REQUIRED', message: expect.any(String) });
  });

  it('admet un inscrit sur le même lien — il a déjà un compte', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ requireAccount: true }),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict.granted).toBe(true);
  });
});

describe('admitLinkEntry — invité : toujours `create`, jamais de lecture `Participant`', () => {
  it('rend `{outcome:\'create\'}` sans appeler `resolveConversationEntry`', async () => {
    const reader = readerOf([{ id: 'somebody', isActive: true, bannedAt: null }]);
    const verdict = await admitLinkEntry({
      prisma: reader,
      link: openLink(),
      conversation: OPEN_CONVERSATION,
      identity: GUEST,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: true, entry: { outcome: 'create' } });
    expect(reader.findManyCalls).toBe(0);
  });
});

describe('admitLinkEntry — inscrit : la question passe par `resolveConversationEntry`', () => {
  it('refuse 403 BANNED quand une ligne bannie existe', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([{ id: 'p-banned', isActive: false, bannedAt: new Date('2026-01-01') }]),
      link: openLink(),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 403, code: 'BANNED', message: expect.any(String) });
  });

  it('admet en `already-member` quand une ligne active existe', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([{ id: 'p-active', isActive: true, bannedAt: null }]),
      link: openLink(),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: true, entry: { outcome: 'already-member', participantId: 'p-active' } });
  });

  it('admet en `rejoin` quand seule une ligne inactive existe', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([{ id: 'p-left', isActive: false, bannedAt: null, joinedAt: new Date('2026-01-01') }]),
      link: openLink(),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toMatchObject({ granted: true, entry: { outcome: 'rejoin', participantId: 'p-left' } });
  });

  it('admet en `create` quand aucune ligne n\'existe', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink(),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: true, entry: { outcome: 'create' } });
  });
});

// Le bug de tête de #4167 : « un lien à usage unique est réutilisable
// indéfiniment par un compte inscrit ». Posé explicitement côté INSCRIT — la
// porte anonyme le gardait déjà, ce témoin ne prouverait rien posé là.
describe('admitLinkEntry — le bug de tête de #4167', () => {
  it('un lien `maxUses:1, currentUses:1` refuse un INSCRIT distinct (409 LINK_EXHAUSTED)', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ maxUses: 1, currentUses: 1 }),
      conversation: OPEN_CONVERSATION,
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toEqual({ granted: false, status: 409, code: 'LINK_EXHAUSTED', message: expect.any(String) });
  });
});

describe('admitLinkEntry — ordre : la clôture prime sur tout ce qui vient après elle', () => {
  it('rend CONVERSATION_CLOSED plutôt que LINK_EXHAUSTED quand les deux sont vrais', async () => {
    const verdict = await admitLinkEntry({
      prisma: readerOf([]),
      link: openLink({ maxUses: 1, currentUses: 1 }),
      conversation: { isActive: false, closedAt: new Date('2026-01-01') },
      identity: REGISTERED,
      request: HERE,
    });
    expect(verdict).toMatchObject({ code: 'CONVERSATION_CLOSED' });
  });
});
