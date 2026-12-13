/**
 * #23572 — deux rentrées SIMULTANÉES de la même paire dans deux tête-à-tête que
 * le serveur ne lit pas.
 *
 * Jugée sur l'état d'APRÈS l'écriture, chaque coupure voyait l'autre fil déjà
 * rallumé et s'abstenait : la paire, qui parlait en clair avant les deux
 * rentrées, gardait sa voix en clair jusqu'au rejugement d'arrière-plan.
 * L'abstention se juge désormais sur l'état d'AVANT l'écriture, capturé par
 * l'appelant (`pairsSealedBeforeReturn`).
 *
 * Trois moitiés : la COURSE sur la coupure partagée, la voix scellée légitime
 * qu'elle ne tue pas, et les PORTES qui capturent avant d'écrire (comportement
 * sur trois d'entre elles, cliquet de texte sur toutes).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const cutCalls: Array<ReadonlyArray<string | null | undefined>> = [];

jest.mock('../../../../services/talkie/talkieCut', () => ({
  talkieCutDepsOf: () => ({}),
  cutTalkiesOnEndToEnd: async (_deps: unknown, params: { userIds: ReadonlyArray<string | null | undefined> }) => {
    cutCalls.push(params.userIds);
  },
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({ resolveConversationId: async (_prisma: unknown, id: string) => id }));
jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: () => undefined }));
jest.mock('../../../../services/message-translation/conversationLanguageChanges', () => ({
  announceConversationLanguageChange: () => undefined,
}));
jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideDirectOpening: async () => ({ kind: 'direct' }),
}));
jest.mock('../../../../routes/conversations/link-admission-claim', () => ({
  claimLinkUse: async () => true,
  releaseLinkUse: async () => undefined,
  LINK_EXHAUSTED_RACE: { granted: false, status: 409, code: 'LINK_EXHAUSTED', message: 'épuisé' },
}));
jest.mock('../../../../services/conversations/joinSystemMessage', () => ({ postJoinSystemMessage: async () => undefined }));
jest.mock('../../../../routes/conversations/utils/rejoin-restored-membership', () => ({ rejoinRestoredMembership: async () => undefined }));
jest.mock('../../../../utils/socket-broadcast', () => ({ broadcastToUser: () => undefined }));
jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn().mockImplementation(() => ({ recordEvent: async () => undefined })),
}));

import { leverBannissementDeParticipant } from '../../../../routes/conversations/participant-ban-core';
import { admitConversationMember } from '../../../../services/conversations/memberAdmission';
import { cutClearTalkieOnEndToEndReturn, pairsSealedBeforeReturn } from '../../../../services/conversations/endToEndReturnTalkieCut';
import { joinAsRegistered } from '../../../../routes/conversations/link-admission-registered';
import { restoreConversationForMe } from '../../../../routes/conversations/restore-for-me';

const SRC = join(__dirname, '..', '..', '..', '..');
const FIL_X = '507f1f77bcf86cd799439033';
const FIL_Y = '507f1f77bcf86cd799439066';
const ALICE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439044';

type Ligne = Record<string, unknown>;

const ligne = (id: string, conversationId: string, userId: string, actif: boolean, extra: Ligne = {}): Ligne => ({
  id, conversationId, userId, role: 'member', isActive: actif, leftAt: actif ? null : new Date('2026-11-20T00:00:00.000Z'),
  bannedAt: null, displayName: userId.slice(-4), shareLinkId: null, anonymousSession: null, language: 'fr', ...extra,
});

const egalites = (ligneCandidate: Ligne, where: Ligne): boolean =>
  Object.entries(where).every(([cle, valeur]) => typeof valeur === 'object' && valeur !== null ? true : ligneCandidate[cle] === valeur);

/** Les `participants: { some: { userId, isActive } }` d'un `where` de conversation, à toute profondeur de `AND`. */
const membresExiges = (where: Ligne): string[] => {
  const some = (where.participants as { some?: { userId?: string } } | undefined)?.some?.userId;
  const nested = Array.isArray(where.AND) ? (where.AND as Ligne[]).flatMap(membresExiges) : [];
  return some ? [some, ...nested] : nested;
};

/**
 * Un double qui ÉVALUE : les participations par leurs clauses d'égalité, les
 * tête-à-tête chiffrés par leurs membres ACTIFS. Tous les fils de ce monde sont
 * des tête-à-tête que le serveur ne lit pas.
 */
function monde(lignes: Ligne[], conversation: Ligne = { deletedAt: null }) {
  const actifDans = (conversationId: string, userId: string) =>
    lignes.some((candidate) => candidate.conversationId === conversationId && candidate.userId === userId && candidate.isActive === true);
  const fils = () => [...new Set(lignes.map((candidate) => candidate.conversationId as string))];
  return {
    participant: {
      findFirst: jest.fn(async ({ where }: { where: Ligne }) => {
        const trouvee = lignes.find((candidate) => egalites(candidate, where));
        return trouvee ? { ...trouvee, conversation } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: Ligne }) => lignes.filter((candidate) => egalites(candidate, where))),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Ligne }) =>
        Object.assign(lignes.find((candidate) => candidate.id === where.id)!, data)),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: Ligne }) => {
        const cible = lignes.find((candidate) => candidate.id === where.id);
        if (cible) Object.assign(cible, data);
        return { count: cible ? 1 : 0 };
      }),
    },
    conversation: {
      findMany: jest.fn(async ({ where }: { where: Ligne }) => {
        const exclu = (where.id as { not?: string } | undefined)?.not;
        const membres = membresExiges(where);
        return fils()
          .filter((id) => id !== exclu && membres.every((userId) => actifDans(id, userId)))
          .map((id) => ({ id }));
      }),
      findUnique: jest.fn(async () => ({ isActive: true, deletedAt: null })),
    },
    conversationShareLink: { updateMany: jest.fn(async () => ({ count: 0 })) },
    agentUserRole: { deleteMany: jest.fn(async () => ({ count: 0 })) },
  };
}

const rallumer = (lignes: Ligne[], id: string) => Object.assign(lignes.find((candidate) => candidate.id === id)!, { isActive: true, leftAt: null });

const CHIFFRE = { type: 'direct', encryptionMode: 'e2ee', deletedAt: null };
const INCONNU = { type: 'direct', encryptionMode: 'signal', deletedAt: null };

const pairesCoupees = () => cutCalls.map((pair) => [...pair].sort().join('|'));
const PAIRE = [ALICE, BOB].sort().join('|');

beforeEach(() => {
  cutCalls.length = 0;
});

describe('#23572 — deux rentrées simultanées de la paire dans deux tête-à-tête aveugles', () => {
  const avantLesRentrees = (): Ligne[] => [
    ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false),
    ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false),
  ];

  it('captures puis écritures entrelacées : les deux fils voient la paire en clair avant, les deux coupent', async () => {
    const lignes = avantLesRentrees();
    const prisma = monde(lignes);

    const avantX = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    const avantY = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: BOB });
    rallumer(lignes, 'x-bob');
    rallumer(lignes, 'y-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avantX });
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: BOB, sealedBefore: avantY });

    expect(pairesCoupees()).toEqual([PAIRE, PAIRE]);
  });

  it('la seconde capture voit déjà la première écriture : la première coupe, la seconde s’abstient — une coupure part toujours', async () => {
    const lignes = avantLesRentrees();
    const prisma = monde(lignes);

    const avantX = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    rallumer(lignes, 'x-bob');
    const avantY = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: BOB });
    rallumer(lignes, 'y-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: BOB, sealedBefore: avantY });
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avantX });

    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('les deux membres de la paire reviennent chacun dans un fil : la course est la même, une coupure part', async () => {
    const lignes = [
      ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false),
      ligne('y-alice', FIL_Y, ALICE, false), ligne('y-bob', FIL_Y, BOB, true),
    ];
    const prisma = monde(lignes);

    const avantX = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    const avantY = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: ALICE });
    rallumer(lignes, 'x-bob');
    rallumer(lignes, 'y-alice');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avantX });
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_Y, conversation: INCONNU, returningUserId: ALICE, sealedBefore: avantY });

    expect(pairesCoupees()).toEqual([PAIRE, PAIRE]);
  });

  it('(audit, M1) quatre rentrées croisées — Alice et Bob, chacun dans X et dans Y, tous partis avant : chaque fil coupe', async () => {
    const lignes = [
      ligne('x-alice', FIL_X, ALICE, false), ligne('x-bob', FIL_X, BOB, false),
      ligne('y-alice', FIL_Y, ALICE, false), ligne('y-bob', FIL_Y, BOB, false),
    ];
    const prisma = monde(lignes);
    const rentrees = [
      { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: ALICE, ligne: 'x-alice' },
      { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, ligne: 'x-bob' },
      { conversationId: FIL_Y, conversation: INCONNU, returningUserId: ALICE, ligne: 'y-alice' },
      { conversationId: FIL_Y, conversation: INCONNU, returningUserId: BOB, ligne: 'y-bob' },
    ];

    const captures = [];
    for (const rentree of rentrees) captures.push(await pairsSealedBeforeReturn(prisma as never, rentree));
    rentrees.forEach((rentree) => rallumer(lignes, rentree.ligne));
    for (const [index, rentree] of rentrees.entries()) {
      await cutClearTalkieOnEndToEndReturn(prisma as never, { ...rentree, sealedBefore: captures[index] });
    }

    expect(pairesCoupees()).toEqual([PAIRE, PAIRE, PAIRE, PAIRE]);
  });
});

describe('#23572 — la voix scellée d’une paire DÉJÀ chiffrée avant la rentrée n’est pas coupée', () => {
  it('Bob revient dans X alors que Y (chiffré) était actif des deux côtés avant : rien n’est coupé', async () => {
    const lignes = [
      ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false),
      ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, true),
    ];
    const prisma = monde(lignes);

    const avant = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    rallumer(lignes, 'x-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avant });

    expect(cutCalls).toHaveLength(0);
  });

  it('(audit, B1) la paire était chiffrée par Y à la capture, puis Alice quitte Y avant l’écriture de X : la coupure part', async () => {
    const lignes = [
      ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false),
      ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, true),
    ];
    const prisma = monde(lignes);

    const avant = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    Object.assign(lignes.find((candidate) => candidate.id === 'y-alice')!, { isActive: false });
    rallumer(lignes, 'x-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avant });

    expect(avant?.sealedPeers.has(ALICE)).toBe(true);
    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('un membre que la capture n’a pas jugé (entré entre-temps) se juge sur l’état d’après, comme avant', async () => {
    const lignes = [ligne('x-bob', FIL_X, BOB, false), ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, true)];
    const prisma = monde(lignes);

    const avant = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    lignes.push(ligne('x-alice', FIL_X, ALICE, true));
    rallumer(lignes, 'x-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avant });

    expect(avant?.judgedPeers.has(ALICE)).toBe(false);
    expect(cutCalls).toHaveLength(0);
  });

  it('un fil que le serveur lit ne se capture pas (aucune lecture), et ne coupe rien', async () => {
    const prisma = monde([ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false)]);

    const avant = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: { type: 'direct', encryptionMode: 'server' }, returningUserId: BOB });

    expect(avant).toBeUndefined();
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('(audit, m1) une capture qui échoue ne fait pas échouer la rentrée et vaut « rien n’était chiffré » : la coupure part', async () => {
    const lignes = [
      ligne('x-alice', FIL_X, ALICE, true), ligne('x-bob', FIL_X, BOB, false),
      ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false),
    ];
    const prisma = monde(lignes);
    prisma.participant.findMany.mockRejectedValueOnce(new Error('panne') as never);

    const avant = await pairsSealedBeforeReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB });
    rallumer(lignes, 'x-bob');
    rallumer(lignes, 'y-bob');
    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: FIL_X, conversation: CHIFFRE, returningUserId: BOB, sealedBefore: avant });

    expect(avant?.judgedPeers).toBe('all');
    expect(pairesCoupees()).toEqual([PAIRE]);
  });
});

/**
 * Les portes capturent AVANT d'écrire : l'autre fil de la paire ne s'allume
 * qu'au moment de l'écriture de la porte (la rentrée concurrente). Une porte qui
 * capturerait après l'écriture verrait ce fil et s'abstiendrait.
 */
function mondeAvecRentreeConcurrente(lignes: Ligne[], rentreeConcurrente: string) {
  const prisma = monde(lignes);
  const ecrire = prisma.participant.update.getMockImplementation()!;
  prisma.participant.update.mockImplementation(async (args) => {
    rallumer(lignes, rentreeConcurrente);
    return ecrire(args);
  });
  const ecrireMany = prisma.participant.updateMany.getMockImplementation()!;
  prisma.participant.updateMany.mockImplementation(async (args) => {
    rallumer(lignes, rentreeConcurrente);
    return ecrireMany(args);
  });
  return prisma;
}

describe('#23572 — chaque porte capture la paire avant son écriture', () => {
  it('lever un bannissement pendant que la paire rentre dans son autre fil : la coupure part', async () => {
    const lignes = [
      ligne('p-alice', FIL_X, ALICE, true, { role: 'moderator' }),
      ligne('p-bob', FIL_X, BOB, false, { bannedAt: new Date('2026-11-12T00:00:00.000Z'), leftAt: new Date('2026-11-12T00:00:00.000Z') }),
      ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false),
    ];
    const prisma = mondeAvecRentreeConcurrente(lignes, 'y-bob');
    const conversation = { communityId: null, isActive: true, ...CHIFFRE, encryptionEnabledAt: new Date('2026-11-10T00:00:00.000Z') };
    prisma.participant.findFirst.mockImplementation(async ({ where }: { where: Ligne }) => {
      const trouvee = lignes.find((candidate) => egalites(candidate, where));
      return trouvee ? { ...trouvee, conversation } : null;
    });

    const verdict = await leverBannissementDeParticipant({
      prisma: prisma as never, conversationIdentifier: FIL_X, targetKey: BOB, currentUserId: ALICE, platformRole: 'USER', socketIO: null,
    } as never);

    expect((verdict as { genre: string }).genre).toBe('ok');
    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('réadmettre par ajout pendant que la paire rentre dans son autre fil : la coupure part', async () => {
    const lignes = [ligne('p-alice', FIL_X, ALICE, true, { role: 'admin' }), ligne('p-bob', FIL_X, BOB, false), ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false)];
    const prisma = mondeAvecRentreeConcurrente(lignes, 'y-bob');

    const verdict = await admitConversationMember(
      { prisma: { ...prisma, user: { findFirst: async () => ({ id: BOB, username: 'bob', displayName: 'Bob', avatar: null }), findMany: async () => [] }, message: { create: async ({ data }: { data: Ligne }) => ({ id: 'm', createdAt: new Date(), ...data }), findFirst: async () => null } } as never, io: null, engagement: { recordActivity: async () => undefined } as never },
      { conversationId: FIL_X, conversation: { isActive: true, closedAt: null, ...INCONNU }, userId: BOB, currentUserId: ALICE, addedBy: { participantId: 'p-alice', displayName: 'Alice' }, community: null, notifyInvitee: false },
    );

    expect(verdict.outcome).toBe('rejoin');
    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('réadmettre par lien pendant que la paire rentre dans son autre fil : la coupure part', async () => {
    const lignes = [ligne('p-alice', FIL_X, ALICE, true), ligne('p-bob', FIL_X, BOB, false), ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false)];
    const prisma = mondeAvecRentreeConcurrente(lignes, 'y-bob');

    const outcome = await joinAsRegistered(
      { ...prisma, user: { findUnique: async () => ({ displayName: 'Bob', username: 'bob' }) } } as never,
      { id: 'lien-1', conversationId: FIL_X, maxUses: null, allowViewHistory: false, conversation: { id: FIL_X, title: 'x', isActive: true, closedAt: null, ...INCONNU } } as never,
      BOB,
      { outcome: 'rejoin', participantId: 'p-bob' } as never,
      undefined,
      undefined,
      async () => 'confirmed',
    );

    expect(outcome.kind).toBe('joined');
    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('restaurer pour moi pendant que la paire rentre dans son autre fil : la coupure part', async () => {
    const lignes = [
      ligne('p-alice', FIL_X, ALICE, true),
      ligne('p-bob', FIL_X, BOB, false, { deletedForMe: new Date('2026-11-20T00:00:00.000Z') }),
      ligne('y-alice', FIL_Y, ALICE, true), ligne('y-bob', FIL_Y, BOB, false),
    ];
    const prisma = { ...mondeAvecRentreeConcurrente(lignes, 'y-bob'), community: { findFirst: async () => null } };
    const conversation = { id: FIL_X, isActive: true, communityId: null, ...CHIFFRE, encryptionEnabledAt: new Date('2026-11-10T00:00:00.000Z') };
    prisma.participant.findFirst.mockImplementation(async ({ where }: { where: Ligne }) => {
      const trouvee = lignes.find((candidate) => egalites(candidate, where));
      return trouvee ? { ...trouvee, conversation } : null;
    });
    const sent: { code?: number } = {};
    const reply: Record<string, unknown> = {};
    Object.assign(reply, {
      code: (code: number) => { sent.code = code; return reply; },
      status: (code: number) => { sent.code = code; return reply; },
      header: () => reply,
      send: () => reply,
    });

    await restoreConversationForMe(
      { fastify: {} as never, prisma: prisma as never },
      { params: { conversationId: FIL_X }, authContext: { userId: BOB, isAnonymous: false } } as never,
      reply as never,
    );

    expect(sent.code ?? 200).toBe(200);
    expect(pairesCoupees()).toEqual([PAIRE]);
  });

  it('le cliquet : toute porte qui coupe a capturé avant, et remet sa capture à la coupure', () => {
    const portes = [
      'services/conversations/memberAdmission.ts',
      'services/messaging/MessagingService.ts',
      'routes/conversations/participant-ban-core.ts',
      'routes/conversations/link-admission-registered.ts',
      'routes/conversations/restore-for-me.ts',
    ];
    const fautives = portes.filter((porte) => {
      const source = readFileSync(join(SRC, porte), 'utf8');
      const capture = source.indexOf('pairsSealedBeforeReturn(');
      const coupure = source.indexOf('cutClearTalkieOnEndToEndReturn(');
      const remise = /cutClearTalkieOnEndToEndReturn\([^)]*sealedBefore[^)]*\)/.test(source);
      return capture === -1 || coupure === -1 || capture > coupure || !remise;
    });
    expect(fautives).toEqual([]);
  });
});
