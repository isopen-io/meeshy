/**
 * #6080 — **le CRÉATEUR d'une conversation fabriquée avec un lien de partage
 * est un membre NOMMÉ, et sa table de droits naît OUVERTE.**
 *
 * `mintConversationShareLink` a deux branches qui CRÉENT une conversation — la
 * branche `newConversation` (créateur + membres initiaux) et le repli LEGACY
 * (créateur seul) — et chacune posait son propre littéral fermé sur
 * `canSendVideos`/`canSendAudios`. Ce sont des membres nommés : contrairement
 * aux visiteurs qui SUIVRONT le lien (`routes/conversations/link-admission.ts`,
 * dont les droits viennent du lien et le restent), personne ne leur a imposé de
 * restriction — ils fabriquent la conversation.
 *
 * Les deux branches sont exercées, pas une seule : un témoin posé sur une seule
 * ne rougirait pas si l'autre redivergeait.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// #14107 — la boîte de demandes a ses propres témoins (`messageRequests.test.ts`) : ici, tout membre entre directement.
jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideOpenings: jest.fn(async () => new Map()),
  decideDirectOpening: jest.fn(async () => ({ kind: 'direct' })),
}));

jest.mock('../../../../routes/links/utils/link-helpers', () => ({
  ...(jest.requireActual('../../../../routes/links/utils/link-helpers') as object),
  generateUniqueShareLinkId: jest.fn<any>().mockResolvedValue('mshy_TestLnk1'),
  ensureUniqueShareLinkIdentifier: jest.fn<any>().mockResolvedValue('mshy_unique'),
}));

// Directive porteur du 2026-11-01 : une conversation naît chiffrée au repos,
// sous une clé obtenue avant sa création.
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));

import { mintConversationShareLink } from '../../../../routes/links/utils/share-link-mint';
import { FOUNDING_MEMBER_PERMISSIONS } from '../../../../services/participantRights';

const MOI = '507f1f77bcf86cd799439011';
const AUTRE = '507f1f77bcf86cd799439022';
const CONV_ID = '507f1f77bcf86cd799439033';
const AGENT = '507f1f77bcf86cd799439044';

/**
 * Les comptes rendent ce que le `select` DEMANDE, rien de plus : un double qui
 * rendrait les colonnes du Prisme sans qu'on les demande laisserait passer au
 * vert un site dont la requête ne les ramène pas (#9711).
 */
const COMPTES: Record<string, Record<string, unknown>> = {
  [MOI]: { id: MOI, displayName: 'Moi', username: 'moi', systemLanguage: 'de', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
  [AUTRE]: { id: AUTRE, displayName: 'Alice', username: 'alice', systemLanguage: '', regionalLanguage: 'es', customDestinationLanguage: null, deviceLocale: null },
  [AGENT]: { id: AGENT, displayName: 'Meeshy', username: 'meeshy_ia', role: 'AGENT', systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null },
};

const projeter = (ligne: Record<string, unknown>, select?: Record<string, unknown>) =>
  select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, ligne[k]])) : ligne;

function prismaDouble() {
  return {
    conversation: {
      create: jest.fn<any>(async () => ({ id: CONV_ID, title: 'Neuve' })),
    },
    conversationShareLink: {
      create: jest.fn<any>(async (args: any) => ({ id: 'lnk', ...args?.data })),
    },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]) },
    user: {
      findUnique: jest.fn<any>(async (args: any) => {
        const ligne = COMPTES[args?.where?.id];
        return ligne ? projeter(ligne, args?.select) : null;
      }),
      findMany: jest.fn<any>(async (args: any) =>
        ((args?.where?.id?.in ?? []) as string[])
          .filter((id) => COMPTES[id] !== undefined)
          .map((id) => projeter(COMPTES[id], args?.select))
      ),
    },
  };
}

const replyDouble = () => {
  const reply: any = {
    status: jest.fn<any>(() => reply),
    code: jest.fn<any>(() => reply),
    send: jest.fn<any>(() => reply),
  };
  return reply;
};

/**
 * `input` décide de la branche : `newConversation` pour la conversation neuve
 * avec membres, son absence totale pour le repli legacy.
 */
async function frapper(input: Record<string, unknown>) {
  const prisma = prismaDouble();

  const minted = await mintConversationShareLink({
    prisma: prisma as never,
    reply: replyDouble(),
    log: { error: jest.fn<any>() },
    notificationService: undefined,
    socketIOHandler: undefined,
    userId: MOI,
    userRole: 'USER',
    input: input as never,
  });

  expect(minted).not.toBeNull();
  expect(prisma.conversation.create).toHaveBeenCalledTimes(1);
  const data = (prisma.conversation.create.mock.calls[0] as any[])[0].data;
  return data.participants.create as Array<{ userId: string; role: string; language?: string; permissions: Record<string, boolean> }>;
}

const brancheNeuve = () =>
  frapper({ name: 'Lien', newConversation: { title: 'Neuve', memberIds: [AUTRE] } });

const brancheLegacy = () => frapper({ name: 'Lien legacy' });

beforeEach(() => {
  jest.clearAllMocks();
});

describe("#6080 — les deux branches de création d'un lien écrivent la table du site unique", () => {
  it('branche `newConversation` : créateur ET membres initiaux, champ par champ', async () => {
    const lignes = await brancheNeuve();

    expect(lignes).toHaveLength(2);
    for (const ligne of lignes) {
      expect(ligne.permissions).toEqual({ ...FOUNDING_MEMBER_PERMISSIONS });
    }
  });

  it('repli LEGACY : le créateur seul, même table', async () => {
    const lignes = await brancheLegacy();

    expect(lignes).toHaveLength(1);
    expect(lignes[0].role).toBe('creator');
    expect(lignes[0].permissions).toEqual({ ...FOUNDING_MEMBER_PERMISSIONS });
  });

  it('les deux branches posent la MÊME table — une seule assertion par branche ne verrait pas leur divergence', async () => {
    const neuve = await brancheNeuve();
    const legacy = await brancheLegacy();

    expect(legacy[0].permissions).toEqual(neuve[0].permissions);
  });

  it('et cette table ouvre VIDÉO et AUDIO', async () => {
    const [createur] = await brancheNeuve();

    expect(createur.permissions.canSendVideos).toBe(true);
    expect(createur.permissions.canSendAudios).toBe(true);
  });
});

describe('#9711 — les fondateurs d’une conversation ouverte par lien portent LEUR langue, jamais le défaut `"en"` du schéma', () => {
  it('branche `newConversation` : le créateur au rang 1, le membre initial au rang 2 de son prisme', async () => {
    const [createur, membre] = await brancheNeuve();

    expect(createur.userId).toBe(MOI);
    expect(createur.language).toBe('de');
    expect(membre.userId).toBe(AUTRE);
    expect(membre.language).toBe('es');
  });

  it('repli LEGACY : le créateur seul, même descente', async () => {
    const [createur] = await brancheLegacy();

    expect(createur.language).toBe('de');
  });
});

describe('le compte de l’assistant ne se nomme pas membre d’une conversation ouverte par lien', () => {
  it('rend 404 et ne crée ni conversation ni lien, comme `POST /conversations`', async () => {
    const prisma = prismaDouble();
    const reply = replyDouble();

    const minted = await mintConversationShareLink({
      prisma: prisma as never,
      reply,
      log: { error: jest.fn<any>() },
      notificationService: undefined,
      socketIOHandler: undefined,
      userId: MOI,
      userRole: 'USER',
      input: { name: 'Lien', newConversation: { title: 'Neuve', memberIds: [AUTRE, AGENT] } } as never,
    });

    expect(minted).toBeNull();
    expect(reply.status).toHaveBeenCalledWith(404);
    expect(prisma.conversation.create).not.toHaveBeenCalled();
    expect(prisma.conversationShareLink.create).not.toHaveBeenCalled();
  });
});
