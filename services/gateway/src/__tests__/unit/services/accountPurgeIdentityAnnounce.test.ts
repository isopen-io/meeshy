/**
 * #23314 — UN COMPTE PURGÉ DISPARAÎT DES LISTES DÉJÀ EN CACHE.
 *
 * Ce qui se garde ici : l'audience est celle d'AVANT l'effacement des liens
 * (après lui, `profileChangedAudience` ne nomme plus personne), la charge est
 * celle que la pierre tombale a ÉCRITE — jamais retapée —, et rien ne part tant
 * que la ligne ne porte pas la pierre tombale, sans quoi une anonymisation en
 * échec rediffuserait le nom et la photo RÉELS de la personne.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { RelationLevel } from '@meeshy/shared/types/relation';

const mockComptesLies = jest.fn<(prisma: unknown, sujet: string) => Promise<{ id: string; niveau: RelationLevel }[]>>();
const mockDirectPartners = jest.fn<(prisma: unknown, userId: string) => Promise<string[]>>();
const mockAllPartners = jest.fn<(prisma: unknown, userId: string) => Promise<string[]>>();
const mockBlocked = jest.fn<(prisma: unknown, userId: string) => Promise<Set<string>>>();

jest.mock('../../../services/friendship', () => ({
  comptesLies: (prisma: unknown, sujet: string) => mockComptesLies(prisma, sujet),
}));
jest.mock('../../../utils/conversation-partners', () => ({
  getDirectConversationPartnerUserIds: (prisma: unknown, userId: string) => mockDirectPartners(prisma, userId),
  getDistinctConversationPartnerUserIds: (prisma: unknown, userId: string) => mockAllPartners(prisma, userId),
}));
jest.mock('../../../utils/blocking', () => ({
  getBlockRelatedUserIds: (prisma: unknown, userId: string) => mockBlocked(prisma, userId),
}));

import { accountIdentityVersion } from '../../../services/appearance/authorProfileDecor';
import { anonymizedUsername } from '../../../services/AccountPurgeService';
import { preparePurgedIdentityAnnounce } from '../../../services/accountPurgeIdentityAnnounce';

const SUBJECT = 'subject-0000000000000001';

/** La ligne TELLE QUE `anonymizeUserIdentity` la laisse. */
const tombstone = () => ({
  username: anonymizedUsername(SUBJECT),
  displayName: null,
  firstName: 'Compte',
  lastName: 'supprimé',
  avatar: null,
  banner: null,
  profileAccentColor: null,
  equippedAvatarRing: null,
});

const LIVING = {
  username: 'talkiedeux',
  displayName: 'Talkie Deux',
  firstName: 'Talkie',
  lastName: 'Deux',
  avatar: 'https://cdn/avatar.webp',
  banner: 'https://cdn/banner.webp',
  profileAccentColor: '#123456',
  equippedAvatarRing: 'contours-essentiels/laurier',
};

const makePrisma = (row: Record<string, unknown> | null) => {
  const findUnique = jest.fn(async (args: { select: Record<string, unknown> }) =>
    row === null ? null : Object.fromEntries(Object.keys(args.select).map((key) => [key, row[key] ?? null])),
  );
  return { prisma: { user: { findUnique } } as never, findUnique };
};

const makeIO = () => {
  const emit = jest.fn();
  const to = jest.fn((_room: string) => ({ emit }));
  return { io: { to, emit } as never, to, emit };
};

/** Les liens et les partenaires qu'on avait AVANT la purge. */
const beforeThePurge = () => {
  mockComptesLies.mockResolvedValue([{ id: 'ami', niveau: 'FRIEND' }]);
  mockDirectPartners.mockResolvedValue(['partenaire-direct']);
  mockAllPartners.mockResolvedValue(['partenaire-direct', 'co-membre-du-groupe']);
  mockBlocked.mockResolvedValue(new Set());
};

/** Ce que la purge laisse : plus un lien, plus un partenaire nommable. */
const afterThePurge = () => {
  mockComptesLies.mockResolvedValue([]);
  mockDirectPartners.mockResolvedValue([]);
  mockAllPartners.mockResolvedValue([]);
  mockBlocked.mockResolvedValue(new Set());
};

const emissionsOf = (to: ReturnType<typeof makeIO>['to'], emit: ReturnType<typeof makeIO>['emit']) =>
  emit.mock.calls.map(([event], index) => `${String(to.mock.calls[index]?.[0])} ${String(event)}`).sort();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('preparePurgedIdentityAnnounce — l\'audience est celle d\'AVANT la purge', () => {
  it('annonce aux lecteurs capturés alors que la purge a effacé tout lien', async () => {
    beforeThePurge();
    const { prisma } = makePrisma(tombstone());
    const { io, to, emit } = makeIO();
    const report = jest.fn();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report }, SUBJECT);
    afterThePurge();
    await announce();

    expect(emissionsOf(to, emit)).toEqual([
      `${ROOMS.user('ami')} ${SERVER_EVENTS.USER_IDENTITY_UPDATED}`,
      `${ROOMS.user('co-membre-du-groupe')} ${SERVER_EVENTS.USER_UPDATED}`,
      `${ROOMS.user('partenaire-direct')} ${SERVER_EVENTS.USER_IDENTITY_UPDATED}`,
      `${ROOMS.user('partenaire-direct')} ${SERVER_EVENTS.USER_UPDATED}`,
    ].sort());
    expect(report).not.toHaveBeenCalled();
  });

  it('porte le nom et la photo que la pierre tombale a ÉCRITS, lus sur la ligne', async () => {
    beforeThePurge();
    const { prisma } = makePrisma(tombstone());
    const { io, emit } = makeIO();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report: jest.fn() }, SUBJECT);
    await announce();

    const updated = emit.mock.calls.find(([event]) => event === SERVER_EVENTS.USER_UPDATED)?.[1];
    expect(updated).toEqual({
      userId: SUBJECT,
      changes: {
        username: anonymizedUsername(SUBJECT),
        displayName: null,
        firstName: 'Compte',
        lastName: 'supprimé',
        avatar: null,
        banner: null,
        profileAccentColor: null,
      },
    });
  });

  it('porte la version de l\'identité ANONYMISÉE, celle que GET /users/identities sert', async () => {
    beforeThePurge();
    const { prisma } = makePrisma(tombstone());
    const { io, emit } = makeIO();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report: jest.fn() }, SUBJECT);
    await announce();

    const identity = emit.mock.calls.find(([event]) => event === SERVER_EVENTS.USER_IDENTITY_UPDATED)?.[1];
    const expected = accountIdentityVersion(tombstone()).identityVersion;
    expect(expected).not.toBe(accountIdentityVersion(LIVING).identityVersion);
    expect(identity).toEqual({ userId: SUBJECT, identityVersion: expected });
  });

  it('une ligne qui NE porte pas la pierre tombale n\'annonce rien : l\'anonymisation a échoué', async () => {
    beforeThePurge();
    const { prisma } = makePrisma(LIVING);
    const { io, emit } = makeIO();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report: jest.fn() }, SUBJECT);
    await announce();

    expect(emit).not.toHaveBeenCalled();
  });

  it('une ligne introuvable n\'annonce rien', async () => {
    beforeThePurge();
    const { prisma } = makePrisma(null);
    const { io, emit } = makeIO();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report: jest.fn() }, SUBJECT);
    await announce();

    expect(emit).not.toHaveBeenCalled();
  });

  it('sans Socket.IO, ne lit aucune audience et ne lève rien', async () => {
    beforeThePurge();
    const { prisma, findUnique } = makePrisma(tombstone());

    const announce = await preparePurgedIdentityAnnounce({ io: undefined, prisma, report: jest.fn() }, SUBJECT);
    await expect(announce()).resolves.toBeUndefined();

    expect(mockComptesLies).not.toHaveBeenCalled();
    expect(mockAllPartners).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('une capture d\'audience qui ÉCHOUE est rapportée, et l\'autre moitié part quand même', async () => {
    beforeThePurge();
    mockComptesLies.mockRejectedValue(new Error('liens illisibles'));
    const { prisma } = makePrisma(tombstone());
    const { io, to, emit } = makeIO();
    const report = jest.fn();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma, report }, SUBJECT);
    await announce();

    expect(report).toHaveBeenCalledTimes(1);
    expect(emissionsOf(to, emit)).toEqual([
      `${ROOMS.user('co-membre-du-groupe')} ${SERVER_EVENTS.USER_UPDATED}`,
      `${ROOMS.user('partenaire-direct')} ${SERVER_EVENTS.USER_UPDATED}`,
    ].sort());
  });

  it('une relecture de la ligne qui ÉCHOUE est rapportée, et rien ne part', async () => {
    beforeThePurge();
    const findUnique = jest.fn(async () => {
      throw new Error('mongo indisponible');
    });
    const { io, emit } = makeIO();
    const report = jest.fn();

    const announce = await preparePurgedIdentityAnnounce({ io, prisma: { user: { findUnique } } as never, report }, SUBJECT);
    await expect(announce()).resolves.toBeUndefined();

    expect(report).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });
});
