/**
 * LE PÉRIMÈTRE DU LECTEUR A CHANGÉ DE FORME, PAS DE RÉPONSE.
 *
 * La liste et la recherche nommaient leurs conversations par des filtres de
 * RELATION, que MongoDB évalue pour chaque conversation de la plateforme. Elles
 * les nomment désormais par les participations du lecteur, lues d'abord.
 *
 * L'ancienne forme est écrite ici, et elle fait référence : les deux jugent le
 * MÊME monde, toutes les combinaisons de type, de silence, de créateur, de
 * participation du lecteur et de celle de l'autre. Un document où un champ est
 * ABSENT n'y répond pas comme un champ nul (`helpers/mongo-where.ts`).
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { findManyIn, matchesMongoWhere, type MongoDocument } from '../../../helpers/mongo-where';
import { PARTICIPATION_VIVANTE } from '../../../../routes/conversations/utils/access-control';
import { emptyDirectVisibility, resolveListScope, resolveSearchParts } from '../../../../routes/conversations/utils/list-viewer-scope';
import { viewerRequestClause, type MessageRequestListMode } from '../../../../services/messaging/messageRequests';

const VIEWER = 'viewer';
const PAIR = 'pair';
const STRANGER = 'stranger';
const WHEN = new Date('2026-11-01T00:00:00Z');

type Seat = Readonly<Record<string, unknown>> | null;

const VIEWER_SEATS: Readonly<Record<string, Seat>> = {
  'pas membre': null,
  membre: { isActive: true, bannedAt: null, deletedForMe: null, messageRequestAt: null, messageRequestRisk: null },
  'ligne héritée, champs absents': { isActive: true },
  parti: { isActive: false },
  banni: { isActive: true, bannedAt: WHEN },
  'supprimée pour moi': { isActive: true, deletedForMe: WHEN },
  'demande en attente': { isActive: true, messageRequestAt: WHEN },
};
const PAIR_SEATS: Readonly<Record<string, Seat>> = { absent: null, présent: { isActive: true, bannedAt: WHEN }, parti: { isActive: false } };
const SILENCES: Readonly<Record<string, MongoDocument>> = { hérité: {}, silencieux: { firstMessageSentAt: null }, démarré: { firstMessageSentAt: WHEN } };
const CREATORS = ['aucun', VIEWER, STRANGER];
const TYPES = ['direct', 'group', 'public', 'external'];

type World = { readonly conversations: MongoDocument[]; readonly participants: MongoDocument[] };

const combinations = Object.keys(VIEWER_SEATS).flatMap((mine) => Object.keys(PAIR_SEATS).flatMap((other) =>
  Object.keys(SILENCES).flatMap((silence) => CREATORS.flatMap((creator) => TYPES.flatMap((type) =>
    [true, false].map((isActive) => ({ mine, other, silence, creator, type, isActive })))))));

const world: World = combinations.reduce<World>((built, { mine, other, silence, creator, type, isActive }) => {
  const id = [mine, other, silence, creator, type, isActive ? 'ouverte' : 'archivée'].join(' | ');
  // Une conversation sur trois porte le titre cherché, sans rapport avec ses autres traits.
  const title = built.conversations.length % 3 === 0 ? 'pair' : 'x';
  const conversation = { id, type, isActive, title, ...SILENCES[silence] };
  const seat = (userId: string, held: Seat): MongoDocument[] =>
    held === null ? [] : [{ ...held, id: `${id}#${userId}`, conversationId: id, conversation, userId, role: creator === userId ? 'creator' : 'member' }];
  const seats = [
    ...seat(VIEWER, VIEWER_SEATS[mine]),
    ...seat(PAIR, PAIR_SEATS[other]),
    ...(creator === STRANGER ? seat(STRANGER, { isActive: false }) : []),
  ];
  return { conversations: [...built.conversations, { ...conversation, participants: seats }], participants: [...built.participants, ...seats] };
}, { conversations: [], participants: [] });

const OWN_CLOCKS = [combinations.findIndex((c) => c.mine === 'membre' && c.silence === 'silencieux' && c.creator === STRANGER && c.type === 'direct' && c.isActive)]
  .map((index) => String(world.conversations[index].id));

const prisma = {
  conversation: findManyIn(world.conversations),
  participant: findManyIn(world.participants),
} as unknown as Parameters<typeof resolveListScope>[0];

const admitted = (where: object): string[] =>
  world.conversations.filter((row) => matchesMongoWhere(row, where as MongoDocument)).map((row) => String(row.id));

/** Ce qu'admettent des parts, dont chaque conversation admise ne l'est que par une seule. */
const admittedByOne = (parts: readonly object[]): string[] => {
  const byPart = parts.map(admitted);
  expect(new Set(byPart.flat()).size).toBe(byPart.flat().length);
  return admitted({ OR: parts });
};

/** L'ancienne clause de `GET /conversations`, ses filtres de relation compris. */
const formerListWhere = ({ withUserId, requests }: { withUserId?: string; requests?: MessageRequestListMode }) => ({
  isActive: true,
  ...(withUserId ? {} : { participants: { some: { userId: VIEWER, AND: [PARTICIPATION_VIVANTE], OR: [{ deletedForMe: null }, { deletedForMe: { isSet: false } }] } } }),
  AND: [
    ...(withUserId ? [{ participants: { some: { userId: VIEWER, isActive: true } } }, { participants: { some: { userId: withUserId, isActive: true } } }] : []),
    ...(requests ? [{ participants: { some: { userId: VIEWER, isActive: true, ...viewerRequestClause(requests) } } }] : []),
  ],
  OR: emptyDirectVisibility(VIEWER, OWN_CLOCKS),
});

/** L'ancienne clause de `GET /conversations/search`. */
const formerSearchWhere = (matchingUserIds: readonly string[], title = 'introuvable') => ({
  isActive: true,
  AND: [
    { OR: [{ title }, ...(matchingUserIds.length > 0 ? [{ participants: { some: { userId: { in: [...matchingUserIds] }, isActive: true } } }] : [])] },
    { OR: [{ type: 'public' }, { type: 'global' }, { participants: { some: { userId: VIEWER, ...PARTICIPATION_VIVANTE } } }] },
    { OR: emptyDirectVisibility(VIEWER, OWN_CLOCKS) },
  ],
});

describe('le périmètre du lecteur, lu par ses participations', () => {
  // `filtered` compare un NOMBRE, que ce double n'ordonne pas : il ne prouverait rien ici.
  const requests: readonly (MessageRequestListMode | undefined)[] = [undefined, 'exclude', 'only'];
  const listCases = [undefined, PAIR, VIEWER, 'personne'].flatMap((withUserId) => requests.map((mode) => ({ withUserId, requests: mode })));

  it.each(listCases)('la liste rend les mêmes conversations (withUserId $withUserId, requests $requests)', async (viewer) => {
    const scope = await resolveListScope(prisma, { userId: VIEWER, ...viewer, ownIds: OWN_CLOCKS });
    expect(admittedByOne(scope.parts)).toEqual(admitted(formerListWhere(viewer)));
  });

  const searchCases = [[], [PAIR], [VIEWER, PAIR]].flatMap((matchingUserIds) => ['introuvable', 'pair'].map((title) => ({ matchingUserIds, title })));

  it.each(searchCases)('la recherche rend les mêmes conversations (personnes trouvées $matchingUserIds, titre « $title »)', async ({ matchingUserIds, title }) => {
    const parts = await resolveSearchParts(prisma, { userId: VIEWER, text: { title }, matchingUserIds, ownIds: OWN_CLOCKS });
    expect(admitted({ isActive: true, OR: parts })).toEqual(admitted(formerSearchWhere(matchingUserIds, title)));
  });

  it('le monde contient de quoi se tromper : chaque question admet des conversations et en refuse', () => {
    const verdicts = [...listCases.filter((viewer) => viewer.withUserId !== 'personne').map(formerListWhere), formerSearchWhere([PAIR])].map((where) => admitted(where).length);
    expect(verdicts.every((count) => count > 0 && count < world.conversations.length)).toBe(true);
    expect(admitted(formerListWhere({}))).toEqual(expect.arrayContaining(OWN_CLOCKS));
  });

  it('rend le rang du lecteur dans chaque conversation de sa liste', async () => {
    const { parts, roleIn } = await resolveListScope(prisma, { userId: VIEWER, ownIds: [] });
    const served = admittedByOne(parts);
    expect(served.map((id) => roleIn.get(id))).toEqual(served.map((id) => (id.includes(`| ${VIEWER} |`) ? 'creator' : 'member')));
  });
});
