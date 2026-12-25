/**
 * LES CONVERSATIONS QUE DEUX PERSONNES PARTAGENT (#26456) — nommées depuis leurs
 * participations, puis jugées par la MÊME condition qu'avant. Le témoin confronte
 * chaque réponse à celle du filtre de relation seul, sur les mêmes documents.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  directConversationIdsOf,
  directLookupWheres,
  firstFound,
  firstSharedFound,
  otherEndToEndDirectOf,
  otherReadableDirectOf,
} from '../../../../services/conversations/directPair';
import { findConversationsIn, participationsOf, type DirectDoc } from '../../../helpers/direct-pair-world';

const ME = 'moi';
const PEER = 'autre';
const THIRD = 'tiers';
const PAIR = { userId: ME, peerId: PEER };

const seat = (userId: string, isActive = true) => ({ userId, isActive });
const day = (n: number): Date => new Date(Date.UTC(2026, 10, n));

const DOCS: readonly DirectDoc[] = [
  { id: 'chiffré', type: 'direct', encryptionMode: 'e2ee', lastMessageAt: day(1), participants: [seat(ME), seat(PEER)] },
  { id: 'lisible', type: 'direct', lastMessageAt: day(9), participants: [seat(PEER), seat(ME)] },
  { id: 'lisible ancien', type: 'direct', encryptionMode: 'server', deletedAt: null, lastMessageAt: day(3), participants: [seat(ME), seat(PEER)] },
  { id: 'mode inconnu', type: 'direct', encryptionMode: 'quantum', lastMessageAt: day(2), participants: [seat(ME), seat(PEER)] },
  { id: 'obsolète', type: 'direct', encryptionMode: 'e2ee', deletedAt: day(8), lastMessageAt: day(8), participants: [seat(ME), seat(PEER)] },
  { id: 'quitté par moi', type: 'direct', lastMessageAt: day(10), participants: [seat(ME, false), seat(PEER)] },
  { id: 'quitté par l’autre', type: 'direct', encryptionMode: 'e2ee', lastMessageAt: day(10), participants: [seat(ME), seat(PEER, false)] },
  { id: 'avec un tiers', type: 'direct', lastMessageAt: day(11), participants: [seat(ME), seat(THIRD)] },
  { id: 'entre les autres', type: 'direct', lastMessageAt: day(11), participants: [seat(PEER), seat(THIRD)] },
  { id: 'groupe commun', type: 'group', lastMessageAt: day(12), participants: [seat(ME), seat(PEER), seat(THIRD)] },
];

const storeOf = (docs: readonly DirectDoc[]) => ({
  conversation: findConversationsIn(docs),
  participant: { findMany: participationsOf(docs) },
});

/** Chaque sous-ensemble utile du monde : tout, tout sauf un document, un document seul. */
const WORLDS: ReadonlyArray<readonly [string, readonly DirectDoc[]]> = [
  ['tout', DOCS],
  ['rien', []],
  ...DOCS.map((doc) => [`tout sauf « ${doc.id} »`, DOCS.filter((other) => other !== doc)] as const),
  ...DOCS.map((doc) => [`« ${doc.id} » seul`, [doc]] as const),
];

const REQUESTS = [{ plaintext: false }, { plaintext: true }, { plaintext: false, endToEnd: true }] as const;

describe('le tête-à-tête d’une paire se retrouve par ses participations', () => {
  it.each(WORLDS)('la conversation rouverte est celle du filtre de relation — %s', async (_label, docs) => {
    const store = storeOf(docs);
    const latest = (where: Record<string, unknown>) => store.conversation.findFirst({ where, orderBy: { lastMessageAt: 'desc' } });
    for (const request of REQUESTS) {
      const wheres = directLookupWheres(PAIR, request);
      const shared = await firstSharedFound(store as never, PAIR, wheres, latest);
      expect(shared?.id).toBe((await firstFound(wheres, latest))?.id);
    }
  });

  it('chaque régime choisit la sienne', async () => {
    const store = storeOf(DOCS);
    const chosen = await Promise.all(REQUESTS.map((request) => firstSharedFound(store as never, PAIR, directLookupWheres(PAIR, request), (where) =>
      store.conversation.findFirst({ where, orderBy: { lastMessageAt: 'desc' } }))));
    expect(chosen.map((row) => row?.id)).toEqual(['mode inconnu', 'lisible', 'mode inconnu']);
  });

  it('les conversations de la paire, et l’AUTRE de chaque régime', async () => {
    const store = storeOf(DOCS) as never;
    expect(await directConversationIdsOf(store, PAIR)).toEqual(['chiffré', 'lisible', 'lisible ancien', 'mode inconnu']);
    expect(await otherEndToEndDirectOf(store, { conversationId: 'mode inconnu', pair: PAIR })).toBe('chiffré');
    expect(await otherEndToEndDirectOf(store, { conversationId: 'nouvelle', pair: PAIR })).toBe('mode inconnu');
    expect(await otherReadableDirectOf(store, { conversationId: 'lisible', pair: PAIR })).toBe('lisible ancien');
  });

  it('sans conversation partagée, aucune conversation n’est lue', async () => {
    const store = storeOf([DOCS[7]!, DOCS[8]!]);
    const untouched = { ...store, conversation: { findMany: () => Promise.reject(new Error('lecture inutile')) } } as never;
    expect(await directConversationIdsOf(untouched, PAIR)).toEqual([]);
    expect(await otherEndToEndDirectOf(untouched, { conversationId: 'nouvelle', pair: PAIR })).toBeNull();
  });

  // #12966 — « jamais une bascule silencieuse vers le clair » : le chiffré qui s'ouvre
  // après la recherche du premier régime doit encore pouvoir se trouver au second.
  it('les participations se relisent à CHAQUE régime', async () => {
    const [sealed, readable] = DOCS;
    const world: DirectDoc[] = [readable!];
    const store = storeOf(world);
    const seen: string[][] = [];
    await firstSharedFound(store as never, PAIR, directLookupWheres(PAIR, { plaintext: false }), async (where) => {
      seen.push((await store.conversation.findMany({ where })).map(({ id }) => id));
      world.push(sealed!);
      return null;
    });
    expect(seen).toEqual([[], ['lisible', 'chiffré']]);
  });
});
