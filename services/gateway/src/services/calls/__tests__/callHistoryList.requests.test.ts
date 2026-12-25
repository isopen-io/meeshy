/**
 * AUCUNE REQUÊTE DU JOURNAL NE FILTRE À TRAVERS UNE RELATION (#26465).
 *
 * Prisma traduit chaque filtre de relation par un `$lookup` sur toute la
 * collection : ouvrir le journal lisait tous les appels de la plate-forme. Et
 * deux filtres sur la MÊME relation partagent un alias, le second écrase le
 * premier : l'onglet « Manqués » répondait en erreur (P2010).
 *
 * Aucun double ne reproduit cette traduction. Ce qui se témoigne ici est la
 * forme des requêtes ; l'effet se lit sur un MongoDB réel dans
 * `callHistoryList.mongo.test.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import path from 'node:path';
import type { MongoDocument } from '../../../__tests__/helpers/mongo-where';

jest.mock('../../PresenceVisibilityService', () => ({
  ...(jest.requireActual('../../PresenceVisibilityService') as object),
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

import { callJournalWorld, type CallJournalWorld, type JournalQuery } from '../../../__tests__/helpers/call-journal-world';
import { CALL_HISTORY_WINDOW_MS, clearCallHistory, hideCallFromHistory, listCallHistory } from '../callHistoryList';

const { Prisma } = require(path.resolve(__dirname, '../../../../../../packages/shared/prisma/client/index.js')) as typeof import('@meeshy/shared/prisma/client');

const HOST = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const GUEST = '507f1f77bcf86cd799439013';
const STRANGER = '507f1f77bcf86cd799439014';

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms);

const call = (id: string, startedAt: Date, extra: MongoDocument = {}): MongoDocument => ({
  id,
  conversationId: 'c-group',
  mode: 'sfu',
  status: 'ended',
  initiatorId: HOST,
  startedAt,
  answeredAt: startedAt,
  metadata: { type: 'audio' },
  invitedUserIds: [],
  hiddenForUserIds: [],
  conversation: { type: 'group', title: 'Équipe', avatar: null, participants: [{ userId: HOST }, { userId: READER }] },
  participants: [
    { role: 'initiator', answeredAt: startedAt, participant: { userId: HOST } },
    { role: 'participant', answeredAt: null, participant: { userId: READER } },
    { role: 'participant', answeredAt: startedAt, participant: { userId: GUEST } },
  ],
  ...extra,
});

/** Les champs de RELATION du modèle, tels que le client généré les déclare. */
const relationsOf = (model: string): readonly string[] =>
  (Prisma.dmmf.datamodel.models.find((candidate) => candidate.name === model)?.fields ?? [])
    .filter((field) => field.kind === 'object')
    .map((field) => field.name);

const RELATIONS = {
  callSession: relationsOf('CallSession'),
  participant: relationsOf('Participant'),
  callParticipant: relationsOf('CallParticipant'),
} as const;

const keysOf = (clause: unknown): readonly string[] => {
  if (Array.isArray(clause)) return clause.flatMap(keysOf);
  if (typeof clause !== 'object' || clause === null || clause instanceof Date) return [];
  return Object.entries(clause).flatMap(([key, value]) => [key, ...keysOf(value)]);
};

const relationsAsked = (queries: readonly JournalQuery[]) =>
  queries.flatMap((query) =>
    keysOf(query.args.where)
      .filter((key) => RELATIONS[query.table].includes(key))
      .map((key) => `${query.table}.${query.method} : ${key}`)
  );

const list = (world: CallJournalWorld, userId: string, filter: 'all' | 'missed') =>
  listCallHistory(world.prisma, userId, { limit: 30, filter, q: undefined, viewer: { userId, role: 'USER' } });

describe('les requêtes du journal des appels', () => {
  it('le schéma déclare bien les relations que ce témoin refuse', () => {
    expect(RELATIONS.callSession).toEqual(expect.arrayContaining(['conversation', 'participants', 'initiator']));
    expect(RELATIONS.callParticipant).toEqual(expect.arrayContaining(['participant', 'callSession']));
    expect(RELATIONS.participant).toEqual(expect.arrayContaining(['conversation', 'user']));
  });

  it.each(['all', 'missed'] as const)('ouvrir « %s » ne filtre à travers aucune relation', async (filter) => {
    const world = callJournalWorld([call('rang', ago(HOUR)), call('missed', ago(2 * HOUR), { status: 'missed', answeredAt: null })]);
    expect((await list(world, READER, filter)).items.map((item) => item.callId)).toEqual(['rang', 'missed']);
    expect(world.asked('callSession')).not.toHaveLength(0);
    expect(relationsAsked(world.queries)).toEqual([]);
  });

  it('« tout effacer » ne filtre à travers aucune relation', async () => {
    const world = callJournalWorld([call('rang', ago(HOUR))]);
    expect(await clearCallHistory(world.prisma, READER)).toBe(1);
    expect(world.asked('callSession').map((query) => query.method)).toContain('updateMany');
    expect(relationsAsked(world.queries)).toEqual([]);
  });

  it.each([
    ['un membre', READER, 'hidden'],
    ['une personne qui a rejoint l’appel sans être membre', GUEST, 'hidden'],
    ['une personne étrangère', STRANGER, 'not-found'],
  ] as const)('effacer un appel ne filtre à travers aucune relation : %s', async (_who, userId, outcome) => {
    const world = callJournalWorld([call('rang', ago(HOUR))]);
    expect(await hideCallFromHistory(world.prisma, userId, 'rang')).toBe(outcome);
    expect(relationsAsked(world.queries)).toEqual([]);
  });
});

/** Une personne très active a des milliers de lignes d'appel : seules celles de la fenêtre servent. */
describe('les lignes d’appel du lecteur sont bornées à la fenêtre du journal', () => {
  const idsAsked = (world: CallJournalWorld) => JSON.stringify(world.asked('callSession').map((query) => query.args.where));

  it.each(['all', 'missed'] as const)('« %s » ne transporte pas l’identifiant d’un appel plus vieux que la fenêtre', async (filter) => {
    const world = callJournalWorld([call('recent', ago(HOUR)), call('ancien', ago(CALL_HISTORY_WINDOW_MS + 30 * 24 * HOUR))]);
    await list(world, GUEST, filter);
    expect(idsAsked(world)).toContain('recent');
    expect(idsAsked(world)).not.toContain('ancien');
  });

  it('garde l’appel du bord de la fenêtre, même si l’horloge de la ligne retarde sur celle de l’appel', async () => {
    const edge = ago(CALL_HISTORY_WINDOW_MS - 60_000);
    const world = callJournalWorld([
      call('bord', edge, {
        participants: [{ role: 'participant', answeredAt: edge, joinedAt: new Date(edge.getTime() - HOUR), participant: { userId: GUEST } }],
      }),
    ]);
    const { items } = await list(world, GUEST, 'all');
    expect(items.map((item) => [item.callId, item.direction])).toEqual([['bord', 'incoming']]);
  });
});
