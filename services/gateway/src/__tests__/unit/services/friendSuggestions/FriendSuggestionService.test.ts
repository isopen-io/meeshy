/**
 * Les suggestions d'amis du jour (#21314) contre une base en mémoire : la
 * collecte des candidats, le journal qui tient la sélection stable, le délai
 * de retour et les filtres fail-closed.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

const hiddenFromSearch = new Set<string>();
jest.mock('../../../../services/profile-discoverability', () => ({
  keepDiscoverable: async (_prisma: unknown, _viewerId: string, rows: ReadonlyArray<{ id: string }>) =>
    rows.filter((row) => !hiddenFromSearch.has(row.id)),
}));

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { FriendSuggestionService } from '../../../../services/friendSuggestions/FriendSuggestionService';
import { dailyOffset } from '../../../../services/friendSuggestions/dailySelection';
import { friendSuggestionDay, FriendSuggestionsResponseSchema } from '@meeshy/shared/types/friend-suggestions';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const oid = (n: number): string => n.toString(16).padStart(24, '0');
const VIEWER = oid(1);
const NOW = new Date('2026-12-02T10:00:00.000Z');
const daysLater = (days: number): Date => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);
const ADULT_BIRTH = new Date('1990-01-01T00:00:00.000Z');
const MINOR_BIRTH = new Date('2011-06-01T00:00:00.000Z');

const operators: Record<string, (value: unknown, arg: unknown) => boolean> = {
  in: (value, arg) => (arg as unknown[]).includes(value),
  notIn: (value, arg) => !(arg as unknown[]).includes(value),
  not: (value, arg) => (arg === null ? value !== null && value !== undefined : value !== arg),
  gte: (value, arg) => value !== null && value !== undefined && (value as string | Date) >= (arg as string | Date),
  has: (value, arg) => Array.isArray(value) && value.includes(arg),
  isSet: (value, arg) => (value !== undefined) === arg,
};

function matches(row: Row, where: Where | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, condition]) => {
    if (key === 'conversation') return row.conversation === (condition as Where).type;
    if (key === 'OR') return (condition as Where[]).some((branch) => matches(row, branch));
    if (key === 'AND') return (condition as Where[]).every((branch) => matches(row, branch));
    const value = row[key];
    if (condition === null) return value === null || value === undefined;
    if (condition instanceof Date || typeof condition !== 'object') return value === condition;
    return Object.entries(condition as Where).every(([operator, arg]) => operators[operator]!(value, arg));
  });
}

function table(rows: Row[], calls: { count: number }) {
  const ordered = (found: Row[], orderBy?: Record<string, 'asc' | 'desc'>): Row[] => {
    const [field, direction] = Object.entries(orderBy ?? {})[0] ?? [];
    if (!field) return found;
    const sign = direction === 'desc' ? -1 : 1;
    return [...found].sort((a, b) => ((a[field] as string) > (b[field] as string) ? sign : -sign));
  };
  const findMany = async (args: { where?: Where; skip?: number; take?: number; orderBy?: Record<string, 'asc' | 'desc'> } = {}) => {
    calls.count += 1;
    const skip = args.skip ?? 0;
    return ordered(rows.filter((row) => matches(row, args.where)), args.orderBy).slice(skip, skip + (args.take ?? rows.length));
  };
  return {
    rows,
    findMany,
    groupBy: async (args: { by: readonly [string]; where?: Where }) => {
      const [field] = args.by;
      return [...new Set((await findMany({ where: args.where })).map((row) => row[field]))].map((value) => ({ [field]: value }));
    },
    findUnique: async (args: { where: Where }) => (await findMany({ where: args.where }))[0] ?? null,
    findFirst: async (args: { where: Where }) => (await findMany({ where: args.where }))[0] ?? null,
    count: async (args: { where?: Where } = {}) => (await findMany(args)).length,
    createMany: async (args: { data: Row[] }) => {
      calls.count += 1;
      args.data.forEach((data, index) => rows.push({ id: `row-${rows.length + index}`, dismissedAt: null, ...data }));
      return { count: args.data.length };
    },
    update: async (args: { where: Where; data: Row }) => {
      calls.count += 1;
      const row = rows.find((candidate) => matches(candidate, args.where))!;
      Object.assign(row, args.data);
      return row;
    },
  };
}

function world(options: { randomPicks?: number; fillers?: number } = {}) {
  const calls = { count: 0 };
  const db = {
    user: withBlockRawRead(table([], calls)),
    userContact: table([], calls),
    userRelation: table([], calls),
    friendRequest: table([], calls),
    communityMember: table([], calls),
    community: table([], calls),
    conversation: table([], calls),
    message: table([], calls),
    participant: table([], calls),
    friendSuggestion: table([], calls),
    $runCommandRaw: async ({ query }: { query: { conversationId: { $in: { $oid: string }[] }; messageSource: string } }) => {
      calls.count += 1;
      const spoken = db.message.rows.filter((row) => row.messageSource === query.messageSource).map((row) => row.conversationId);
      return { values: query.conversationId.$in.filter(({ $oid }) => spoken.includes($oid)) };
    },
  };

  const user = (n: number, overrides: Row = {}): string => {
    db.user.rows.push({
      id: oid(n),
      username: `user${n}`,
      displayName: `User ${n}`,
      avatar: null,
      birthDate: ADULT_BIRTH,
      systemLanguage: 'fr',
      regionalLanguage: null,
      isActive: true,
      deletedAt: null,
      blockedUserIds: [],
      ...overrides,
    });
    return oid(n);
  };
  const linked = (a: string, b: string, level: string): void => {
    const [userLowId, userHighId] = [a, b].sort() as [string, string];
    db.userRelation.rows.push({ userLowId, userHighId, grantedByLow: level, grantedByHigh: level, updatedAt: NOW });
  };
  const friends = (a: string, b: string): void => linked(a, b, 'FRIEND');
  const close = (a: string, b: string, level: 'CLOSE' | 'BLOOD' = 'CLOSE'): void => linked(a, b, level);
  const contact = (ownerId: string, matchedUserId: string | null): void => {
    db.userContact.rows.push({ ownerId, matchedUserId, contactKey: `${ownerId}-${db.userContact.rows.length}` });
  };
  const community = (id: string, name: string, memberIds: readonly string[]): void => {
    db.community.rows.push({ id, name, isActive: true, deletedAt: null });
    memberIds.forEach((userId) => db.communityMember.rows.push({ communityId: id, userId, isActive: true }));
  };
  const request = (senderId: string, receiverId: string, status: string): void => {
    db.friendRequest.rows.push({ senderId, receiverId, status, updatedAt: NOW, respondedAt: null });
  };
  const globalMessage = (userId: string, createdAt: Date = NOW): void => {
    if (db.conversation.rows.length === 0) db.conversation.rows.push({ id: 'global', identifier: 'meeshy' });
    const participantId = `p-${userId}`;
    if (!db.participant.rows.some((p) => p.id === participantId)) db.participant.rows.push({ id: participantId, userId });
    db.message.rows.push({ conversationId: 'global', senderId: participantId, messageSource: 'user', deletedAt: null, createdAt });
  };

  const directTalk = (otherId: string, writerId: string | null): void => {
    const conversationId = `direct-${otherId}`;
    [VIEWER, otherId].forEach((userId) =>
      db.participant.rows.push({ id: `${conversationId}-${userId}`, userId, conversationId, isActive: true, conversation: 'direct' }),
    );
    if (writerId) db.message.rows.push({ conversationId, senderId: `${conversationId}-${writerId}`, messageSource: 'user', deletedAt: null, createdAt: NOW });
  };

  user(1);
  Array.from({ length: options.fillers ?? 500 }, (_, index) =>
    db.user.rows.push({ id: oid(100_000 + index), username: `filler${index}`, systemLanguage: 'zz', regionalLanguage: null, isActive: true, deletedAt: null, birthDate: ADULT_BIRTH, blockedUserIds: [] }),
  );
  const service = new FriendSuggestionService(db as never, () => options.randomPicks ?? 0);
  const ids = async (now: Date = NOW): Promise<string[]> => (await service.today(VIEWER, now))!.suggestions.map((s) => s.id);
  return { db, calls, service, user, friends, close, contact, community, request, globalMessage, directTalk, linked, ids };
}

beforeEach(() => hiddenFromSearch.clear());

describe('FriendSuggestionService.today — les candidats et leurs raisons', () => {
  it('propose le carnet du lecteur, qui l’a dans le sien, les amis d’amis, le carnet des amis et les communautés partagées', async () => {
    const w = world();
    const [friendA, friendB] = [w.user(2), w.user(3)];
    w.friends(VIEWER, friendA);
    w.friends(VIEWER, friendB);
    const inMyContacts = w.user(10);
    const hasMe = w.user(11);
    const friendOfFriends = w.user(12);
    const inFriendsContacts = w.user(13);
    const coMember = w.user(14, { systemLanguage: 'pt' });
    w.contact(VIEWER, inMyContacts);
    w.contact(VIEWER, null);
    w.contact(hasMe, VIEWER);
    w.friends(friendA, friendOfFriends);
    w.friends(friendB, friendOfFriends);
    w.contact(friendA, inFriendsContacts);
    w.contact(friendB, inFriendsContacts);
    w.community('c1', 'Lisbonne', [VIEWER, coMember]);

    const response = await w.service.today(VIEWER, NOW);

    expect(FriendSuggestionsResponseSchema.safeParse(response).success).toBe(true);
    const language = { kind: 'shared-language', languages: ['fr'] };
    expect(response?.suggestions.map((s) => [s.id, s.reasons])).toEqual([
      [inMyContacts, [{ kind: 'in-your-contacts' }, language]],
      [hasMe, [{ kind: 'has-you-in-contacts' }, language]],
      [friendOfFriends, [{ kind: 'mutual-friends', count: 2 }, language]],
      [inFriendsContacts, [{ kind: 'in-a-friends-contacts', count: 2 }, language]],
      [coMember, [{ kind: 'shared-community', count: 1, communityName: 'Lisbonne' }]],
    ]);
  });

  it('sert de quoi dessiner la carte : langues, bannière, et le pays seulement s’il diffère de celui du lecteur', async () => {
    const w = world();
    w.db.user.rows[0]!.registrationCountry = 'FR';
    const abroad = w.user(10, { registrationCountry: 'pt', regionalLanguage: 'pt', banner: 'https://cdn/b.jpg' });
    const sameCountry = w.user(11, { registrationCountry: 'FR' });
    [abroad, sameCountry].forEach((id) => w.contact(VIEWER, id));

    const served = (await w.service.today(VIEWER, NOW))!.suggestions;
    const card = (id: string) => served.find((s) => s.id === id)!;

    expect(card(abroad)).toMatchObject({ countryCode: 'PT', languages: ['fr', 'pt'], bannerUrl: 'https://cdn/b.jpg' });
    expect(card(sameCountry).countryCode).toBeNull();
    expect(FriendSuggestionsResponseSchema.safeParse(await w.service.today(VIEWER, NOW)).success).toBe(true);
  });

  it('dit le jour, la taille visée et l’heure du prochain renouvellement', async () => {
    const w = world();
    Array.from({ length: 12 }, (_, index) => w.contact(VIEWER, w.user(20 + index)));

    const response = await w.service.today(VIEWER, NOW);

    expect(response).toMatchObject({ day: '2026-12-02', dailyLimit: 10, refreshesAt: '2026-12-03T00:00:00.000Z' });
    expect(response?.suggestions).toHaveLength(10);
  });

  it('réduit la taille visée quand le réseau grandit', async () => {
    const w = world();
    Array.from({ length: 5 }, (_, index) => w.friends(VIEWER, w.user(100 + index)));
    Array.from({ length: 12 }, (_, index) => w.contact(VIEWER, w.user(20 + index)));

    const response = await w.service.today(VIEWER, NOW);

    expect(response?.dailyLimit).toBe(6);
    expect(response?.suggestions).toHaveLength(6);
  });

  it('rend null pour un lecteur inconnu', async () => {
    expect(await world().service.today(oid(999), NOW)).toBeNull();
  });

  it('ne lit pas la base une fois par candidat', async () => {
    const few = world();
    Array.from({ length: 2 }, (_, index) => few.contact(VIEWER, few.user(20 + index)));
    const many = world();
    Array.from({ length: 9 }, (_, index) => many.contact(VIEWER, many.user(20 + index)));

    await few.service.today(VIEWER, NOW);
    await many.service.today(VIEWER, NOW);

    expect(many.calls.count).toBe(few.calls.count);
  });
});

describe('FriendSuggestionService.today — les filtres fail-closed', () => {
  it('écarte un ami, toute demande existante quel que soit son statut, un blocage dans chaque sens, un compte inactif, supprimé ou introuvable', async () => {
    const w = world();
    const kept = w.user(10);
    const friend = w.user(11);
    const pending = w.user(12);
    const rejected = w.user(13);
    const blockedByMe = w.user(14);
    const blocksMe = w.user(15, { blockedUserIds: [VIEWER] });
    const inactive = w.user(16, { isActive: false });
    const deleted = w.user(17, { deletedAt: NOW });
    const hidden = w.user(18);
    w.db.user.rows[0]!.blockedUserIds = [blockedByMe];
    w.friends(VIEWER, friend);
    w.request(VIEWER, pending, 'pending');
    w.request(rejected, VIEWER, 'rejected');
    hiddenFromSearch.add(hidden);
    [kept, friend, pending, rejected, blockedByMe, blocksMe, inactive, deleted, hidden].forEach((id) => w.contact(VIEWER, id));

    expect(await w.ids()).toEqual([kept]);
  });

  it('propose le Proche d’un Proche d’un Proche, Sang compris, mais pas au bout d’une chaîne de simples amis', async () => {
    const w = world();
    const [p1, p2, p3] = [w.user(2), w.user(3), w.user(4)];
    w.close(VIEWER, p1);
    w.close(p1, p2, 'BLOOD');
    w.close(p2, p3);
    const [f1, f2, f3] = [w.user(5), w.user(6), w.user(7)];
    w.friends(VIEWER, f1);
    w.friends(f1, f2);
    w.friends(f2, f3);

    const served = (await w.service.today(VIEWER, NOW))!.suggestions;

    expect(served.map((s) => s.id).sort()).toEqual([p2, p3, f2].sort());
    expect(served.find((s) => s.id === p3)!.reasons).toEqual([{ kind: 'close-circle-chain' }, { kind: 'shared-language', languages: ['fr'] }]);
    expect(served.find((s) => s.id === p2)!.reasons.map((r) => r.kind)).not.toContain('close-circle-chain');
  });

  it('propose à un mineur l’adulte qui a son numéro dans son carnet', async () => {
    const w = world();
    w.db.user.rows[0]!.birthDate = MINOR_BIRTH;
    const adultWithMyNumber = w.user(11);
    w.contact(adultWithMyNumber, VIEWER);

    expect(await w.ids()).toEqual([adultWithMyNumber]);
  });

  it('ne propose pas à un mineur un adulte que seule une communauté relie, mais bien celui du carnet d’un ami', async () => {
    const w = world();
    w.db.user.rows[0]!.birthDate = MINOR_BIRTH;
    const friend = w.user(2, { birthDate: MINOR_BIRTH });
    w.friends(VIEWER, friend);
    const adultFromCommunity = w.user(10);
    const adultInFriendsContacts = w.user(12);
    const minorFromCommunity = w.user(13, { birthDate: MINOR_BIRTH });
    w.community('c1', 'Lycée', [VIEWER, adultFromCommunity, minorFromCommunity]);
    w.contact(friend, adultInFriendsContacts);

    expect((await w.ids()).sort()).toEqual([adultInFriendsContacts, minorFromCommunity].sort());
  });
});

describe('FriendSuggestionService.today — la taille de la plateforme et le hasard', () => {
  it('sur une petite plateforme, la taille visée suit le nombre de comptes', async () => {
    const w = world({ fillers: 120 });
    const friend = w.user(2);
    w.friends(VIEWER, friend);
    [10, 11, 12, 13, 14].forEach((n) => w.friends(friend, w.user(n)));

    const response = (await w.service.today(VIEWER, NOW))!;

    expect(response.dailyLimit).toBe(3);
    expect(response.suggestions).toHaveLength(3);
  });

  it('les jours de hasard, deux personnes sans lien d’une langue du lecteur ferment la liste', async () => {
    const w = world({ randomPicks: 2 });
    const friend = w.user(2);
    w.friends(VIEWER, friend);
    const linked = [10, 11, 12].map((n) => w.user(n));
    linked.forEach((id) => w.friends(friend, id));
    const strangers = [20, 21, 22, 23].map((n) => w.user(n));
    w.user(24, { systemLanguage: 'pt' });
    w.user(25, { birthDate: MINOR_BIRTH });

    const served = (await w.service.today(VIEWER, NOW))!.suggestions;

    expect(served.slice(0, 3).map((s) => s.id).sort()).toEqual([...linked].sort());
    expect(served.slice(3)).toHaveLength(2);
    expect(served.slice(3).every((s) => strangers.includes(s.id))).toBe(true);
    expect(served[3]!.reasons).toEqual([{ kind: 'shared-language', languages: ['fr'] }]);
  });

  const proposedAlone = async (w: ReturnType<typeof world>, day: number): Promise<string[]> => {
    w.db.friendSuggestion.rows.length = 0;
    return w.ids(daysLater(day));
  };

  it('au fil des jours, le hasard atteint tout l’annuaire, pas seulement ses premiers comptes', async () => {
    const w = world({ randomPicks: 2 });
    const directory = Array.from({ length: 900 }, (_, index) => w.user(1000 + index));
    const firstWindow = new Set(directory.slice(0, 300));

    const drawn = new Set<string>();
    for (let day = 0; day < 60; day += 1) (await proposedAlone(w, day)).forEach((id) => drawn.add(id));

    const beyondTheFirstWindow = [...drawn].filter((id) => !firstWindow.has(id));
    expect(drawn.size).toBeGreaterThan(60);
    expect(beyondTheFirstWindow.length).toBeGreaterThan(drawn.size / 3);
  });

  it('au bout de l’annuaire, la fenêtre du jour reprend au début : le tirage reste complet', async () => {
    const w = world({ randomPicks: 2 });
    const directory = [VIEWER, ...Array.from({ length: 300 }, (_, index) => w.user(1000 + index))];
    const startsOnTheLastAccount = (day: number) =>
      dailyOffset(VIEWER, friendSuggestionDay(daysLater(day)), directory.length) === directory.length - 1;
    const day = Array.from({ length: 5_000 }, (_, index) => index).find(startsOnTheLastAccount)!;

    expect(await proposedAlone(w, day)).toHaveLength(2);
  });

  it('le même jour, le tirage est le même', async () => {
    const w = world({ randomPicks: 2 });
    Array.from({ length: 900 }, (_, index) => w.user(1000 + index));

    expect(await proposedAlone(w, 3)).toEqual(await proposedAlone(w, 3));
  });

  it('les autres jours, aucune personne sans lien n’entre', async () => {
    const w = world({ randomPicks: 0 });
    const friend = w.user(2);
    w.friends(VIEWER, friend);
    const linked = w.user(10);
    w.friends(friend, linked);
    w.user(20);

    expect(await w.ids()).toEqual([linked]);
  });
});

describe('FriendSuggestionService.today — le repli du nouveau venu', () => {
  it('sans aucun signal, propose des auteurs du salon global qui partagent une langue', async () => {
    const w = world();
    const sameLanguage = w.user(10);
    const otherLanguage = w.user(11, { systemLanguage: 'pt' });
    w.globalMessage(sameLanguage);
    w.globalMessage(otherLanguage);
    w.globalMessage(VIEWER);

    const response = await w.service.today(VIEWER, NOW);

    expect(response?.suggestions).toEqual([
      expect.objectContaining({ id: sameLanguage, reasons: [{ kind: 'shared-language', languages: ['fr'] }] }),
    ]);
  });

  it('ne range pas le repli par récence des messages', async () => {
    const order = async (recentFirst: boolean): Promise<string[]> => {
      const w = world();
      const authors = Array.from({ length: 8 }, (_, index) => w.user(10 + index));
      const dated = recentFirst ? authors : [...authors].reverse();
      dated.forEach((id, index) => w.globalMessage(id, new Date(NOW.getTime() - index * 60_000)));
      return w.ids();
    };

    expect(await order(true)).toEqual(await order(false));
  });

  it('ne puise pas dans le salon global dès qu’un signal existe', async () => {
    const w = world();
    const fromContacts = w.user(10);
    w.contact(VIEWER, fromContacts);
    w.globalMessage(w.user(11));

    expect(await w.ids()).toEqual([fromContacts]);
  });
});

describe('FriendSuggestionService.today — la sélection tient toute la journée', () => {
  it('relit le journal : un candidat apparu depuis n’entre pas avant demain', async () => {
    const w = world();
    const first = w.user(10);
    w.contact(VIEWER, first);
    await w.ids();
    const journalSize = w.db.friendSuggestion.rows.length;

    w.contact(VIEWER, w.user(11));

    expect(await w.ids(daysLater(0.5))).toEqual([first]);
    expect(w.db.friendSuggestion.rows).toHaveLength(journalSize);
  });

  it('retire de la relecture qui est devenu inéligible : demande créée, blocage, compte désactivé', async () => {
    const w = world();
    const [asked, blocked, deactivated, kept] = [w.user(10), w.user(11), w.user(12), w.user(13)];
    [asked, blocked, deactivated, kept].forEach((id) => w.contact(VIEWER, id));
    expect(await w.ids()).toHaveLength(4);

    w.request(VIEWER, asked, 'pending');
    w.db.user.rows[0]!.blockedUserIds = [blocked];
    w.db.user.rows.find((row) => row.id === deactivated)!.isActive = false;

    expect(await w.ids()).toEqual([kept]);
  });

  it('sert la sélection même quand une lecture concurrente a déjà écrit le journal', async () => {
    const w = world();
    const first = w.user(10);
    w.contact(VIEWER, first);
    w.db.friendSuggestion.createMany = async () => {
      throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    };

    expect(await w.ids()).toEqual([first]);
  });
});

describe('FriendSuggestionService — le délai de retour', () => {
  it('une personne proposée et pas encore invitée reste disponible le lendemain', async () => {
    const w = world();
    const first = w.user(10);
    w.contact(VIEWER, first);
    expect(await w.ids()).toEqual([first]);

    expect(await w.ids(daysLater(1))).toEqual([first]);
  });

  it('une personne jamais proposée passe devant celle déjà proposée, même plus faiblement liée', async () => {
    const w = world();
    const seen = w.user(10);
    w.contact(VIEWER, seen);
    expect(await w.ids()).toEqual([seen]);

    const fresh = w.user(11);
    w.contact(fresh, VIEWER);
    expect(await w.ids(daysLater(1))).toEqual([fresh, seen]);
  });

  it('une personne écartée sort de la sélection du jour', async () => {
    const w = world();
    const [dismissed, kept] = [w.user(10), w.user(11)];
    [dismissed, kept].forEach((id) => w.contact(VIEWER, id));
    await w.ids();

    expect(await w.service.dismiss(VIEWER, dismissed, NOW)).toBe('dismissed');

    expect(await w.ids()).toEqual([kept]);
  });

  it('écarter une personne proposée plusieurs jours de suite la retire pour de bon : une ligne plus ancienne ne la ramène pas', async () => {
    const w = world();
    const repeated = w.user(10);
    w.contact(VIEWER, repeated);
    ['2026-11-30', '2026-12-01'].forEach((day, index) =>
      w.db.friendSuggestion.rows.push({ id: `old-${index}`, userId: VIEWER, suggestedUserId: repeated, day, rank: 0, reasons: [{ kind: 'in-your-contacts' }], dismissedAt: null }),
    );
    expect(await w.ids()).toEqual([repeated]);

    await w.service.dismiss(VIEWER, repeated, NOW);

    expect(await w.ids()).toEqual([]);
    expect(await w.ids(daysLater(5))).toEqual([]);
  });

  it('une personne écartée ne revient pas avant quatorze jours APRÈS le geste', async () => {
    const w = world();
    const dismissed = w.user(10);
    w.contact(VIEWER, dismissed);
    await w.ids();
    await w.service.dismiss(VIEWER, dismissed, daysLater(10));

    expect(await w.ids(daysLater(16))).toEqual([]);
    expect(await w.ids(daysLater(25))).toEqual([dismissed]);
  });

  it('écarter deux fois ne change rien : la première date reste', async () => {
    const w = world();
    const dismissed = w.user(10);
    w.contact(VIEWER, dismissed);
    await w.ids();
    await w.service.dismiss(VIEWER, dismissed, NOW);

    expect(await w.service.dismiss(VIEWER, dismissed, daysLater(3))).toBe('dismissed');
    expect(w.db.friendSuggestion.rows[0]!.dismissedAt).toEqual(NOW);
  });

  it('refuse d’écarter une personne qui n’a jamais été proposée au lecteur', async () => {
    const w = world();

    expect(await w.service.dismiss(VIEWER, w.user(10), NOW)).toBe('not-found');
    expect(w.db.friendSuggestion.rows).toHaveLength(0);
  });
});

describe('FriendSuggestionService.today — la file des personnes disponibles (#26118)', () => {
  const journaled = (w: ReturnType<typeof world>, n: number, day: string, rank = 0): string => {
    const id = w.user(n);
    w.db.friendSuggestion.rows.push({ id: `j-${n}`, userId: VIEWER, suggestedUserId: id, day, rank, reasons: [{ kind: 'in-your-contacts' }], dismissedAt: null });
    return id;
  };

  it('les propositions du jour s’ajoutent aux précédentes, les plus récentes d’abord, chacune avec son jour', async () => {
    const w = world();
    const older = journaled(w, 10, '2026-10-01');
    const yesterday = [journaled(w, 11, '2026-12-01', 0), journaled(w, 12, '2026-12-01', 1)];
    const fresh = w.user(13);
    w.contact(VIEWER, fresh);

    const served = (await w.service.today(VIEWER, NOW))!.suggestions;

    expect(served.map((s) => [s.id, s.suggestedOn])).toEqual([
      [fresh, '2026-12-02'],
      [yesterday[0], '2026-12-01'],
      [yesterday[1], '2026-12-01'],
      [older, '2026-10-01'],
    ]);
  });

  it('garde les cent dernières personnes disponibles', async () => {
    const w = world();
    const all = Array.from({ length: 120 }, (_, index) => journaled(w, 1000 + index, `2026-${index < 60 ? '10' : '11'}-01`, index));

    const response = await w.service.today(VIEWER, NOW);

    expect(FriendSuggestionsResponseSchema.safeParse(response).success).toBe(true);
    expect(response!.suggestions).toHaveLength(100);
    expect(response!.suggestions[0]!.id).toBe(all[60]);
    expect(response!.dailyLimit).toBeLessThanOrEqual(10);
  });

  it('une place libérée par une personne partie se remplit d’une plus ancienne', async () => {
    const w = world();
    const all = Array.from({ length: 101 }, (_, index) => journaled(w, 1000 + index, '2026-11-01', index));
    w.request(VIEWER, all[0]!, 'pending');

    expect(await w.ids()).toEqual(all.slice(1));
  });

  it('une personne encore disponible n’est pas journalisée une seconde fois', async () => {
    const w = world();
    const kept = journaled(w, 10, '2026-12-01');
    w.contact(VIEWER, kept);

    expect(await w.ids()).toEqual([kept]);
    expect(w.db.friendSuggestion.rows).toHaveLength(1);
  });

  it('quitte la file : demande dans un sens ou dans l’autre, Connaissance, message échangé en tête-à-tête', async () => {
    const w = world();
    const [asked, asksMe, acquaintance, wroteTo, wroteMe, opened] = [10, 11, 12, 13, 14, 15].map((n, rank) => journaled(w, n, '2026-12-01', rank)) as [string, string, string, string, string, string];
    w.request(VIEWER, asked, 'pending');
    w.request(asksMe, VIEWER, 'pending');
    w.linked(VIEWER, acquaintance, 'ACQUAINTANCE');
    w.directTalk(wroteTo, VIEWER);
    w.directTalk(wroteMe, wroteMe);
    w.directTalk(opened, null);

    expect(await w.ids()).toEqual([opened]);
  });
});
