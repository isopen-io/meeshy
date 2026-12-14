/**
 * #23310 — UNE IDENTITÉ QUI CHANGE ATTEINT LES LISTES DÉJÀ EN CACHE.
 *
 * Le delta de liste se règle sur `Conversation.updatedAt` : une conversation
 * dont SEULE l'identité d'un participant change n'est jamais resservie.
 * `user:identity-updated` porte l'identifiant et la NOUVELLE version, celle que
 * `GET /users/identities` sert ; le client compare et ne relit que ce qui a
 * changé. Ce qui se garde ici : la version est celle de la route, et
 * l'audience n'est jamais plus large que celle de `user:profile-changed`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { RelationLevel } from '@meeshy/shared/types/relation';

const mockComptesLies = jest.fn<(prisma: unknown, sujet: string) => Promise<{ id: string; niveau: RelationLevel }[]>>();
const mockPartners = jest.fn<(prisma: unknown, userId: string) => Promise<string[]>>();
const mockAllPartners = jest.fn<(prisma: unknown, userId: string) => Promise<string[]>>();
const mockBlocked = jest.fn<(prisma: unknown, userId: string) => Promise<Set<string>>>();

jest.mock('../../../../services/friendship', () => ({
  comptesLies: (prisma: unknown, sujet: string) => mockComptesLies(prisma, sujet),
}));
jest.mock('../../../../utils/conversation-partners', () => ({
  getDirectConversationPartnerUserIds: (prisma: unknown, userId: string) => mockPartners(prisma, userId),
  getDistinctConversationPartnerUserIds: (prisma: unknown, userId: string) => mockAllPartners(prisma, userId),
}));
jest.mock('../../../../utils/blocking', () => ({
  getBlockRelatedUserIds: (prisma: unknown, userId: string) => mockBlocked(prisma, userId),
}));

import { accountIdentityVersion, servedPerson } from '../../../../services/appearance/authorProfileDecor';
import {
  announceIdentityUpdated,
  emitIdentityUpdated,
  touchesIdentity,
} from '../../../../services/notifications/identity-updated';

const SUBJECT = 'subject-0000000000000001';
const ACCOUNT = { username: 'talkiedeux', displayName: 'Talkie Deux', avatar: null, equippedAvatarRing: null };

const makePrisma = (account: typeof ACCOUNT | null) => {
  const findUnique = jest.fn(async (_args: unknown) => account);
  return { prisma: { user: { findUnique } } as never, findUnique };
};

const makeIO = () => {
  const emit = jest.fn();
  const to = jest.fn((_room: string) => ({ emit }));
  return { io: { to, emit } as never, to, emit };
};

const given = (opts: { liens?: { id: string; niveau: RelationLevel }[]; partenaires?: string[]; bloques?: string[] }) => {
  mockComptesLies.mockResolvedValue(opts.liens ?? []);
  mockPartners.mockResolvedValue(opts.partenaires ?? []);
  mockAllPartners.mockResolvedValue([]);
  mockBlocked.mockResolvedValue(new Set(opts.bloques ?? []));
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('user:identity-updated — la nouvelle version part vers ceux qui gardent la personne', () => {
  it('suit la convention entité:action-mot avec traits d’union', () => {
    expect(SERVER_EVENTS.USER_IDENTITY_UPDATED).toBe('user:identity-updated');
  });

  it('porte la version d’un compte au contour ÉQUIPÉ, celle que la route sert — contour compris', async () => {
    given({ partenaires: ['partenaire-direct'] });
    const ringed = { ...ACCOUNT, equippedAvatarRing: 'contours-essentiels/laurier' };
    const { prisma } = makePrisma(ringed);
    const { io, emit } = makeIO();

    await emitIdentityUpdated({ io, prisma }, { userId: SUBJECT });

    const served = servedPerson({ id: SUBJECT, ...ringed });
    expect(served.profileDecor).toBeDefined();
    expect(served.identityVersion).not.toBe(accountIdentityVersion(ACCOUNT).identityVersion);
    expect(emit).toHaveBeenCalledWith(SERVER_EVENTS.USER_IDENTITY_UPDATED, { userId: SUBJECT, identityVersion: served.identityVersion });
  });

  it('porte l’identifiant et la version que GET /users/identities sert, rien d’autre', async () => {
    given({ partenaires: ['partenaire-direct'] });
    const { prisma } = makePrisma(ACCOUNT);
    const { io, to, emit } = makeIO();

    await emitIdentityUpdated({ io, prisma }, { userId: SUBJECT });

    expect(to).toHaveBeenCalledWith(ROOMS.user('partenaire-direct'));
    const expected = accountIdentityVersion(ACCOUNT).identityVersion;
    expect(expected).toMatch(/^[0-9a-f]{16}$/);
    expect(emit).toHaveBeenCalledWith(SERVER_EVENTS.USER_IDENTITY_UPDATED, { userId: SUBJECT, identityVersion: expected });
    const payload = emit.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['identityVersion', 'userId']);
  });

  it('lit les quatre colonnes de la version, et seulement elles', async () => {
    given({ partenaires: ['p'] });
    const { prisma, findUnique } = makePrisma(ACCOUNT);
    await emitIdentityUpdated({ io: makeIO().io, prisma }, { userId: SUBJECT });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: SUBJECT },
      select: { username: true, displayName: true, avatar: true, equippedAvatarRing: true },
    });
  });

  it('un co-membre d’un GROUPE sans lien ne reçoit rien : même audience que user:profile-changed', async () => {
    given({});
    mockAllPartners.mockResolvedValue(['co-membre-du-groupe']);
    const { prisma } = makePrisma(ACCOUNT);
    const { io, emit } = makeIO();
    await emitIdentityUpdated({ io, prisma }, { userId: SUBJECT });
    expect(emit).not.toHaveBeenCalled();
  });

  it('retient les liés Connaissance et plus, écarte Communauté, retire tout blocage et jamais le sujet', async () => {
    given({
      liens: [
        { id: 'proche', niveau: 'CLOSE' },
        { id: 'communaute', niveau: 'COMMUNITY' },
        { id: 'bloque', niveau: 'FRIEND' },
      ],
      partenaires: ['partenaire', SUBJECT, 'bloqueur'],
      bloques: ['bloque', 'bloqueur'],
    });
    const { prisma } = makePrisma(ACCOUNT);
    const { io, to } = makeIO();
    await emitIdentityUpdated({ io, prisma }, { userId: SUBJECT });
    expect(to.mock.calls.map(([room]) => room).sort()).toEqual([ROOMS.user('partenaire'), ROOMS.user('proche')].sort());
  });

  it('un compte introuvable n’annonce rien', async () => {
    given({ partenaires: ['p'] });
    const { prisma } = makePrisma(null);
    const { io, emit } = makeIO();
    await emitIdentityUpdated({ io, prisma }, { userId: SUBJECT });
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('touchesIdentity — seuls les champs de la version déclenchent l’annonce', () => {
  it('le nom, le pseudo et l’avatar changent la version', () => {
    expect(touchesIdentity({ displayName: 'B' })).toBe(true);
    expect(touchesIdentity({ username: 'b' })).toBe(true);
    expect(touchesIdentity({ avatar: null })).toBe(true);
  });

  it('la bannière, l’accent, le prénom seul ne la changent pas', () => {
    expect(touchesIdentity({ banner: 'x' })).toBe(false);
    expect(touchesIdentity({ profileAccentColor: null })).toBe(false);
    expect(touchesIdentity({ firstName: 'Bob' })).toBe(false);
    expect(touchesIdentity({})).toBe(false);
  });
});

describe('announceIdentityUpdated — un canal latéral', () => {
  it('sans Socket.IO, ne lit rien et ne lève rien', async () => {
    const { prisma, findUnique } = makePrisma(ACCOUNT);
    await expect(announceIdentityUpdated({ prisma } as never, { userId: SUBJECT })).resolves.toBeUndefined();
    expect(findUnique).not.toHaveBeenCalled();
  });
});
