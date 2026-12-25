/**
 * La recherche de mention propose TOUTES les personnes mentionnables, et
 * JAMAIS une personne que `validateMentionPermissions` refuserait (#7852).
 *
 * Le faux Prisma ci-dessous INTERPRÈTE les `where` avec la sémantique MongoDB :
 * `{ champ: null }` est une égalité, qui n'apparie PAS un champ absent. C'est
 * exactement ce qui vidait l'annuaire en production : un compte jamais supprimé
 * n'a pas de clé `deletedAt`, et `{ deletedAt: null }` l'écartait.
 *
 * @jest-environment node
 */

jest.mock('../../../services/CacheStore', () => {
  const store = new Map<string, string>();
  const cache = {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    del: jest.fn(async (key: string) => {
      store.delete(key);
    }),
    keys: jest.fn(async (pattern: string) => {
      const prefix = pattern.replace(/\*$/, '');
      return [...store.keys()].filter(k => k.startsWith(prefix));
    }),
    isAvailable: jest.fn(() => true),
  };
  return { getCacheStore: jest.fn(() => cache), __store: store, __cache: cache };
});

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
  },
}));

import { withBlockRawRead } from '../../helpers/block-raw-read';
import { MentionService } from '../../../services/MentionService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { searchTokensFor } from '../../../utils/search-tokens';
import { noBlockUserDelegate } from '../../helpers/separation-double';

type Row = Record<string, unknown>;

type UserRow = {
  id: string;
  username: string;
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  avatar: string | null;
  isActive: boolean;
  searchTokens: string[];
  deletedAt?: Date | null;
};

const cacheModule = jest.requireMock('../../../services/CacheStore') as {
  __store: Map<string, string>;
};

function isOperator(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function matchesField(row: Row, field: string, condition: unknown): boolean {
  const present = Object.prototype.hasOwnProperty.call(row, field);
  const value = row[field];
  if (condition === null) return present && value === null;
  if (!isOperator(condition)) return present && value === condition;
  return Object.entries(condition).every(([op, operand]) => {
    switch (op) {
      case 'isSet':
        return operand === (present && value !== undefined);
      case 'not':
        return value !== operand;
      case 'in':
        return (operand as unknown[]).includes(value);
      case 'notIn':
        return !(operand as unknown[]).includes(value);
      case 'has':
        return Array.isArray(value) && value.includes(operand);
      case 'contains':
        return typeof value === 'string' &&
          (condition.mode === 'insensitive'
            ? value.toLowerCase().includes(String(operand).toLowerCase())
            : value.includes(String(operand)));
      case 'mode':
        return true;
      case 'equals':
        return value === operand;
      default:
        throw new Error(`opérateur non interprété par le faux Prisma : ${op}`);
    }
  });
}

function matchesWhere(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Row[]).every(w => matchesWhere(row, w));
    if (key === 'OR') return (condition as Row[]).some(w => matchesWhere(row, w));
    return matchesField(row, key, condition);
  });
}

function user(id: string, username: string, extra: Partial<UserRow> = {}): UserRow {
  const base = {
    id,
    username,
    displayName: extra.displayName ?? null,
    firstName: extra.firstName ?? null,
    lastName: extra.lastName ?? null,
  };
  return {
    ...base,
    avatar: null,
    isActive: true,
    searchTokens: searchTokensFor(base),
    ...extra,
  };
}

type ParticipantRow = {
  conversationId: string;
  userId: string | null;
  isActive: boolean;
  /** Le lien par lequel ce lecteur est entré — `undefined` = aucun. */
  shareLinkId?: string | null;
};
type LinkRow = { id: string; expiresAt: Date | null };
type CommunityRow = { isPrivate: boolean; isActive: boolean; deletedAt?: Date | null };
/** `community` : la communauté du salon (#24377) — rendue SEULEMENT si la lecture la demande. */
type ConversationRow = { id: string; type: string; community?: CommunityRow };
type FriendRow = { senderId: string; receiverId: string; status: string };

type World = {
  users: UserRow[];
  conversations: ConversationRow[];
  participants: ParticipantRow[];
  friendships?: FriendRow[];
  links?: LinkRow[];
};

function publicUser(u: UserRow | undefined) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    firstName: u.firstName,
    lastName: u.lastName,
    avatar: u.avatar,
  };
}

function fakePrisma(world: World) {
  const userById = (id: string | null) => world.users.find(u => u.id === id);
  return {
    conversation: {
      findUnique: jest.fn(async ({ where, include, select }: { where: { id: string }; include?: Row; select?: Row }) => {
        const row = world.conversations.find(c => c.id === where.id);
        if (!row) return null;
        const { community, ...bare } = row;
        const asked = ((select ?? include)?.community as { select?: Record<string, boolean> } | undefined)?.select;
        const projected = community && asked
          ? Object.fromEntries(Object.entries(community).filter(([column]) => asked[column] === true))
          : null;
        const conversation = asked ? { ...bare, community: projected } : bare;
        if (!include) return conversation;
        return {
          ...conversation,
          participants: world.participants
            .filter(p => p.conversationId === conversation.id && p.isActive)
            .map(p => ({ userId: p.userId })),
        };
      }),
    },
    participant: {
      findMany: jest.fn(async ({ where }: { where: Row }) =>
        world.participants
          .filter(p => matchesWhere(p as unknown as Row, where))
          .map(p => ({ ...p, user: publicUser(userById(p.userId)) }))
      ),
      findFirst: jest.fn(async ({ where }: { where: Row }) =>
        world.participants.find(p => matchesWhere(p as unknown as Row, where)) ?? null
      ),
    },
    conversationShareLink: {
      findMany: jest.fn(async ({ where }: { where: Row }) => {
        const wanted = ((where as { id?: { in?: string[] } }).id?.in ?? []) as string[];
        return (world.links ?? [])
          .filter(l => wanted.includes(l.id))
          .map(l => ({ id: l.id, expiresAt: l.expiresAt, isActive: true, guestRevocationPendingAt: null }));
      }),
    },
    friendRequest: {
      findMany: jest.fn(async ({ where }: { where: Row }) =>
        (world.friendships ?? [])
          .filter(f => matchesWhere(f as unknown as Row, where))
          .map(f => ({
            ...f,
            sender: publicUser(userById(f.senderId)),
            receiver: publicUser(userById(f.receiverId)),
          }))
      ),
    },
    // « Ne pas être trouvé » (#8104) : la loi de découvrabilité lit les
    // préférences de confidentialité ; aucun document ⇒ personne ne se cache.
    userPreferences: { findMany: jest.fn(async () => []) },
    userPreference: { findMany: jest.fn(async () => []) },
    user: withBlockRawRead({
      // L'annuaire mentionnable GARDE ses deux lectures ; seule manquait celle
      // du verdict unitaire de blocage, que la porte du post interroge avant de
      // suggérer quoi que ce soit (#20717). Ce monde n'a aucun blocage.
      ...noBlockUserDelegate(),
      findMany: jest.fn(async ({ where, take }: { where: Row; take?: number }) =>
        world.users
          .filter(u => matchesWhere(u as unknown as Row, where))
          .sort((a, b) => a.username.localeCompare(b.username))
          .slice(0, take ?? Infinity)
          .map(publicUser)
      ),
      findUnique: jest.fn(async () => ({ blockedUserIds: [] })),
    }),
    conversationMessageStats: {
      findUnique: jest.fn(async () => null),
    },
    // #14052 — la tranche ACL du post (loadPostAcl), lue avant toute suggestion.
    post: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === POST ? { id: POST, authorId: AUTHOR.id, visibility: 'PUBLIC', visibilityUserIds: [], expiresAt: null } : null
      ),
    },
    postComment: {
      findMany: jest.fn(async () => []),
    },
    postReaction: { findMany: jest.fn(async () => []) },
    // #14052 — les niveaux de relation passent par friendship.ts ; ce monde n'a que des demandes acceptées.
    userRelation: { findMany: jest.fn(async () => []) },
    userContact: { findMany: jest.fn(async () => []) },
  };
}

const ME = user('000000000000000000000001', 'recette');
const MEMBER_SILENT = user('000000000000000000000002', 'melanie', { displayName: 'Mélanie' });
const MEMBER_OTHER = user('000000000000000000000003', 'atabeth');
const STRANGER = user('000000000000000000000004', 'meeshy', { displayName: 'Meeshy' });
const FRIEND = user('000000000000000000000005', 'memefriend');
const INTERLOCUTOR = user('000000000000000000000006', 'merone');
const AUTHOR = user('000000000000000000000007', 'author');
const DELETED = user('000000000000000000000008', 'medeleted', { deletedAt: new Date('2026-01-01') });
const NULLED = user('000000000000000000000009', 'menulled', { deletedAt: null });

const GROUP = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const PUBLIC = 'aaaaaaaaaaaaaaaaaaaaaaa2';
const DIRECT = 'aaaaaaaaaaaaaaaaaaaaaaa3';
const BROADCAST = 'aaaaaaaaaaaaaaaaaaaaaaa4';
const FOREIGN_GROUP = 'aaaaaaaaaaaaaaaaaaaaaaa5';
const POST = 'bbbbbbbbbbbbbbbbbbbbbbb1';

function world(): World {
  return {
    users: [ME, MEMBER_SILENT, MEMBER_OTHER, STRANGER, FRIEND, INTERLOCUTOR, AUTHOR, DELETED, NULLED],
    conversations: [
      { id: GROUP, type: 'group' },
      { id: PUBLIC, type: 'public' },
      { id: DIRECT, type: 'direct' },
      { id: BROADCAST, type: 'broadcast' },
      { id: FOREIGN_GROUP, type: 'group' },
    ],
    participants: [
      { conversationId: GROUP, userId: ME.id, isActive: true },
      { conversationId: GROUP, userId: MEMBER_SILENT.id, isActive: true },
      { conversationId: GROUP, userId: MEMBER_OTHER.id, isActive: true },
      { conversationId: PUBLIC, userId: ME.id, isActive: true },
      { conversationId: DIRECT, userId: ME.id, isActive: true },
      { conversationId: DIRECT, userId: INTERLOCUTOR.id, isActive: true },
      { conversationId: BROADCAST, userId: ME.id, isActive: true },
      { conversationId: FOREIGN_GROUP, userId: MEMBER_SILENT.id, isActive: true },
    ],
    friendships: [{ senderId: ME.id, receiverId: FRIEND.id, status: 'accepted' }],
  };
}

function serviceFor(w: World) {
  const prisma = fakePrisma(w);
  return { prisma, service: new MentionService(prisma as unknown as PrismaClient) };
}

const usernames = (list: ReadonlyArray<{ username: string }>) => list.map(s => s.username);

describe('recherche de mention — la portée des suggestions est celle de la validation (#7852)', () => {
  beforeEach(() => {
    cacheModule.__store.clear();
  });

  describe('groupe', () => {
    it('`@me` trouve un membre qui n’a jamais écrit, et jamais un non-membre ni un ami hors groupe', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(GROUP, ME.id, 'me');

      expect(usernames(result)).toEqual(['melanie']);
    });

    it('sans saisie, propose tous les membres actifs sauf soi, et aucun ami extérieur', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(GROUP, ME.id, '');

      expect(usernames(result).sort()).toEqual(['atabeth', 'melanie']);
      expect(result.every(s => s.badge === 'conversation')).toBe(true);
    });

    it('chaque suggestion d’un groupe est acceptée par validateMentionPermissions', async () => {
      const { service } = serviceFor(world());

      const suggestions = await service.getUserSuggestionsForConversation(GROUP, ME.id, 'e');
      const validation = await service.validateMentionPermissions(GROUP, suggestions.map(s => s.id), ME.id);

      expect(suggestions.length).toBeGreaterThan(0);
      expect(validation.validUserIds).toEqual(suggestions.map(s => s.id));
      expect(validation.errors).toEqual([]);
    });

    it('refuse de lister les membres d’un groupe dont l’appelant n’est pas membre', async () => {
      const { service } = serviceFor(world());

      await expect(service.getUserSuggestionsForConversation(FOREIGN_GROUP, ME.id, 'me')).rejects.toThrow('accès refusé');
    });
  });

  describe('conversation directe', () => {
    it('ne propose que l’interlocuteur — ni ami, ni annuaire', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(DIRECT, ME.id, 'me');

      expect(usernames(result)).toEqual(['merone']);
    });
  });

  describe('conversation publique, globale ou broadcast', () => {
    it('`@me` trouve un compte de l’annuaire qui n’a JAMAIS eu de champ deletedAt', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(PUBLIC, ME.id, 'me');

      expect(usernames(result)).toContain('meeshy');
      expect(result.find(s => s.username === 'meeshy')?.badge).toBe('other');
    });

    it('met les amis avant l’annuaire, écarte les comptes supprimés, garde ceux dont deletedAt vaut null', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(PUBLIC, ME.id, 'me');

      expect(result[0]).toMatchObject({ username: 'memefriend', badge: 'friend' });
      expect(usernames(result)).toContain('menulled');
      expect(usernames(result)).not.toContain('medeleted');
      expect(usernames(result)).not.toContain('recette');
    });

    it('un broadcast cherche aussi l’annuaire, et la validation accepte ce qu’il propose', async () => {
      const { service } = serviceFor(world());

      const suggestions = await service.getUserSuggestionsForConversation(BROADCAST, ME.id, 'mee');
      const validation = await service.validateMentionPermissions(BROADCAST, suggestions.map(s => s.id), ME.id);

      expect(usernames(suggestions)).toEqual(['meeshy']);
      expect(validation.validUserIds).toEqual([STRANGER.id]);
      expect(validation.errors).toEqual([]);
    });

    it('à UNE lettre, l’annuaire n’est pas interrogé', async () => {
      const { service, prisma } = serviceFor(world());

      await service.getUserSuggestionsForConversation(PUBLIC, ME.id, 'm');

      const directoryReads = prisma.user.findMany.mock.calls.filter(call => JSON.stringify(call).includes('searchTokens'));
      expect(directoryReads).toEqual([]);
    });
  });

  describe('cache', () => {
    it('une liste vide mise en cache ne masque pas les résultats', async () => {
      const w = world();
      const { service } = serviceFor(w);

      const before = await service.getUserSuggestionsForConversation(GROUP, ME.id, 'zo');
      w.users.push(user('00000000000000000000000a', 'zoe'));
      w.participants.push({ conversationId: GROUP, userId: '00000000000000000000000a', isActive: true });
      const after = await service.getUserSuggestionsForConversation(GROUP, ME.id, 'zo');

      expect(before).toEqual([]);
      expect(usernames(after)).toEqual(['zoe']);
    });

    it('une entrée écrite sous l’ancienne clé n’est pas relue', async () => {
      cacheModule.__store.set(`mentions:suggestions:${PUBLIC}:${ME.id}:me`, '[]');
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForConversation(PUBLIC, ME.id, 'me');

      expect(usernames(result)).toContain('meeshy');
    });

    it('l’invalidation d’une conversation efface les entrées que la recherche a écrites', async () => {
      const { service } = serviceFor(world());
      await service.getUserSuggestionsForConversation(GROUP, ME.id, 'me');
      expect(cacheModule.__store.size).toBeGreaterThan(0);

      await service.invalidateCacheForConversation(GROUP);

      expect(cacheModule.__store.size).toBe(0);
    });
  });

  describe('contexte post', () => {
    it('`@me` trouve un compte hors contacts, badge other, après les amis', async () => {
      const { service } = serviceFor(world());

      const result = await service.getUserSuggestionsForPost(POST, ME.id, 'me');

      expect(result[0]).toMatchObject({ username: 'memefriend', badge: 'friend' });
      expect(result.find(s => s.username === 'meeshy')?.badge).toBe('other');
      expect(usernames(result)).not.toContain('medeleted');
    });
  });
});

/**
 * ## La porte des LIENS sur `/mentions/suggestions` (#21037)
 *
 * Relevé par l'audit adversarial de #21029, **contre une affirmation de #21029
 * lui-même** : il écrivait « les deux routes du fichier jugent enfin la même
 * appartenance », et `routes/mentions.ts` en enregistre **trois**.
 *
 * `resolveScope` épelait bien `PARTICIPATION_VIVANTE` — le bannissement était
 * jugé — mais n'interrogeait **pas** la mort du lien. Or un inscrit entré par un
 * lien ÉCHU reste `isActive` et jamais banni : l'échéance ne touche aucune des
 * deux colonnes, c'est la prémisse de toute cette famille de lots.
 *
 * Il obtenait donc la liste nominative **ENTIÈRE** de la conversation —
 * `id`, `username`, `displayName`, `avatar` de tous les membres vivants, plus
 * l'annuaire en portée `directory` — là où #21029 venait de lui refuser les
 * nommés d'**UN seul** message, dans le fichier voisin. Le lot a fermé la plus
 * petite des deux fuites et déclaré la cohérence mûre.
 */
describe('resolveScope — la mort du lien d\'entrée (#21037)', () => {
  const LIEN_ECHU = 'lnk-echu';
  const LIEN_VIVANT = 'lnk-vivant';
  const JADIS = new Date('2026-11-01T00:00:00.000Z');
  const PLUS_TARD = new Date('2099-01-01T00:00:00.000Z');

  const mondeAvecLien = (shareLinkId: string | null, ailleurs: readonly string[] = []): World => {
    const w = world();
    w.participants = w.participants.map(p =>
      p.conversationId === GROUP && p.userId === ME.id ? { ...p, shareLinkId } : p,
    );
    for (const autre of ailleurs) {
      w.participants.push({ conversationId: autre, userId: ME.id, isActive: true, shareLinkId: null });
    }
    w.links = [
      { id: LIEN_ECHU, expiresAt: JADIS },
      { id: LIEN_VIVANT, expiresAt: PLUS_TARD },
    ];
    return w;
  };

  it('ne propose RIEN à l\'inscrit entré par un lien ÉCHU', async () => {
    const { service } = serviceFor(mondeAvecLien(LIEN_ECHU));

    await expect(service.getUserSuggestionsForConversation(GROUP, ME.id, ''))
      .rejects.toThrow();
  });

  it('propose encore à celui dont le lien d\'entrée est VIVANT', async () => {
    const { service } = serviceFor(mondeAvecLien(LIEN_VIVANT));

    await expect(service.getUserSuggestionsForConversation(GROUP, ME.id, ''))
      .resolves.toBeDefined();
  });

  it('propose encore au membre qui n\'est entré par AUCUN lien', async () => {
    const { service } = serviceFor(mondeAvecLien(null));

    await expect(service.getUserSuggestionsForConversation(GROUP, ME.id, ''))
      .resolves.toBeDefined();
  });

  /**
   * **LA PORTÉE** — la garde que rien ne tenait sur #21029, et que son audit a
   * mesurée inerte sous mutation (64 témoins verts). Sans
   * `conversationId` dans le `where`, la lecture rend TOUTE participation
   * vivante du lecteur, `withoutDeadShareLinks` admet dès qu'UNE ligne admet, et
   * une ligne SANS lien est admise sans aucune requête : un seul autre
   * tête-à-tête suffirait à rendre la porte inutile.
   */
  it('juge le lien de CETTE conversation, pas celui d\'une autre participation', async () => {
    const { service } = serviceFor(mondeAvecLien(LIEN_ECHU, [FOREIGN_GROUP]));

    await expect(service.getUserSuggestionsForConversation(GROUP, ME.id, ''))
      .rejects.toThrow();
  });

  /**
   * Le témoin de PROJECTION : un champ non projeté vaut `undefined`, donc son
   * prédicat ne se déclenche jamais, donc la garde serait inerte sans qu'aucun
   * témoin de valeur ne rougisse (#20906). Le faux Prisma rend ses lignes quel
   * que soit le `select` — c'est exactement pourquoi ce témoin est nécessaire.
   */
  it('DEMANDE les colonnes du lien, et borne sa lecture à la conversation', async () => {
    const { service, prisma } = serviceFor(mondeAvecLien(LIEN_VIVANT));
    await service.getUserSuggestionsForConversation(GROUP, ME.id, '');

    const lecture = prisma.participant.findMany.mock.calls
      .map(([args]) => args as { where?: Row; select?: Row })
      .find(args => (args.select as { shareLinkId?: boolean } | undefined)?.shareLinkId === true);

    expect(lecture).toBeDefined();
    expect(lecture!.select).toMatchObject({
      shareLinkId: true,
      anonymousSession: { select: { shareLinkId: true } },
    });
    expect(lecture!.where).toMatchObject({ conversationId: GROUP, userId: ME.id });
  });
});

/**
 * #24377 — décision porteur du 2026-12-17 : une communauté NON PRIVÉE est un
 * contexte public. Le salon (un groupe) d'une communauté ouverte propose et
 * accepte toute la plateforme ; celui d'une communauté privée ou désactivée
 * reste fermé à ses membres. La recherche et l'envoi gardent UNE portée.
 */
describe('salon d’une communauté — la portée suit l’ouverture de la communauté (#24377)', () => {
  const OPEN_SALON = 'aaaaaaaaaaaaaaaaaaaaaab1';
  const PRIVATE_SALON = 'aaaaaaaaaaaaaaaaaaaaaab2';
  const DEAD_SALON = 'aaaaaaaaaaaaaaaaaaaaaab3';
  const DELETED_SALON = 'aaaaaaaaaaaaaaaaaaaaaab4';

  function communityWorld(): World {
    const base = world();
    const salons: ConversationRow[] = [
      { id: OPEN_SALON, type: 'group', community: { isPrivate: false, isActive: true } },
      { id: PRIVATE_SALON, type: 'group', community: { isPrivate: true, isActive: true } },
      { id: DEAD_SALON, type: 'group', community: { isPrivate: false, isActive: false } },
      { id: DELETED_SALON, type: 'group', community: { isPrivate: false, isActive: true, deletedAt: new Date('2026-12-01') } },
    ];
    return {
      ...base,
      conversations: [...base.conversations, ...salons],
      participants: [
        ...base.participants,
        ...salons.flatMap(salon => [
          { conversationId: salon.id, userId: ME.id, isActive: true },
          { conversationId: salon.id, userId: MEMBER_SILENT.id, isActive: true },
        ]),
      ],
    };
  }

  beforeEach(() => {
    cacheModule.__store.clear();
  });

  it('communauté ouverte : un non-membre de la plateforme est proposé, après les membres', async () => {
    const { service } = serviceFor(communityWorld());

    const result = await service.getUserSuggestionsForConversation(OPEN_SALON, ME.id, 'me');

    expect(usernames(result)[0]).toBe('melanie');
    expect(usernames(result)).toEqual(expect.arrayContaining(['meeshy', 'memefriend']));
  });

  it('communauté ouverte : ce que la recherche propose, l’envoi l’accepte', async () => {
    const { service } = serviceFor(communityWorld());

    const suggestions = await service.getUserSuggestionsForConversation(OPEN_SALON, ME.id, 'me');
    const validation = await service.validateMentionPermissions(OPEN_SALON, [STRANGER.id], ME.id);

    expect(suggestions.map(s => s.id)).toContain(STRANGER.id);
    expect(validation.validUserIds).toEqual([STRANGER.id]);
    expect(validation.errors).toEqual([]);
  });

  it.each([
    ['privée', PRIVATE_SALON],
    ['désactivée', DEAD_SALON],
    ['datée supprimée mais encore isActive', DELETED_SALON],
  ])('communauté %s : ni proposé ni accepté hors des membres', async (_label, salon) => {
    const { service } = serviceFor(communityWorld());

    const suggestions = await service.getUserSuggestionsForConversation(salon, ME.id, 'me');
    const validation = await service.validateMentionPermissions(salon, [STRANGER.id], ME.id);

    expect(usernames(suggestions)).toEqual(['melanie']);
    expect(validation.validUserIds).toEqual([]);
  });

  it('un non-membre du salon d’une communauté ouverte ne cite toujours personne', async () => {
    const { service } = serviceFor(communityWorld());

    await expect(service.getUserSuggestionsForConversation(OPEN_SALON, MEMBER_OTHER.id, 'me')).rejects.toThrow();
    const validation = await service.validateMentionPermissions(OPEN_SALON, [STRANGER.id], MEMBER_OTHER.id);
    expect(validation.validUserIds).toEqual([]);
  });

  it('la bascule en privée n’est pas masquée par le cache de la recherche', async () => {
    const w = communityWorld();
    const { service } = serviceFor(w);
    expect(usernames(await service.getUserSuggestionsForConversation(OPEN_SALON, ME.id, 'me'))).toContain('meeshy');

    const salon = w.conversations.find(c => c.id === OPEN_SALON)!;
    salon.community = { isPrivate: true, isActive: true };

    expect(usernames(await service.getUserSuggestionsForConversation(OPEN_SALON, ME.id, 'me'))).toEqual(['melanie']);
  });

  it('canMentionUser suit la même portée', async () => {
    const { service } = serviceFor(communityWorld());

    await expect(service.canMentionUser(OPEN_SALON, STRANGER.id)).resolves.toBe(true);
    await expect(service.canMentionUser(PRIVATE_SALON, STRANGER.id)).resolves.toBe(false);
  });
});
