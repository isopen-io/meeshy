/**
 * AUDIT ADVERSARIAL #19575 — témoins d'attaque de l'auditeur, gardés tels
 * quels sur la tête corrigée (2d2c12a581 les rendait rouges).
 *
 * Le témoin du lot « ne fait voyager AUCUN contenu effacé » est écrit sur un
 * prisma dont `message.findFirst` rend TOUJOURS `null` : la passe d'aperçu de
 * `broadcastMessageMutation` (`emitConversationPreviewUpdate`) n'y sert donc
 * jamais aucun message, et le canal `conversation:updated` ne peut pas faire
 * tomber le témoin. Ici, la base est SIMULÉE : la purge écrit dans le même
 * magasin que la passe d'aperçu relit.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => {
  const child: Record<string, unknown> = {};
  Object.assign(child, {
    trace: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), fatal: jest.fn(),
    child: () => child,
  });
  return { enhancedLogger: { child: () => child }, logger: child };
});

import { anonymizeMessagesOfDeletedAccount } from '../../../../services/messaging/anonymizeDeletedAccountMessages';
import { createOfflineReplayBudget } from '../../../../services/messaging/deletedAccountReplayBudget';
import { DELIVERY_QUEUE_MAX_PER_USER } from '@meeshy/shared/types/delivery-queue';

const CONV = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const PURGED_USER = '507f1f77bcf86cd799439011';
const PEER_USER = '507f1f77bcf86cd799439012';

type Row = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  metadata: unknown;
  messageType: string;
  createdAt: Date;
  deletedAt: Date | null;
  attachments: Array<{ id: string; mimeType: string | null }>;
};

const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 10, minute));

/** Une base EN MÉMOIRE : la purge y écrit, la passe d'aperçu y relit. */
const simulatedDb = (rows: Row[], participantsByUser: Record<string, string[]>) => {
  const store = rows.map((row) => ({ ...row }));
  const live = (conversationId: string) =>
    store
      .filter((row) => row.conversationId === conversationId && row.deletedAt === null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const generic = new Proxy({}, {
    get: (_t, method: string) => async () => {
      if (method === 'findMany') return [];
      if (method === 'findFirst' || method === 'findUnique') return null;
      if (method === 'count') return 0;
      return { count: 0 };
    },
  });
  const explicit: Record<string, unknown> = {
    participant: {
      findMany: jest.fn(async (args: any) => {
        if (args?.where?.userId) return (participantsByUser[args.where.userId] ?? []).map((id) => ({ id }));
        return [
          { id: 'part-purged', userId: PURGED_USER, joinedAt: at(0) },
          { id: 'part-peer', userId: PEER_USER, joinedAt: at(0) },
        ];
      }),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    message: {
      findMany: jest.fn(async (args: any) => {
        const senders: string[] | undefined = args?.where?.senderId?.in;
        if (!senders) return [];
        const excluded: string[] = args?.where?.id?.notIn ?? [];
        const desc = args?.orderBy?.createdAt === 'desc';
        if (args?.select && Object.keys(args.select).join() === 'id') {
          return store
            .filter((row) => senders.includes(row.senderId) && row.deletedAt === null)
            .sort((a, b) => (desc ? b.createdAt.getTime() - a.createdAt.getTime() : 0))
            .slice(0, args.take ?? store.length)
            .map((row) => ({ id: row.id }));
        }
        return store
          .filter((row) => senders.includes(row.senderId) && row.deletedAt === null && !excluded.includes(row.id))
          .sort((a, b) => (desc ? b.createdAt.getTime() - a.createdAt.getTime() : a.createdAt.getTime() - b.createdAt.getTime()))
          .slice(0, args.take ?? store.length)
          .map((row) => ({ ...row }));
      }),
      findFirst: jest.fn(async (args: any) => {
        const conversationId = args?.where?.conversationId;
        if (!conversationId || args?.where?.deletedAt !== null) return null;
        const latest = live(conversationId)[0];
        return latest ? { ...latest } : null;
      }),
      update: jest.fn(async (args: any) => {
        const row = store.find((candidate) => candidate.id === args.where.id);
        if (row) Object.assign(row, args.data);
        return row;
      }),
    },
    conversation: {
      findUnique: jest.fn(async () => ({ lastMessageAt: at(59), createdAt: at(0) })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
    },
    $runCommandRaw: jest.fn(async () => ({ cursor: { firstBatch: [] } })),
  };
  const prisma = new Proxy(explicit, {
    get: (target, model: string) => (model in target ? target[model] : generic),
  });
  return { prisma: prisma as unknown as import('@meeshy/shared/prisma/client').PrismaClient, store };
};

type Emission = { rooms: string | string[]; event: string; payload: Record<string, unknown> };

const recordingManager = () => {
  const emissions: Emission[] = [];
  const io = {
    to: (rooms: string | string[]) => ({
      emit: (event: string, payload: unknown) => {
        emissions.push({ rooms, event, payload: payload as Record<string, unknown> });
      },
    }),
  };
  return {
    emissions,
    manager: {
      getIO: () => io,
      enqueueOfflineMessageMutation: jest.fn(async (_params: unknown) => undefined),
      emitUnreadCountsToRecipients: jest.fn(async (_params: unknown) => undefined),
    },
  };
};

const attachmentRemover = { deleteAttachment: jest.fn(async (_id: string) => undefined) };

const row = (overrides: Partial<Row> & Pick<Row, 'id' | 'senderId' | 'content' | 'createdAt'>): Row => ({
  conversationId: CONV,
  metadata: null,
  messageType: 'text',
  deletedAt: null,
  attachments: [],
  ...overrides,
});

describe('AUDIT #19575 — ce que la purge met sur le fil À CÔTÉ de `message:deleted`', () => {
  it('ATTAQUE 1 — `conversation:updated` sert, pendant la purge, le texte des messages du compte purgé PAS ENCORE anonymisés', async () => {
    const { prisma } = simulatedDb(
      [
        row({ id: 'peer-old', senderId: 'part-peer', content: 'bonjour du pair', createdAt: at(1) }),
        row({ id: 'purged-3', senderId: 'part-purged', content: 'SECRET-3 adresse du rendez-vous', createdAt: at(2) }),
        row({ id: 'purged-2', senderId: 'part-purged', content: 'SECRET-2 code de la porte 4512', createdAt: at(3) }),
        row({ id: 'purged-1', senderId: 'part-purged', content: 'SECRET-1 à demain', createdAt: at(4) }),
      ],
      { [PURGED_USER]: ['part-purged'] },
    );
    const { emissions, manager } = recordingManager();

    await anonymizeMessagesOfDeletedAccount(prisma, PURGED_USER, { attachmentRemover, manager }, undefined);

    const previews = emissions.filter((e) => e.event === 'conversation:updated');
    // Contrôle : la passe d'aperçu a bien tourné (sinon le témoin serait vide de sens).
    expect(previews.length).toBeGreaterThan(0);
    expect(previews.at(-1)?.payload.lastMessageId).toBe('peer-old');

    const servedPurgedIds = previews.map((e) => e.payload.lastMessageId).filter((id) => String(id).startsWith('purged-'));
    const servedText = JSON.stringify(previews.map((e) => e.payload));
    // La charge DOIT ne porter aucun contenu du compte purgé. Elle les porte :
    expect({ servedPurgedIds, leaksSecret2: servedText.includes('SECRET-2'), leaksSecret3: servedText.includes('SECRET-3') })
      .toEqual({ servedPurgedIds: [], leaksSecret2: false, leaksSecret3: false });
  });

  it('ATTAQUE 2 — le budget de rejeu est PAR PURGE : cinq comptes purgés au même balayage remplissent la file d’un destinataire', async () => {
    const accounts = ['111111111111111111111111', '222222222222222222222222', '333333333333333333333333', '444444444444444444444444', '555555555555555555555555'];
    const rows = accounts.flatMap((user, u) =>
      Array.from({ length: 120 }, (_, i) => row({ id: `m-${u}-${i}`, senderId: `part-${u}`, content: 'x', createdAt: at(1) })),
    );
    const { prisma } = simulatedDb(rows, Object.fromEntries(accounts.map((user, u) => [user, [`part-${u}`]])));
    const { manager } = recordingManager();

    const replayBudget = createOfflineReplayBudget();
    for (const user of accounts) {
      await anonymizeMessagesOfDeletedAccount(prisma, user, { attachmentRemover, manager, replayBudget }, undefined);
    }

    const queuedForThisConversation = manager.enqueueOfflineMessageMutation.mock.calls
      .filter(([params]) => (params as { conversationId: string }).conversationId === CONV).length;
    // Le doc-comment promet « au plus un cinquième de sa file » par destinataire.
    expect(queuedForThisConversation).toBeLessThanOrEqual(DELIVERY_QUEUE_MAX_PER_USER / 5);
  });

  it('ATTAQUE 3 — coût : une passe d’aperçu et un recompte de pastille PAR MESSAGE, pour une seule conversation', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => row({ id: `p-${i}`, senderId: 'part-purged', content: 'x', createdAt: at(i % 59) }));
    const { prisma } = simulatedDb(rows, { [PURGED_USER]: ['part-purged'] });
    const { emissions, manager } = recordingManager();

    await anonymizeMessagesOfDeletedAccount(prisma, PURGED_USER, { attachmentRemover, manager }, undefined);

    const previews = emissions.filter((e) => e.event === 'conversation:updated').length;
    const unread = manager.emitUnreadCountsToRecipients.mock.calls.length;
    // Une conversation touchée : une ligne de liste et une pastille à recalculer, pas 300.
    expect({ previews, unread }).toEqual({ previews: 2, unread: 1 });
  });
});
