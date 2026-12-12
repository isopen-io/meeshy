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
import { returningMemberRefusalFor, type ReturningConversation } from '../newMemberAdmission';
import { SERVER_BLIND_REGIME_FILTER, SERVER_READABLE_REGIME_FILTER } from '../encryptionRegime';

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
      findMany: async () => params.activeMembers.map((userId) => ({ userId })),
    },
    conversation: {
      findMany: async ({ where }: { where: Where }) => {
        conversationWheres.push(where);
        if (contains(where, SERVER_BLIND_REGIME_FILTER)) return (params.blindOthers ?? []).map((id) => ({ id }));
        if (contains(where, SERVER_READABLE_REGIME_FILTER)) return (params.readableOthers ?? []).map((id) => ({ id }));
        return [];
      },
    },
  };
  return { prisma: prisma as never, conversationWheres };
}

const readable = (overrides: Partial<ReturningConversation> = {}): ReturningConversation => ({
  type: 'direct', encryptionMode: null, encryptionEnabledAt: null, deletedAt: null, ...overrides,
});
const blind = (overrides: Partial<ReturningConversation> = {}): ReturningConversation => ({
  type: 'direct', encryptionMode: 'e2ee', encryptionEnabledAt: ENABLED, deletedAt: null, ...overrides,
});

const returnOfB = (conversation: ReturningConversation) => ({ conversationId: C1, conversation, returningUserId: B, leftAt: AFTER });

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
    expect(text).toContain(JSON.stringify({ not: C1 }));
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
