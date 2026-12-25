/**
 * #23563 — la garde de RETOUR dans un tête-à-tête (« restaurer pour moi », levée
 * d'un bannissement) garde les DEUX règles de la paire (#12966) :
 * - au plus UN tête-à-tête chiffré actif (#23439, déjà gardé) ;
 * - au plus UN tête-à-tête LISIBLE actif : supprimer pour soi C1 lisible, ouvrir
 *   C2 lisible, restaurer C1 rendait deux fils lisibles à la paire ;
 * et un fil OBSOLÈTE (`deletedAt`) ne compte plus pour la paire : il n'est pas
 * refusé « remplacé ».
 */
import { describe, it, expect } from '@jest/globals';
import { DIRECT_PAIR_ERROR_CODES, E2EE_ERROR_CODES } from '@meeshy/shared/types/e2ee-directory';
import { returningMemberRefusalFor, type ReturningConversationRow } from '../newMemberAdmission';
import { SERVER_BLIND_REGIME_FILTER, SERVER_READABLE_REGIME_FILTER } from '../encryptionRegime';
import { participationsOf, type DirectDoc } from '../../../__tests__/helpers/direct-pair-world';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';

const A = '64b000000000000000000a01';
const B = '64b000000000000000000b02';
const C1 = '64c000000000000000000c01';
const C2 = '64c000000000000000000c02';
const ENABLED = new Date('2026-12-01T00:00:00Z');
const AFTER = new Date('2026-12-02T00:00:00Z');

type Where = Record<string, unknown>;

const contains = (where: Where, fragment: Readonly<Record<string, unknown>>): boolean =>
  JSON.stringify(where).includes(JSON.stringify(fragment));

function world(params: {
  readonly activeMembers: readonly string[];
  readonly blindOthers?: readonly string[];
  readonly readableOthers?: readonly string[];
}) {
  const conversationWheres: Where[] = [];
  const prisma = {
    participant: {
      findMany: async ({ where }: { where: Where }) =>
        where.conversationId === C1
          ? params.activeMembers.map((userId) => ({ userId, conversationId: C1 }))
          : [C1, ...(params.blindOthers ?? []), ...(params.readableOthers ?? [])].map((conversationId) => ({ userId: where.userId, conversationId })),
    },
    conversation: {
      findMany: async ({ where }: { where: Where }) => {
        conversationWheres.push(where);
        if (contains(where, SERVER_BLIND_REGIME_FILTER)) return (params.blindOthers ?? []).map((id) => ({ id }));
        if (contains(where, SERVER_READABLE_REGIME_FILTER)) return (params.readableOthers ?? []).map((id) => ({ id }));
        return (where.id as { readonly in: readonly string[] }).in.map((id) => ({ id }));
      },
    },
  };
  return { prisma: prisma as never, conversationWheres };
}

const readable = (overrides: Partial<ReturningConversationRow> = {}): ReturningConversationRow => ({
  type: 'direct', encryptionMode: null, encryptionEnabledAt: null, deletedAt: null, ...overrides,
});
const blind = (overrides: Partial<ReturningConversationRow> = {}): ReturningConversationRow => ({
  type: 'direct', encryptionMode: 'e2ee', encryptionEnabledAt: ENABLED, deletedAt: null, ...overrides,
});

const returnOfB = (conversation: ReturningConversationRow) => ({ conversationId: C1, conversation, returningUserId: B, leftAt: AFTER });

describe('#23563 — revenir dans un tête-à-tête LISIBLE garde la règle « une paire, un fil lisible »', () => {
  it.each([[null], ['server'], ['hybrid']])(
    'mode %s : la paire a ouvert un autre fil lisible depuis ⇒ 409 qui le nomme',
    async (encryptionMode) => {
      const { prisma } = world({ activeMembers: [A], readableOthers: [C2] });
      const refusal = await returningMemberRefusalFor(prisma, returnOfB(readable({ encryptionMode })));
      expect(refusal).toEqual(expect.objectContaining({
        code: DIRECT_PAIR_ERROR_CODES.READABLE_RETURN_SUPERSEDED,
        existingConversationId: C2,
      }));
      expect(refusal?.message).toMatch(/readable/i);
    },
  );

  it('la recherche exclut le fil lui-même et les fils obsolètes, et cherche les deux personnes de la paire', async () => {
    const { prisma, conversationWheres } = world({ activeMembers: [A], readableOthers: [C2] });
    await returningMemberRefusalFor(prisma, returnOfB(readable()));
    const where = conversationWheres.find((w) => contains(w, SERVER_READABLE_REGIME_FILTER));
    expect(where).toBeDefined();
    const text = JSON.stringify(where);
    expect(where?.id).toEqual({ in: [C2] });
    expect(text).toContain(A);
    expect(text).toContain(B);
    expect(text).toContain('deletedAt');
  });

  it('un autre fil CHIFFRÉ ne remplace pas un fil lisible : la paire a droit aux deux (contrôle)', async () => {
    const { prisma } = world({ activeMembers: [A], blindOthers: [C2] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(readable()))).toBeNull();
  });

  it('sans autre fil lisible, le retour passe (contrôle)', async () => {
    const { prisma } = world({ activeMembers: [A] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(readable()))).toBeNull();
  });

  it('un tête-à-tête lisible qui ne reforme pas une paire (trois membres) ne cherche rien', async () => {
    const { prisma, conversationWheres } = world({ activeMembers: [A, '64b000000000000000000c03'], readableOthers: [C2] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(readable()))).toBeNull();
    expect(conversationWheres).toHaveLength(0);
  });

  it('un groupe n’est pas un tête-à-tête : rien n’est lu', async () => {
    const { prisma, conversationWheres } = world({ activeMembers: [A], readableOthers: [C2] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(readable({ type: 'group' })))).toBeNull();
    expect(conversationWheres).toHaveLength(0);
  });
});

describe('#23563 — un fil OBSOLÈTE ne compte plus pour la paire : il n’est pas refusé « remplacé »', () => {
  it('chiffré obsolète, la paire a un autre chiffré : le retour n’est pas refusé « remplacé »', async () => {
    const { prisma } = world({ activeMembers: [A], blindOthers: [C2] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(blind({ deletedAt: AFTER })))).toBeNull();
  });

  it('lisible obsolète, la paire a un autre lisible : idem', async () => {
    const { prisma } = world({ activeMembers: [A], readableOthers: [C2] });
    expect(await returningMemberRefusalFor(prisma, returnOfB(readable({ deletedAt: AFTER })))).toBeNull();
  });

  it('un chiffré obsolète garde sa paire : un ancien tiers n’y revient toujours pas', async () => {
    const { prisma } = world({ activeMembers: [A, B] });
    const refusal = await returningMemberRefusalFor(prisma, {
      conversationId: C1, conversation: blind({ deletedAt: AFTER }), returningUserId: '64b000000000000000000c03', leftAt: AFTER,
    });
    expect(refusal?.code).toBe(E2EE_ERROR_CODES.DIRECT_STAYS_A_PAIR);
  });

  it('chiffré NON obsolète, la paire a un autre chiffré : toujours refusé « remplacé » (contrôle #23439)', async () => {
    const { prisma } = world({ activeMembers: [A], blindOthers: [C2] });
    const refusal = await returningMemberRefusalFor(prisma, returnOfB(blind()));
    expect(refusal).toEqual(expect.objectContaining({ code: E2EE_ERROR_CODES.DIRECT_ALREADY_END_TO_END, existingConversationId: C2 }));
  });
});

/**
 * Audit M1 — le même jugement devant un monde qui ÉVALUE le `where`
 * (`matchesMongoWhere` : un champ absent n'est pas un champ à `null`) : seule la
 * LECTURE décide quels autres fils comptent pour la paire.
 */
describe('#23563 — l’autre fil lisible se juge sur les documents, pas sur le texte du where', () => {
  const participants = (...rows: ReadonlyArray<readonly [string, boolean]>) =>
    rows.map(([userId, isActive]) => ({ userId, isActive }));

  function evaluatedWorld(conversations: readonly MongoDocument[]) {
    const prisma = {
      participant: {
        findMany: async (args: { where: MongoDocument }) =>
          args.where.conversationId === C1 ? [{ userId: A }] : participationsOf(conversations as readonly DirectDoc[])(args),
      },
      conversation: {
        findMany: async ({ where, take }: { where: MongoDocument; take?: number }) =>
          conversations.filter((row) => matchesMongoWhere(row, where)).slice(0, take ?? Infinity).map((row) => ({ id: row.id })),
      },
    };
    return prisma as never;
  }

  const c1 = { id: C1, type: 'direct', participants: participants([A, true], [B, false]) };
  const c2 = (overrides: MongoDocument = {}): MongoDocument => ({
    id: C2, type: 'direct', participants: participants([A, true], [B, true]), ...overrides,
  });

  it('un C2 sans `encryptionMode` ni `deletedAt` (champs ABSENTS) est lisible et vivant : refus qui le nomme', async () => {
    const refusal = await returningMemberRefusalFor(evaluatedWorld([c1, c2()]), returnOfB(readable()));
    expect(refusal).toEqual(expect.objectContaining({ code: DIRECT_PAIR_ERROR_CODES.READABLE_RETURN_SUPERSEDED, existingConversationId: C2 }));
  });

  it.each([
    ['C2 obsolète', c2({ deletedAt: AFTER })],
    ['C2 chiffré', c2({ encryptionMode: 'e2ee' })],
    ['C2 de mode inconnu (jugé chiffré)', c2({ encryptionMode: 'signal-v2' })],
    ['C2 où l’un des deux est parti', c2({ participants: participants([A, true], [B, false]) })],
    ['C2 d’une autre paire', c2({ participants: participants([A, true], ['64b000000000000000000c03', true]) })],
    ['C2 est un groupe', c2({ type: 'group' })],
  ])('%s ne remplace pas C1 : le retour passe', async (_label, other) => {
    expect(await returningMemberRefusalFor(evaluatedWorld([c1, other]), returnOfB(readable()))).toBeNull();
  });

  it('C1 lui-même, seul fil de la paire, ne se remplace pas', async () => {
    const lone = { ...c1, participants: participants([A, true], [B, true]) };
    expect(await returningMemberRefusalFor(evaluatedWorld([lone]), returnOfB(readable()))).toBeNull();
  });
});
