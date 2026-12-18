/**
 * Une mention TAPÉE À LA MAIN en portée annuaire n'atteint ni un compte en
 * relation de blocage avec l'expéditeur, ni un compte caché (#8104) que la
 * recherche ne lui aurait pas proposé (#24602).
 *
 * La recherche (`MentionSuggestionFinder`) écarte déjà les deux ; la validation
 * à l'envoi acceptait « tout compte existant ». Taper le pseudo contournait donc
 * le blocage : la mention était enregistrée et notifiée. (Le nom résolu depuis
 * le texte brut par `resolveMentionedUsers` est un autre chemin, suivi à part.)
 *
 * @jest-environment node
 */

jest.mock('../../../services/CacheStore', () => {
  const cache = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    keys: jest.fn(async () => []),
    isAvailable: jest.fn(() => true),
  };
  return { getCacheStore: jest.fn(() => cache) };
});

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
  },
}));

jest.mock('../../../services/profile-discoverability', () => ({
  undiscoverableAmong: jest.fn(),
  keepDiscoverable: jest.fn(async (_prisma: unknown, _viewer: string, rows: unknown[]) => rows),
}));

import { MentionService } from '../../../services/MentionService';
import { undiscoverableAmong } from '../../../services/profile-discoverability';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

type Account = { readonly id: string; readonly blockedUserIds: readonly string[] };
type Salon = {
  readonly type: string;
  readonly community?: { readonly isPrivate: boolean; readonly isActive: boolean; readonly deletedAt: Date | null };
  readonly memberIds: readonly string[];
};

const ME = '000000000000000000000001';
const BLOCKED_ME = '000000000000000000000002';
const I_BLOCKED = '000000000000000000000003';
const HIDDEN = '000000000000000000000004';
const STRANGER = '000000000000000000000005';
const HIDDEN_MEMBER = '000000000000000000000006';
const MEMBER_BLOCKED_ME = '000000000000000000000007';
const CONVERSATION = 'aaaaaaaaaaaaaaaaaaaaaaa1';

const accounts = (): Account[] => [
  { id: ME, blockedUserIds: [I_BLOCKED] },
  { id: BLOCKED_ME, blockedUserIds: [ME] },
  { id: I_BLOCKED, blockedUserIds: [] },
  { id: HIDDEN, blockedUserIds: [] },
  { id: STRANGER, blockedUserIds: [] },
  { id: HIDDEN_MEMBER, blockedUserIds: [] },
  { id: MEMBER_BLOCKED_ME, blockedUserIds: [ME] },
];

const publicSalon = (): Salon => ({ type: 'public', memberIds: [ME, HIDDEN_MEMBER, MEMBER_BLOCKED_ME] });
const openCommunitySalon = (): Salon => ({
  type: 'group',
  community: { isPrivate: false, isActive: true, deletedAt: null },
  memberIds: [ME, HIDDEN_MEMBER, MEMBER_BLOCKED_ME],
});
const groupSalon = (): Salon => ({ type: 'group', memberIds: [ME, HIDDEN_MEMBER, MEMBER_BLOCKED_ME] });

type Where = { id?: { in?: string[] }; blockedUserIds?: { has?: string } };

function fakePrisma(salon: Salon, world: Account[] = accounts(), failing = false) {
  return {
    conversation: {
      findUnique: jest.fn(async () => ({
        id: CONVERSATION,
        type: salon.type,
        community: salon.community ?? null,
        participants: salon.memberIds.map(userId => ({ userId })),
      })),
    },
    user: {
      findMany: jest.fn(async ({ where }: { where: Where }) => {
        if (failing && where.blockedUserIds) throw new Error('mongo indisponible');
        return world
          .filter(a => !where.id?.in || where.id.in.includes(a.id))
          .filter(a => !where.blockedUserIds?.has || a.blockedUserIds.includes(where.blockedUserIds.has))
          .map(a => ({ id: a.id }));
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        if (failing) throw new Error('mongo indisponible');
        const row = world.find(a => a.id === where.id);
        return row ? { blockedUserIds: [...row.blockedUserIds] } : null;
      }),
    },
  };
}

function serviceFor(salon: Salon, options: { failing?: boolean } = {}) {
  const prisma = fakePrisma(salon, accounts(), options.failing ?? false);
  return { prisma, service: new MentionService(prisma as unknown as PrismaClient) };
}

const hiddenFrom = (...ids: string[]) =>
  (undiscoverableAmong as jest.Mock).mockImplementation(async (_prisma: unknown, _viewer: string, candidates: readonly string[]) =>
    new Set(candidates.filter(id => ids.includes(id)))
  );

describe('portée annuaire — une mention tapée à la main respecte blocage et découvrabilité (#24602)', () => {
  beforeEach(() => {
    (undiscoverableAmong as jest.Mock).mockReset();
    hiddenFrom(HIDDEN, HIDDEN_MEMBER);
  });

  it('refuse le pseudo tapé à la main d’un compte qui m’a bloqué', async () => {
    const { service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [BLOCKED_ME, STRANGER], ME);

    expect(result.validUserIds).toEqual([STRANGER]);
    expect(result.isValid).toBe(false);
  });

  it('refuse un compte que j’ai bloqué', async () => {
    const { service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [I_BLOCKED], ME);

    expect(result.validUserIds).toEqual([]);
  });

  it('refuse un compte caché qui n’est ni membre ni ami, en le jugeant du point de vue de l’expéditeur', async () => {
    const { service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [HIDDEN, STRANGER], ME);

    expect(result.validUserIds).toEqual([STRANGER]);
    expect(undiscoverableAmong).toHaveBeenCalledWith(expect.anything(), ME, [HIDDEN, STRANGER]);
  });

  it('accepte un membre caché du salon : la recherche le propose dans le contexte', async () => {
    const { service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [HIDDEN_MEMBER], ME);

    expect(result.validUserIds).toEqual([HIDDEN_MEMBER]);
    expect(result.errors).toEqual([]);
  });

  it('refuse un membre du salon qui m’a bloqué, comme la recherche l’écarte', async () => {
    const { service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [MEMBER_BLOCKED_ME], ME);

    expect(result.validUserIds).toEqual([]);
  });

  it('dit la même chose d’un compte bloqué, caché ou inexistant : le refus ne révèle rien', async () => {
    const { service } = serviceFor(publicSalon());
    const ghost = '0000000000000000000000ff';

    const [blocked, hidden, missing] = await Promise.all([
      service.validateMentionPermissions(CONVERSATION, [BLOCKED_ME], ME),
      service.validateMentionPermissions(CONVERSATION, [HIDDEN], ME),
      service.validateMentionPermissions(CONVERSATION, [ghost], ME),
    ]);

    expect(blocked.errors).toEqual(missing.errors);
    expect(hidden.errors).toEqual(missing.errors);
  });

  it('applique les mêmes refus dans le salon d’une communauté ouverte', async () => {
    const { service } = serviceFor(openCommunitySalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [BLOCKED_ME, HIDDEN, I_BLOCKED, STRANGER, HIDDEN_MEMBER], ME);

    expect(result.validUserIds).toEqual([STRANGER, HIDDEN_MEMBER]);
  });

  it('une lecture du blocage en échec LÈVE : l’appelant s’abstient, aucune mention ne part', async () => {
    const { service } = serviceFor(publicSalon(), { failing: true });

    await expect(service.validateMentionPermissions(CONVERSATION, [STRANGER], ME)).rejects.toThrow();
  });

  it('un expéditeur anonyme est jugé comme un lecteur sans amis, sans lecture de blocage', async () => {
    const { prisma, service } = serviceFor(publicSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [HIDDEN, STRANGER], null);

    expect(result.validUserIds).toEqual([STRANGER]);
    expect(undiscoverableAmong).toHaveBeenCalledWith(expect.anything(), '', [HIDDEN, STRANGER]);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('un groupe fermé ne lit ni blocage ni découvrabilité : sa portée reste ses membres', async () => {
    const { prisma, service } = serviceFor(groupSalon());

    const result = await service.validateMentionPermissions(CONVERSATION, [HIDDEN_MEMBER, STRANGER], ME);

    expect(result.validUserIds).toEqual([HIDDEN_MEMBER]);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(undiscoverableAmong).not.toHaveBeenCalled();
  });
});
