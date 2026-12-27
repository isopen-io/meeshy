/**
 * `amitieAcceptee` — le site UNIQUE de « ces deux comptes sont-ils amis ? »
 * (#4866). Consolidé depuis trois copies (PresenceVisibilityService,
 * routes/signal-protocol.ts, la garde de visibilité d'un post), la loi
 * n'avait aucun témoin propre : un `friendRequest.findFirst` doublé
 * inconditionnellement dans les suites qui la traversent rend vert
 * n'importe quel `where`, y compris un `where` qui aurait perdu
 * `status: 'accepted'`.
 *
 * Le double ici HONORE le `where` (`findFirstHonouringWhere`, #4585) : la
 * fixture porte, entre les DEUX mêmes comptes, une ligne `pending` et une
 * `rejected` — ce que le `where` doit écarter, sans quoi le double n'a rien
 * à honorer.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  accordsDonnesParmi,
  amitieAcceptee,
  amisAcceptes,
  amisAcceptesParmi,
  amisDepuisParmi,
  amisPresentsOuPasses,
  niveauEffectif,
  niveauEffectifUniforme,
  niveauxParmi,
} from '../../../services/friendship';
import { relationStore } from '../../helpers/user-relation-store';
import { backfillFriendship } from '../../../services/relations/userRelationWriter';
import { findFirstHonouringWhere } from '../../helpers/find-first-honouring-where';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const ALICE = 'alice-id';
const BOB = 'bob-id';
const CAROL = 'carol-id';

const NO_RELATION = { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) };

function prismaWith(rows: ReadonlyArray<MongoDocument>) {
  return { friendRequest: { findFirst: findFirstHonouringWhere(rows) }, userRelation: NO_RELATION };
}

describe('amitieAcceptee', () => {
  it('est vraie quand la demande ACCEPTÉE va du premier compte vers le second', async () => {
    const prisma = prismaWith([{ id: 'fr-1', senderId: ALICE, receiverId: BOB, status: 'accepted' }]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(true);
  });

  it('est vraie quand la demande ACCEPTÉE va du second compte vers le premier — les deux sens comptent', async () => {
    const prisma = prismaWith([{ id: 'fr-1', senderId: BOB, receiverId: ALICE, status: 'accepted' }]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(true);
  });

  it("est fausse quand la seule demande entre les deux comptes est EN ATTENTE", async () => {
    const prisma = prismaWith([{ id: 'fr-1', senderId: ALICE, receiverId: BOB, status: 'pending' }]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(false);
  });

  it('est fausse quand la seule demande entre les deux comptes a été REFUSÉE', async () => {
    const prisma = prismaWith([{ id: 'fr-1', senderId: ALICE, receiverId: BOB, status: 'rejected' }]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(false);
  });

  it('écarte une demande pending ET une demande rejected entre les deux comptes, même en présence de bruit tiers accepté', async () => {
    const prisma = prismaWith([
      { id: 'fr-pending', senderId: ALICE, receiverId: BOB, status: 'pending' },
      { id: 'fr-rejected', senderId: BOB, receiverId: ALICE, status: 'rejected' },
      // Bruit : une amitié acceptée, mais avec un TIERS — ne doit pas faire
      // gagner ALICE/BOB par erreur d'appariement du OR.
      { id: 'fr-tiers', senderId: ALICE, receiverId: CAROL, status: 'accepted' },
    ]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(false);
  });

  it('accorde le verdict quand une ligne pending/rejected coexiste avec la ligne acceptée entre les deux mêmes comptes', async () => {
    const prisma = prismaWith([
      { id: 'fr-pending', senderId: ALICE, receiverId: BOB, status: 'pending' },
      { id: 'fr-rejected', senderId: BOB, receiverId: ALICE, status: 'rejected' },
      { id: 'fr-accepted', senderId: ALICE, receiverId: BOB, status: 'accepted' },
    ]);
    await expect(amitieAcceptee(prisma, ALICE, BOB)).resolves.toBe(true);
  });

  it('est fausse pour deux identifiants identiques, SANS interroger Prisma', async () => {
    const findFirst = jest.fn<any>();
    const prisma = { friendRequest: { findFirst }, userRelation: NO_RELATION };
    await expect(amitieAcceptee(prisma, ALICE, ALICE)).resolves.toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('est fausse quand un identifiant est vide, SANS interroger Prisma', async () => {
    const findFirst = jest.fn<any>();
    const prisma = { friendRequest: { findFirst }, userRelation: NO_RELATION };
    await expect(amitieAcceptee(prisma, '', BOB)).resolves.toBe(false);
    await expect(amitieAcceptee(prisma, ALICE, '')).resolves.toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('interroge par le couple exact (status accepted + OR des deux sens), preuve par mutation', async () => {
    const findFirst = jest.fn<any>().mockResolvedValue(null);
    const prisma = { friendRequest: { findFirst }, userRelation: NO_RELATION };
    await amitieAcceptee(prisma, ALICE, BOB);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        status: 'accepted',
        OR: [
          { senderId: ALICE, receiverId: BOB },
          { senderId: BOB, receiverId: ALICE },
        ],
      },
      select: { senderId: true, receiverId: true, respondedAt: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
  });
});


// ── #13927 : le site UNIQUE du niveau effectif ───────────────────────────────

const LOW = 'a'.repeat(24);
const HIGH = 'b'.repeat(24);
const OTHER = 'c'.repeat(24);
const FAR = 'd'.repeat(24);

const relationRow = (over: Record<string, unknown> = {}) => ({
  id: 'rel-1',
  userLowId: LOW,
  userHighId: HIGH,
  grantedByLow: 'FRIEND',
  grantedByHigh: 'FRIEND',
  transitions: [],
  updatedAt: new Date('2026-10-01T00:00:00.000Z'),
  ...over,
});

const acceptedRequest = (senderId: string, receiverId: string, over: Record<string, unknown> = {}) => ({
  id: `fr-${senderId.slice(0, 2)}${receiverId.slice(0, 2)}`,
  senderId,
  receiverId,
  status: 'accepted',
  updatedAt: new Date('2026-09-01T00:00:00.000Z'),
  ...over,
});

describe('niveauEffectif', () => {
  it('est le MINIMUM des deux accords de la ligne UserRelation, dans les deux orientations', async () => {
    const { prisma } = relationStore({ relations: [relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE' })] });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('CLOSE');
    await expect(niveauEffectif(prisma as never, HIGH, LOW)).resolves.toBe('CLOSE');
  });

  it('ne sert rien à sens unique : un accord PUBLIC d\'un côté ramène le lien à PUBLIC', async () => {
    const { prisma } = relationStore({ relations: [relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'PUBLIC' })] });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('PUBLIC');
  });

  it('à défaut de ligne, une demande ACCEPTÉE se lit FRIEND (repli, sans rétrogradation rétroactive)', async () => {
    const { prisma } = relationStore({ friendRequests: [acceptedRequest(HIGH, LOW)] });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('FRIEND');
  });

  it('à défaut de ligne, une demande en attente ou refusée ne vaut rien', async () => {
    const { prisma } = relationStore({
      friendRequests: [acceptedRequest(LOW, HIGH, { status: 'pending' }), acceptedRequest(HIGH, LOW, { status: 'rejected' })],
    });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('PUBLIC');
  });

  it('une baisse gravée APRÈS l\'acceptation l\'emporte : une vieille demande acceptée ne la relève pas', async () => {
    const { prisma } = relationStore({
      relations: [
        relationRow({
          grantedByLow: 'ACQUAINTANCE',
          grantedByHigh: 'FRIEND',
          transitions: [{ actorId: LOW, from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date('2026-09-20T00:00:00.000Z') }],
        }),
      ],
      friendRequests: [acceptedRequest(LOW, HIGH)],
    });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('ACQUAINTANCE');
  });

  it('une ligne née plus bas SANS baisse (Connaissance avant le rattrapage) ne fait perdre aucun ami : la demande acceptée se lit FRIEND', async () => {
    const { prisma } = relationStore({
      relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' })],
      friendRequests: [acceptedRequest(LOW, HIGH)],
    });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('FRIEND');
  });

  it('une baisse ANTÉRIEURE à l\'acceptation (amitié rompue puis renouée, écriture du lien ratée) ne retient rien', async () => {
    const { prisma } = relationStore({
      relations: [
        relationRow({
          grantedByLow: 'PUBLIC',
          grantedByHigh: 'PUBLIC',
          transitions: [{ actorId: LOW, from: 'FRIEND', to: 'PUBLIC', at: new Date('2026-08-01T00:00:00.000Z') }],
        }),
      ],
      friendRequests: [acceptedRequest(HIGH, LOW, { respondedAt: new Date('2026-09-01T00:00:00.000Z') })],
    });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('FRIEND');
  });

  it('lit un niveau illisible comme PUBLIC et deux identifiants identiques ou vides comme PUBLIC', async () => {
    const { prisma } = relationStore({ relations: [relationRow({ grantedByLow: 'GALAXY' })] });
    await expect(niveauEffectif(prisma as never, LOW, HIGH)).resolves.toBe('PUBLIC');
    await expect(niveauEffectif(prisma as never, LOW, LOW)).resolves.toBe('PUBLIC');
    await expect(niveauEffectif(prisma as never, '', HIGH)).resolves.toBe('PUBLIC');
  });
});

describe('niveauEffectifUniforme — la MÊME loi, lue sans que le lien décide des lectures', () => {
  const baisse = { actorId: LOW, from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date('2026-09-20T00:00:00.000Z') };
  const mondes = {
    'aucun lien': {},
    'ami par la ligne': { relations: [relationRow()] },
    'proche et sang': { relations: [relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'CLOSE' })] },
    'à sens unique': { relations: [relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'PUBLIC' })] },
    'repli sur la demande acceptée': { friendRequests: [acceptedRequest(HIGH, LOW)] },
    'baisse postérieure à l\'acceptation': {
      relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'FRIEND', transitions: [baisse] })],
      friendRequests: [acceptedRequest(LOW, HIGH)],
    },
    'Connaissance née avant le rattrapage': {
      relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' })],
      friendRequests: [acceptedRequest(LOW, HIGH)],
    },
    'proche baissé à ami après l\'acceptation': {
      relations: [
        relationRow({
          grantedByLow: 'FRIEND',
          grantedByHigh: 'CLOSE',
          transitions: [{ ...baisse, from: 'CLOSE', to: 'FRIEND' }],
        }),
      ],
      friendRequests: [acceptedRequest(LOW, HIGH)],
    },
  } as const;

  it.each(Object.entries(mondes))('rend le niveau de niveauEffectif — %s', async (_nom, monde) => {
    const attendu = await niveauEffectif(relationStore(monde).prisma as never, LOW, HIGH);
    await expect(niveauEffectifUniforme(relationStore(monde).prisma as never, HIGH, LOW)).resolves.toBe(attendu);
    await expect(niveauEffectifUniforme(relationStore(monde).prisma as never, LOW, HIGH)).resolves.toBe(attendu);
  });

  it.each(Object.entries(mondes))('lit la ligne ET la demande acceptée, une fois chacune — %s', async (_nom, monde) => {
    const { prisma } = relationStore(monde);
    const lien = jest.spyOn(prisma.userRelation, 'findUnique');
    const acceptation = jest.spyOn(prisma.friendRequest, 'findFirst');

    await niveauEffectifUniforme(prisma as never, LOW, HIGH);

    expect(lien).toHaveBeenCalledTimes(1);
    expect(acceptation).toHaveBeenCalledTimes(1);
  });

  it('ne lit rien pour deux identifiants identiques ou vides, et rend PUBLIC', async () => {
    const { prisma } = relationStore({ relations: [relationRow()] });
    const lien = jest.spyOn(prisma.userRelation, 'findUnique');

    await expect(niveauEffectifUniforme(prisma as never, LOW, LOW)).resolves.toBe('PUBLIC');
    await expect(niveauEffectifUniforme(prisma as never, '', HIGH)).resolves.toBe('PUBLIC');
    expect(lien).not.toHaveBeenCalled();
  });
});

describe('niveauxParmi', () => {
  const world = () =>
    relationStore({
      relations: [
        relationRow({ grantedByLow: 'CLOSE', grantedByHigh: 'BLOOD' }),
        relationRow({ id: 'rel-2', userLowId: LOW, userHighId: FAR, grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' }),
      ],
      friendRequests: [acceptedRequest(OTHER, LOW)],
    });

  it('rend un niveau par candidat : ligne, repli sur la demande acceptée, PUBLIC sinon — soi écarté', async () => {
    const levels = await niveauxParmi(world().prisma as never, LOW, [HIGH, OTHER, FAR, 'e'.repeat(24), LOW]);
    expect(Object.fromEntries(levels)).toEqual({
      [HIGH]: 'CLOSE',
      [OTHER]: 'FRIEND',
      [FAR]: 'ACQUAINTANCE',
      ['e'.repeat(24)]: 'PUBLIC',
    });
  });

  it('lit la paire du côté high comme du côté low', async () => {
    const levels = await niveauxParmi(world().prisma as never, HIGH, [LOW]);
    expect(levels.get(LOW)).toBe('CLOSE');
  });

  it('ne lit rien pour une liste vide', async () => {
    expect((await niveauxParmi(world().prisma as never, LOW, [])).size).toBe(0);
  });
});

/**
 * Prisma traduit `in` en une disjonction : 500 candidats envoyés coûtent 200 ms, relire tous les
 * liens du sujet 10. Le chemin change au-delà de 50 candidats ; la réponse, jamais.
 */
describe('un éventail large relit les liens du SUJET, et rend la même réponse', () => {
  const SUBJECT = '5'.repeat(24);
  const at = new Date('2026-01-01T00:00:00Z');
  const candidate = (n: number): string => n.toString(16).padStart(24, '0');
  const crowd = (size: number): string[] => Array.from({ length: size }, (_, n) => candidate(n + 1));
  const row = (other: string, mine: string, theirs: string): MongoDocument =>
    other < SUBJECT
      ? { id: `rel-${other}`, userLowId: other, userHighId: SUBJECT, grantedByLow: theirs, grantedByHigh: mine, transitions: [] }
      : { id: `rel-${other}`, userLowId: SUBJECT, userHighId: other, grantedByLow: mine, grantedByHigh: theirs, transitions: [] };
  const accepted = (senderId: string, receiverId: string): MongoDocument =>
    ({ id: `fr-${senderId}-${receiverId}`, senderId, receiverId, status: 'accepted', respondedAt: at, updatedAt: at });

  const OUTSIDER = 'f'.repeat(24);
  const relations = [
    row(candidate(2), 'CLOSE', 'BLOOD'),
    row(candidate(3), 'CLOSE', 'PUBLIC'),
    row(candidate(4), 'ACQUAINTANCE', 'ACQUAINTANCE'),
    row(OUTSIDER, 'BLOOD', 'BLOOD'),
  ];
  const requests = [
    accepted(SUBJECT, candidate(5)),
    accepted(candidate(6), SUBJECT),
    accepted(OUTSIDER, SUBJECT),
    { ...accepted(SUBJECT, candidate(7)), status: 'pending' },
    accepted(candidate(8), candidate(9)),
  ];

  const table = (rows: readonly MongoDocument[]) => jest.fn(async (args: { where: MongoDocument; take?: number }) =>
    rows.filter((r) => matchesMongoWhere(r, args.where)).slice(0, args.take));
  const world = (over: { relations?: readonly MongoDocument[]; requests?: readonly MongoDocument[] } = {}) => {
    const userRelation = { findMany: table(over.relations ?? relations) };
    const friendRequest = { findMany: table(over.requests ?? requests) };
    return { prisma: { userRelation, friendRequest } as never, userRelation, friendRequest };
  };
  type World = ReturnType<typeof world>;
  const clauses = (w: World): string[] =>
    [...w.userRelation.findMany.mock.calls, ...w.friendRequest.findMany.mock.calls].map(([args]) => JSON.stringify(args.where));

  const readers = [
    ['niveauxParmi', niveauxParmi],
    ['accordsDonnesParmi', accordsDonnesParmi],
    ['amisDepuisParmi', amisDepuisParmi],
  ] as const;

  it.each(readers)('%s : 60 candidats, aucune requête ne porte leur liste', async (_name, read) => {
    const w = world();
    await read(w.prisma, SUBJECT, crowd(60));
    expect(clauses(w).length).toBeGreaterThan(0);
    clauses(w).forEach((clause) => expect(clause).not.toContain('"in"'));
  });

  it.each(readers)('%s : 50 candidats, la requête reste précise', async (_name, read) => {
    const w = world();
    await read(w.prisma, SUBJECT, crowd(50));
    clauses(w).forEach((clause) => expect(clause).toContain('"in"'));
  });

  it('niveauxParmi rend les 51 candidats et eux seuls, avec le niveau de la requête précise', async () => {
    const wide = await niveauxParmi(world().prisma, SUBJECT, crowd(51));
    const precise = await niveauxParmi(world().prisma, SUBJECT, crowd(50));
    expect([...wide.keys()].sort()).toEqual(crowd(51).sort());
    expect(Object.fromEntries([...wide].filter(([id]) => precise.has(id)))).toEqual(Object.fromEntries(precise));
    expect([2, 3, 4, 5, 6, 7, 8].map((n) => wide.get(candidate(n)))).toEqual(
      ['CLOSE', 'PUBLIC', 'ACQUAINTANCE', 'FRIEND', 'FRIEND', 'PUBLIC', 'PUBLIC']);
  });

  it('accordsDonnesParmi garde le sens du lecteur', async () => {
    const wide = await accordsDonnesParmi(world().prisma, SUBJECT, crowd(51));
    expect([2, 3, 4, 5].map((n) => wide.get(candidate(n)))).toEqual(['CLOSE', 'CLOSE', 'ACQUAINTANCE', 'FRIEND']);
    expect(wide.has(OUTSIDER)).toBe(false);
  });

  it('amisDepuisParmi ne rend jamais un ami hors de la liste', async () => {
    const wide = await amisDepuisParmi(world().prisma, SUBJECT, crowd(51));
    expect([...wide.keys()].sort()).toEqual([candidate(5), candidate(6)]);
  });

  it('un compte qui a trop de liens pour la liste revient à la requête précise, sans en perdre un', async () => {
    const many = Array.from({ length: 510 }, (_, n) => row(candidate(5000 + n), 'FRIEND', 'FRIEND'));
    const w = world({ relations: [...many, ...relations] });
    const levels = await niveauxParmi(w.prisma, SUBJECT, crowd(51));
    expect(levels.get(candidate(2))).toBe('CLOSE');
    expect(w.userRelation.findMany).toHaveBeenCalledTimes(2);
  });

  it('les demandes se lisent dans l’ordre de leur index : sans lui, le plafond ne borne rien (20 000 lues pour 510)', async () => {
    const w = world();
    await amisDepuisParmi(w.prisma, SUBJECT, crowd(51));
    expect(w.friendRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 510, orderBy: { createdAt: 'desc' } }));
  });

  it('une lecture en panne lève : elle ne se lit pas « aucun lien »', async () => {
    const w = world();
    w.userRelation.findMany.mockRejectedValue(new Error('mongo down') as never);
    await expect(niveauxParmi(w.prisma, SUBJECT, crowd(51))).rejects.toThrow('mongo down');
  });
});

describe('amitieAcceptee / amisAcceptesParmi — des PROJECTIONS du niveau (niveau >= FRIEND)', () => {
  const world = () =>
    relationStore({
      relations: [
        relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' }),
        relationRow({ id: 'rel-2', userLowId: LOW, userHighId: FAR, grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' }),
      ],
    });

  it('un lien Sang est une amitié, un lien Connaissance n\'en est pas une', async () => {
    const { prisma } = world();
    await expect(amitieAcceptee(prisma as never, LOW, HIGH)).resolves.toBe(true);
    await expect(amitieAcceptee(prisma as never, LOW, FAR)).resolves.toBe(false);
  });

  it('l\'éventail ne garde que les liens >= Ami', async () => {
    const { prisma } = world();
    expect([...(await amisAcceptesParmi(prisma as never, LOW, [HIGH, FAR, OTHER]))]).toEqual([HIGH]);
  });
});

describe('le niveau lu AVANT le rattrapage est celui qu\'il laissera (aucun ami perdu ni gagné, spec § 2)', () => {
  const drop = (at: string) => [{ actorId: LOW, from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date(at) }];
  const scenarios = [
    { name: 'aucune ligne', relations: [] },
    { name: 'ligne Connaissance sans baisse', relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' })] },
    { name: 'ligne à sens unique', relations: [relationRow({ grantedByLow: 'CLOSE', grantedByHigh: 'PUBLIC' })] },
    {
      name: 'baisse après l\'acceptation',
      relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', transitions: drop('2026-09-20T00:00:00.000Z') })],
    },
    {
      name: 'baisse avant l\'acceptation',
      relations: [relationRow({ grantedByLow: 'ACQUAINTANCE', transitions: drop('2026-08-20T00:00:00.000Z') })],
    },
    { name: 'ligne Sang', relations: [relationRow({ grantedByLow: 'BLOOD', grantedByHigh: 'BLOOD' })] },
  ];

  it.each(scenarios)('$name : niveauEffectif, niveauxParmi et amisAcceptes ne bougent pas quand le rattrapage passe', async ({ relations }) => {
    const store = relationStore({ relations, friendRequests: [acceptedRequest(LOW, HIGH)] });
    const read = async () => ({
      pair: await niveauEffectif(store.prisma as never, LOW, HIGH),
      among: (await niveauxParmi(store.prisma as never, LOW, [HIGH])).get(HIGH),
      friends: await amisAcceptes(store.prisma as never, LOW),
    });

    const before = await read();
    await backfillFriendship(store.prisma as never, {
      userA: LOW,
      userB: HIGH,
      acceptedAt: new Date('2026-09-01T00:00:00.000Z'),
      now: new Date('2026-10-31T00:00:00.000Z'),
    });
    const after = await read();

    expect(before).toEqual(after);
    expect(before.among).toBe(before.pair);
    expect(before.friends.includes(HIGH)).toBe(['FRIEND', 'CLOSE', 'BLOOD'].includes(before.pair));
  });
});

describe('amisPresentsOuPasses — à qui une présence a pu être montrée', () => {
  const SUBJECT = '5'.repeat(24);
  const at = new Date('2026-01-01T00:00:00Z');
  const link = (other: string, over: MongoDocument): MongoDocument => ({
    id: `rel-${other}`, userLowId: SUBJECT, userHighId: other, grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', transitions: [], ...over,
  });
  const drop = { actorId: SUBJECT, from: 'FRIEND', to: 'PUBLIC', at };
  const store = relationStore({
    relations: [
      link('a'.repeat(24), { grantedByLow: 'FRIEND', grantedByHigh: 'CLOSE' }),
      link('b'.repeat(24), { transitions: [drop] }),
      link('c'.repeat(24), { grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' }),
      link('d'.repeat(24), { grantedByHigh: 'FRIEND' }),
      { ...link(SUBJECT, { grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' }), userLowId: '1'.repeat(24) },
      link('e'.repeat(24), { userLowId: 'c'.repeat(24), grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND' }),
    ],
    friendRequests: [
      { id: 'fr-1', senderId: SUBJECT, receiverId: '2'.repeat(24), status: 'accepted', respondedAt: at, updatedAt: at },
      { id: 'fr-2', senderId: '3'.repeat(24), receiverId: SUBJECT, status: 'accepted', respondedAt: at, updatedAt: at },
      { id: 'fr-3', senderId: '4'.repeat(24), receiverId: SUBJECT, status: 'pending', respondedAt: null, updatedAt: at },
    ],
  });

  it('rend les amis, avec ou sans ligne, et les amitiés défaites — ni les connaissances, ni les tiers', async () => {
    const ids = await amisPresentsOuPasses(store.prisma as never, SUBJECT);
    expect([...ids].sort()).toEqual(['1', '2', '3', 'a', 'b', 'd'].map((digit) => digit.repeat(24)));
  });

  it('un sujet vide ne lit rien', async () => {
    await expect(amisPresentsOuPasses(store.prisma as never, '')).resolves.toEqual([]);
  });
});

describe('amisAcceptes', () => {
  it('rend les liens >= Ami (lignes ET repli sur les demandes acceptées, sauf baisse postérieure), sans doublon, les plus récents d\'abord', async () => {
    const { prisma } = relationStore({
      relations: [
        relationRow({ updatedAt: new Date('2026-10-05T00:00:00.000Z') }),
        relationRow({
          id: 'rel-2',
          userLowId: LOW,
          userHighId: FAR,
          grantedByLow: 'ACQUAINTANCE',
          grantedByHigh: 'FRIEND',
          transitions: [{ actorId: LOW, from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date('2026-09-20T00:00:00.000Z') }],
        }),
      ],
      friendRequests: [
        acceptedRequest(LOW, HIGH),
        acceptedRequest(OTHER, LOW, { updatedAt: new Date('2026-10-09T00:00:00.000Z') }),
        acceptedRequest(LOW, FAR),
      ],
    });
    await expect(amisAcceptes(prisma as never, LOW)).resolves.toEqual([OTHER, HIGH]);
  });

  it('borne le nombre de liens rendus aux plus récents', async () => {
    const { prisma } = relationStore({
      friendRequests: [
        acceptedRequest(LOW, HIGH, { updatedAt: new Date('2026-10-01T00:00:00.000Z') }),
        acceptedRequest(LOW, OTHER, { updatedAt: new Date('2026-10-03T00:00:00.000Z') }),
        acceptedRequest(LOW, FAR, { updatedAt: new Date('2026-10-02T00:00:00.000Z') }),
      ],
    });
    await expect(amisAcceptes(prisma as never, LOW, { limit: 2 })).resolves.toEqual([OTHER, FAR]);
  });

  it('ne rend rien pour un sujet vide', async () => {
    const { prisma } = relationStore();
    await expect(amisAcceptes(prisma as never, '')).resolves.toEqual([]);
  });
});
