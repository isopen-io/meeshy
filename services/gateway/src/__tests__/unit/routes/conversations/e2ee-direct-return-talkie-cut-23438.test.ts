/**
 * #23438 — toute écriture qui RALLUME une participation dans un tête-à-tête que
 * le serveur ne lit pas coupe la voix en clair de la paire.
 *
 * La porte du talkie juge la paire par ses tête-à-tête chiffrés ACTIFS des deux
 * côtés (`END_TO_END_DIRECT_CONVERSATION`). #18035 a fait couper
 * `restore-for-me` ; trois autres écrivains rallumaient `isActive` sans couper :
 * la levée de bannissement, la réadmission par ajout et la réadmission par lien.
 * Une voix en clair continuait alors jusqu'au rejugement d'arrière-plan.
 *
 * Deux moitiés : le CLIQUET (chaque écrivain recensé par le balayage des
 * réactivations appelle la coupure partagée, ou déclare pourquoi il ne touche
 * jamais un tête-à-tête) et les témoins de COMPORTEMENT sur les trois portes.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { reactivationSites } from '../../../helpers/participant-reactivation-scan';

const cutCalls: Array<ReadonlyArray<string | null | undefined>> = [];

jest.mock('../../../../services/talkie/talkieCut', () => ({
  talkieCutDepsOf: () => ({}),
  cutTalkiesOnEndToEnd: async (_deps: unknown, params: { userIds: ReadonlyArray<string | null | undefined> }) => {
    cutCalls.push(params.userIds);
  },
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({ resolveConversationId: async (id: string) => id }));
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
jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn().mockImplementation(() => ({ recordEvent: async () => undefined })),
}));

import { leverBannissementDeParticipant } from '../../../../routes/conversations/participant-ban-core';
import { admitConversationMember } from '../../../../services/conversations/memberAdmission';
import { cutClearTalkieOnEndToEndReturn } from '../../../../services/conversations/endToEndReturnTalkieCut';
import { joinAsRegistered } from '../../../../routes/conversations/link-admission-registered';

const SRC = join(__dirname, '..', '..', '..', '..');
const CONV_ID = '507f1f77bcf86cd799439033';
const ALICE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439044';
const CAROL = '507f1f77bcf86cd799439055';
const ACTIVATION = new Date('2026-11-10T00:00:00.000Z');

type Ligne = Record<string, unknown>;

const satisfait = (ligne: Ligne, where: Ligne): boolean =>
  Object.entries(where).every(([cle, valeur]) => typeof valeur === 'object' && valeur !== null ? true : ligne[cle] === valeur);

const ligne = (id: string, userId: string, banniLe: Date | null, role = 'member'): Ligne => ({
  id, conversationId: CONV_ID, userId, role, isActive: banniLe === null, leftAt: banniLe, bannedAt: banniLe,
  displayName: userId.slice(-4), shareLinkId: null, anonymousSession: null, language: 'fr',
});

/** Un double qui ÉVALUE les clauses d'égalité et ÉCRIT dans ses lignes : la coupure lit l'état d'après l'écriture. */
function monde(lignes: Ligne[], conversation: Ligne) {
  return {
    participant: {
      findFirst: jest.fn(async ({ where }: { where: Ligne }) => {
        const trouvee = lignes.find((candidate) => satisfait(candidate, where));
        return trouvee ? { ...trouvee, conversation } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: Ligne }) => lignes.filter((candidate) => satisfait(candidate, where))),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Ligne }) =>
        Object.assign(lignes.find((candidate) => candidate.id === where.id)!, data)),
    },
    conversation: {
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(async () => ({ isActive: true, deletedAt: conversation.deletedAt ?? null })),
    },
    conversationShareLink: { updateMany: jest.fn(async () => ({ count: 0 })) },
    agentUserRole: { deleteMany: jest.fn(async () => ({ count: 0 })) },
  };
}

type Chaine = { to: (room: string) => Chaine; except: () => Chaine; emit: () => void };
const chaine = (): Chaine => ({ to: () => chaine(), except: () => chaine(), emit: () => undefined });

const passerelle = {
  getManager: () => ({
    getIO: () => ({ to: () => chaine(), in: () => ({ fetchSockets: async () => [] }) }),
    invalidateParticipantCache: () => undefined,
    joinUserToConversationRoom: async () => undefined,
  }),
};

const lever = (prisma: unknown) => leverBannissementDeParticipant({
  prisma: prisma as never,
  conversationIdentifier: CONV_ID,
  targetKey: BOB,
  currentUserId: ALICE,
  platformRole: 'USER',
  socketIO: passerelle as never,
} as never);

beforeEach(() => {
  cutCalls.length = 0;
});

describe('#23438 — le cliquet : chaque écrivain qui rallume une participation coupe, ou dit pourquoi il ne le peut pas', () => {
  const EXEMPT: Readonly<Record<string, string>> = {
    'services/conversations/salonWithdrawalReplay.ts':
      "rejoue la fermeture d'un SALON : il ne rallume que la ligne qu'il vient lui-même de fermer, " +
      "quelques millisecondes plus tôt, et rend donc l'état d'avant sa propre écriture — aucune paire n'y change de régime",
  };

  it('le balayage voit bien les quatre portes de rentrée (sans quoi il resterait vert à vide)', () => {
    const files = new Set(reactivationSites(SRC).map((site) => site.file));
    expect(files.size).toBeGreaterThanOrEqual(5);
  });

  it('chaque fichier qui rallume une participation appelle la coupure partagée', () => {
    const silent = [...new Set(reactivationSites(SRC).map((site) => site.file))]
      .filter((file) => !(file in EXEMPT))
      .filter((file) => !readFileSync(join(SRC, file), 'utf8').includes('cutClearTalkieOnEndToEndReturn('));
    expect(silent.sort()).toEqual([]);
  });

  it('une exemption ne survit pas à son écrivain', () => {
    const files = new Set(reactivationSites(SRC).map((site) => site.file));
    expect(Object.keys(EXEMPT).filter((file) => !files.has(file))).toEqual([]);
  });
});

describe('#23438 — lever un bannissement dans un tête-à-tête chiffré coupe la voix en clair de la paire', () => {
  const chiffre = { communityId: null, isActive: true, type: 'direct', encryptionMode: 'e2ee', encryptionEnabledAt: ACTIVATION, deletedAt: null };

  it('un membre de la paire banni après l’activation revient : la coupure vise la paire', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null, 'moderator'), ligne('p-bob', BOB, new Date('2026-11-12T00:00:00.000Z'))], chiffre);

    const verdict = await lever(prisma);

    expect(verdict.genre).toBe('ok');
    expect(cutCalls).toHaveLength(1);
    expect([...cutCalls[0]].sort()).toEqual([ALICE, BOB].sort());
  });

  it('un tiers banni avant l’activation n’est pas rendu : rien ne change pour la paire, rien n’est coupé', async () => {
    const prisma = monde([
      ligne('p-alice', ALICE, null, 'moderator'), ligne('p-carol', CAROL, null), ligne('p-bob', BOB, new Date('2026-11-01T00:00:00.000Z')),
    ], chiffre);

    await lever(prisma);

    expect(cutCalls).toHaveLength(0);
  });

  it('un tête-à-tête que le serveur lit ne coupe rien', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null, 'moderator'), ligne('p-bob', BOB, new Date('2026-11-12T00:00:00.000Z'))], { ...chiffre, encryptionMode: 'server' });

    await lever(prisma);

    expect(cutCalls).toHaveLength(0);
  });
});

describe('#23438 — réadmettre par ajout dans un tête-à-tête que le serveur ne lit pas coupe la voix en clair', () => {
  const admettre = (prisma: ReturnType<typeof monde>, conversation: { type: string; encryptionMode: string | null }) =>
    admitConversationMember(
      { prisma: { ...prisma, user: { findFirst: async () => ({ id: BOB, username: 'bob', displayName: 'Bob', avatar: null }), findMany: async () => [] }, message: { create: async ({ data }: { data: Ligne }) => ({ id: 'm', createdAt: new Date(), ...data }), findFirst: async () => null } } as never, io: null, engagement: { recordActivity: async () => undefined } as never },
      {
        conversationId: CONV_ID,
        conversation: { isActive: true, closedAt: null, ...conversation },
        userId: BOB,
        currentUserId: ALICE,
        addedBy: { participantId: 'p-alice', displayName: 'Alice' },
        community: null,
        notifyInvitee: false,
      },
    );

  const parti = (): Ligne => ({ ...ligne('p-bob', BOB, null), isActive: false, leftAt: new Date('2026-11-20T00:00:00.000Z') });

  it('un mode inconnu (que la loi d’entrée laisse passer) se lit comme chiffré : la paire est coupée', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null, 'admin'), parti()], { deletedAt: null });

    const verdict = await admettre(prisma, { type: 'direct', encryptionMode: 'signal' });

    expect(verdict.outcome).toBe('rejoin');
    expect(cutCalls).toHaveLength(1);
    expect([...cutCalls[0]].sort()).toEqual([ALICE, BOB].sort());
  });

  it('un tête-à-tête lisible par le serveur ne coupe rien', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null, 'admin'), parti()], { deletedAt: null });

    await admettre(prisma, { type: 'direct', encryptionMode: 'server' });

    expect(cutCalls).toHaveLength(0);
  });
});

describe('#23438 — la coupure partagée relit l’obsolescence quand l’appelant ne l’a pas lue', () => {
  it('un tête-à-tête obsolète (#14643) ne coupe rien, même lu après coup', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), ligne('p-bob', BOB, null)], { deletedAt: new Date() });

    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: CONV_ID, conversation: { type: 'direct', encryptionMode: 'e2ee' }, returningUserId: BOB });

    expect(prisma.conversation.findUnique).toHaveBeenCalledTimes(1);
    expect(cutCalls).toHaveLength(0);
  });

  it('l’obsolescence déjà lue par l’appelant ne se relit pas', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), ligne('p-bob', BOB, null)], {});

    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: CONV_ID, conversation: { type: 'direct', encryptionMode: 'e2ee', deletedAt: null }, returningUserId: BOB });

    expect(prisma.conversation.findUnique).not.toHaveBeenCalled();
    expect(cutCalls).toHaveLength(1);
  });
});

describe('#23438 (audit, M1) — un tête-à-tête à trois membres actifs : chaque paire du revenant est coupée, et seulement elles', () => {
  it('Bob revient auprès d’Alice et Carol : Alice–Bob et Bob–Carol sont coupées, Alice–Carol (déjà chiffrée, voix scellée) ne l’est pas', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), ligne('p-carol', CAROL, null), ligne('p-bob', BOB, null)], {});

    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: CONV_ID, conversation: { type: 'direct', encryptionMode: 'signal', deletedAt: null }, returningUserId: BOB });

    expect(cutCalls.map((pair) => [...pair].sort().join('|')).sort()).toEqual([[ALICE, BOB].sort().join('|'), [BOB, CAROL].sort().join('|')].sort());
  });

  it('un revenant que la relecture ne voit pas actif (écriture défaite entre-temps) ne coupe rien', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), { ...ligne('p-bob', BOB, null), isActive: false }], {});

    await cutClearTalkieOnEndToEndReturn(prisma as never, { conversationId: CONV_ID, conversation: { type: 'direct', encryptionMode: 'e2ee', deletedAt: null }, returningUserId: BOB });

    expect(cutCalls).toHaveLength(0);
  });
});

describe('#23438 (audit, m1) — réadmettre par lien dans un tête-à-tête que le serveur ne lit pas coupe la voix en clair', () => {
  const rejoindre = (prisma: ReturnType<typeof monde>, encryptionMode: string | null, entry: { outcome: 'rejoin' | 'new'; participantId?: string }) =>
    joinAsRegistered(
      { ...prisma, user: { findUnique: async () => ({ displayName: 'Bob', username: 'bob' }) }, participant: { ...prisma.participant, create: async ({ data }: { data: Ligne }) => ({ id: 'p-bob-neuf', isActive: true, ...data }) } } as never,
      { id: 'lien-1', conversationId: CONV_ID, maxUses: null, allowViewHistory: false, conversation: { id: CONV_ID, title: 'x', type: 'direct', encryptionMode, isActive: true, closedAt: null } } as never,
      BOB,
      entry as never,
      undefined,
      undefined,
      async () => 'confirmed',
    );

  it('sur une rentrée : la coupure vise la paire, et lit l’état d’APRÈS l’écriture', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), { ...ligne('p-bob', BOB, null), isActive: false, leftAt: new Date() }], { deletedAt: null });

    const outcome = await rejoindre(prisma, 'signal', { outcome: 'rejoin', participantId: 'p-bob' });

    expect(outcome.kind).toBe('joined');
    expect(cutCalls).toHaveLength(1);
    expect([...cutCalls[0]].sort()).toEqual([ALICE, BOB].sort());
  });

  it('un tête-à-tête que le serveur lit ne coupe rien', async () => {
    const prisma = monde([ligne('p-alice', ALICE, null), { ...ligne('p-bob', BOB, null), isActive: false, leftAt: new Date() }], { deletedAt: null });

    await rejoindre(prisma, 'hybrid', { outcome: 'rejoin', participantId: 'p-bob' });

    expect(cutCalls).toHaveLength(0);
  });
});
