/**
 * #23831 — la clé de la porte de déduplication d'un accusé de LECTURE nomme le
 * PÉRIMÈTRE que l'écriture vise, pas seulement le dernier message en base.
 *
 * Suite SÉPARÉE, et pas un ajout à `MessageReadStatusService.test.ts` : ce
 * fichier est hors budget (5 105 lignes, dette gelée par
 * `gateway-test-file-size-budget.test.ts`), et la règle du dépôt est « ajouter à
 * un fichier déjà hors budget est interdit ».
 *
 * ## Ce que ces témoins gardent
 *
 * La porte rend `0` AVANT toute écriture quand deux appels retombent sur la
 * même clé dans sa fenêtre de 2 s. Sa clé est donc la définition de « c'est le
 * même travail » — et elle nommait le dernier message EN BASE pendant que
 * l'écriture visait la frontière RAPPORTÉE (`caughtUpId ?? messageId`).
 *
 * ## Pourquoi ces témoins ne pouvaient pas exister dans les suites voisines
 *
 * Les sept harnais de ce service vident `recentActionCache` dans leur
 * `beforeEach` : aucun `it` n'y joue DEUX appels sur la même conversation,
 * c'est-à-dire la seule forme où la clé peut mentir. Et le seul `describe`
 * dédié à la clé — « dedup key reflects the resolved latest message » — garde
 * la dimension du dernier MESSAGE, sur des appels SANS argument : la dimension
 * de la FRONTIÈRE lui est orthogonale.
 *
 * Le cache N'EST donc PAS vidé entre les deux appels d'un même témoin ici —
 * c'est le sujet.
 *
 * @jest-environment node
 */

import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { readDedupKey, receivedDedupKey } from '../../../services/messaging/readStatusDedupKey';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({
    markConversationNotificationsAsRead: jest.fn().mockResolvedValue(0)
  }))
}));

const mockPrisma: any = {
  conversationReadCursor: {
    findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn(),
    update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn()
  },
  messageStatusEntry: {
    findUnique: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), upsert: jest.fn(),
    update: jest.fn(), createMany: jest.fn(), updateMany: jest.fn(), count: jest.fn(), deleteMany: jest.fn()
  },
  attachmentStatusEntry: {
    findUnique: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), upsert: jest.fn(), count: jest.fn()
  },
  message: {
    count: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn()
  },
  userPreference: { findMany: jest.fn() },
  userPreferences: { findMany: jest.fn() },
  messageAttachment: { findUnique: jest.fn(), update: jest.fn() },
  participant: { count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn() },
  $transaction: jest.fn().mockImplementation(async (cb: (tx: any) => Promise<any>) => cb(mockPrisma))
};

jest.mock('@meeshy/shared/prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma)
}));

const PARTICIPANT_ID = '507f1f77bcf86cd799439011';
const CONVERSATION_ID = '507f1f77bcf86cd799439012';
const OTHER_CONVERSATION_ID = '507f1f77bcf86cd799439013';

/** La frontière calculée AVANT la coupure réseau, rejouée depuis la file hors ligne. */
const FRONTIER_OLD = '507f1f77bcf86cd799439105';
/** La frontière courante, calculée pendant que le fil est visible. */
const FRONTIER_NEW = '507f1f77bcf86cd799439140';
/** Ce que la base a de plus récent : INCHANGÉ entre les deux accusés. */
const LATEST_IN_DB = '507f1f77bcf86cd799439199';
/** Une frontière d'une AUTRE conversation : refusée fail-closed par le service. */
const FRONTIER_FOREIGN = '507f1f77bcf86cd799439777';

const CREATED_AT: Readonly<Record<string, Date>> = {
  [FRONTIER_OLD]: new Date('2025-01-01T00:00:00Z'),
  [FRONTIER_NEW]: new Date('2025-01-02T00:00:00Z'),
  [LATEST_IN_DB]: new Date('2025-01-03T00:00:00Z'),
  [FRONTIER_FOREIGN]: new Date('2025-01-02T12:00:00Z'),
};

/** Les `data` des avances de curseur de LECTURE, dans l'ordre. */
const readAdvances = (): readonly string[] =>
  (mockPrisma.conversationReadCursor.updateMany.mock.calls as readonly any[][])
    .map(([args]) => args?.data?.lastReadMessageId)
    .filter((id: unknown): id is string => typeof id === 'string');

describe('#23831 — le périmètre d’un accusé entre dans sa clé de déduplication', () => {
  let service: MessageReadStatusService;

  beforeEach(() => {
    jest.clearAllMocks();
    (MessageReadStatusService as any).recentActionCache.clear();
    clearPrivacyPreferencesCache();
    console.log = jest.fn();
    console.error = jest.fn();
    console.warn = jest.fn();
    console.info = jest.fn();

    // Le dernier message EN BASE ne bouge pas d'un accusé à l'autre : c'est la
    // précondition du défaut, et la seule dimension que la clé portait.
    mockPrisma.message.findFirst.mockResolvedValue({
      id: LATEST_IN_DB,
      createdAt: CREATED_AT[LATEST_IN_DB],
    });
    // Le double LIT son argument : un double qui rend une valeur constante
    // quelle que soit la clé demandée ne pourrait pas distinguer deux
    // frontières, donc ne pourrait pas faire tomber ces témoins.
    mockPrisma.message.findUnique.mockImplementation(async ({ where }: any) => ({
      conversationId: where?.id === FRONTIER_FOREIGN ? OTHER_CONVERSATION_ID : CONVERSATION_ID,
      createdAt: CREATED_AT[where?.id as string] ?? CREATED_AT[LATEST_IN_DB],
    }));

    mockPrisma.conversationReadCursor.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.conversationReadCursor.findUnique.mockResolvedValue({
      lastReadAt: new Date('2024-12-01T00:00:00Z'),
    });
    mockPrisma.message.findMany.mockResolvedValue([]);
    mockPrisma.messageStatusEntry.findMany.mockResolvedValue([]);
    mockPrisma.messageStatusEntry.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.messageStatusEntry.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.attachmentStatusEntry.findUnique.mockResolvedValue(null);
    mockPrisma.attachmentStatusEntry.findMany.mockResolvedValue([]);
    mockPrisma.userPreference.findMany.mockResolvedValue([]);
    mockPrisma.userPreferences.findMany.mockResolvedValue([]);

    service = new MessageReadStatusService(mockPrisma as any);
  });

  describe('le service, deux accusés dans la MÊME fenêtre de 2 s', () => {
    // LE DÉFAUT. Reconnexion : la file hors ligne du web rejoue l'accusé en
    // attente (frontière ancienne), et dans la même seconde le fil visible
    // poste la frontière courante. Même conversation, même dernier message en
    // base ⇒ même clé ⇒ le second était jeté, le curseur restait sur la
    // frontière ANCIENNE, et `conversation:unread-updated` remesurait l'arriéré
    // en faisant REMONTER la pastille sur l'appareil qui venait de lire.
    it('deux FRONTIÈRES différentes sont deux travaux : le curseur atteint la seconde', async () => {
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_OLD,
      });
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_NEW,
      });

      expect(readAdvances()).toEqual([FRONTIER_OLD, FRONTIER_NEW]);
    });

    // NON-RÉGRESSION — la porte existe pour une raison : une rafale au même
    // périmètre reste un seul travail. Si ce témoin tombe, la clé est devenue
    // si fine qu'elle ne déduplique plus rien.
    it('la MÊME frontière rejouée reste dédupliquée', async () => {
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_NEW,
      });
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_NEW,
      });

      expect(readAdvances()).toEqual([FRONTIER_NEW]);
    });

    // NON-RÉGRESSION — le comportement d'AVANT ce lot pour les appelants qui ne
    // nomment aucune frontière (`MessagingService`, la remise automatique).
    it('deux accusés SANS frontière restent dédupliqués', async () => {
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID);
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID);

      expect(readAdvances()).toEqual([LATEST_IN_DB]);
    });

    // Une frontière ÉTRANGÈRE est refusée fail-closed (`:1205`) SANS que la
    // porte relâche sa clé — seul le `catch` le fait. Tant que la clé ne portait
    // que le dernier message, ce refus EMPOISONNAIT l'accusé légitime suivant
    // pendant toute la fenêtre. Inatteignable depuis `/receipts`, qui
    // pré-valide l'appartenance : piège armé, pas panne mesurée — et il se
    // ferme par la même clé, sans second mécanisme.
    it('une frontière ÉTRANGÈRE refusée n’empoisonne pas l’accusé légitime qui la suit', async () => {
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_FOREIGN,
      });
      await service.markMessagesAsRead(PARTICIPANT_ID, CONVERSATION_ID, undefined, {
        caughtUpToMessageId: FRONTIER_NEW,
      });

      expect(readAdvances()).toEqual([FRONTIER_NEW]);
    });
  });

  describe('le composeur de clés, site unique des deux moitiés', () => {
    const base = {
      participantId: PARTICIPANT_ID,
      conversationId: CONVERSATION_ID,
      latestMessageId: LATEST_IN_DB,
    } as const;

    it('deux frontières distinctes rendent deux clés distinctes', () => {
      expect(readDedupKey({ ...base, caughtUpToMessageId: FRONTIER_OLD })).not.toEqual(
        readDedupKey({ ...base, caughtUpToMessageId: FRONTIER_NEW })
      );
    });

    it('une frontière absente nomme la FENÊTRE entière, et pas la même clé qu’une frontière posée', () => {
      expect(readDedupKey(base)).toEqual(`${PARTICIPANT_ID}:${CONVERSATION_ID}:read:${LATEST_IN_DB}:window`);
      expect(readDedupKey(base)).not.toEqual(readDedupKey({ ...base, caughtUpToMessageId: FRONTIER_NEW }));
    });

    // La clé est BORNÉE quelle que soit l'entrée : la porte s'exécute avant
    // toute lecture de base, donc avant que l'id rapporté soit validé.
    it('une frontière de taille arbitraire ne fait pas enfler la clé', () => {
      const forged = 'x'.repeat(100_000);
      expect(readDedupKey({ ...base, caughtUpToMessageId: forged }).length).toBeLessThan(120);
    });

    // NON-RÉGRESSION de la JUMELLE : son périmètre est l'ensemble livré, il ne
    // dépend pas de l'ordre, et une liste nommée ne se confond pas avec la
    // fenêtre entière (#18614).
    it('la moitié REÇU garde son périmètre, insensible à l’ordre de la liste', () => {
      const a = receivedDedupKey({ ...base, messageIds: [FRONTIER_OLD, FRONTIER_NEW] });
      const b = receivedDedupKey({ ...base, messageIds: [FRONTIER_NEW, FRONTIER_OLD] });
      expect(a).toEqual(b);
      expect(a).not.toEqual(receivedDedupKey(base));
      expect(receivedDedupKey(base)).toEqual(`${PARTICIPANT_ID}:${CONVERSATION_ID}:received:${LATEST_IN_DB}:window`);
    });

    // Les deux moitiés ne se confondent JAMAIS, même à périmètre vide : c'est
    // ce que le segment `kind` garantit, et il est posé par le composeur
    // partagé, pas par ses appelants.
    it('les deux moitiés ne partagent aucune clé', () => {
      expect(readDedupKey(base)).not.toEqual(receivedDedupKey(base));
    });
  });
});
