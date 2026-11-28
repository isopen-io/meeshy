/**
 * #20825 — l'instantané de reconnexion ne pousse pas un compteur qu'il n'a pas
 * calculé.
 *
 * `_emitUnreadCountsSnapshot` est le pire des cinq émetteurs de
 * `conversation:unread-updated` numériquement : il porte TOUTES les
 * conversations du lecteur, et `getUnreadCountsForUser` fail-open — son `catch`
 * englobant, son repli PAR CONVERSATION et une participation non résoluble
 * rendaient tous trois `0`. Un accroc Mongo effaçait donc le compteur ET le
 * pont de beaucoup de lignes d'un coup, à chaque bascule réseau, retour
 * d'arrière-plan ou déploiement — l'incident exact que les cycles 62-63 ont été
 * écrits pour fermer, rentré par la couche du COMPTEUR au lieu de celle du
 * PONT.
 *
 * ─── Pourquoi ce témoin vit dans SON fichier ─────────────────────────────────
 *
 * `MeeshySocketIOManager.test.ts` est le harnais du manager, et il est au
 * PLAFOND du cliquet de taille des suites (#4531) : le dépôt interdit d'ajouter
 * à un fichier hors budget. Le précédent est #5263, qui a sorti les `jest.mock`
 * du harnais de parité dans `helpers/message-new-parity-mocks.ts` pour la même
 * raison — c'est ce helper que ce fichier réutilise, plutôt que d'en recopier
 * une version partielle (un double partiel ne se signale qu'au moment où le
 * module grandit).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// L'import des doubles doit rester TEXTUELLEMENT avant celui du manager, sans
// quoi le manager importerait les VRAIS modules — même contrainte que
// `message-new-producer-parity.test.ts`, et pour la même raison.
import './helpers/message-new-parity-mocks';

import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeTranslationService, makePrisma } from './helpers/message-new-parity-fixtures';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { UNREAD_COUNT_UNAVAILABLE } from '../../services/unreadCountOutcome';

const MEASURED = 'conv-measured';
const UNMEASURED = 'conv-unmeasured';

describe("#20825 — l'instantané de reconnexion se tait sur ce qu'il n'a pas mesuré", () => {
  let manager: MeeshySocketIOManager;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrisma();
    manager = new MeeshySocketIOManager({} as never, prisma as never, makeTranslationService() as never);
    await manager.initialize();
  });

  function socketDouble() {
    return { emit: jest.fn() };
  }

  /**
   * La forme RÉELLE de l'échec : une carte RÉSOLUE, complète sur les clés
   * demandées, dont certaines portent l'aveu. Un `mockRejectedValue` serait une
   * forme que le vrai collaborateur ne produit pas — il fail-open.
   */
  function seedSnapshot(outcomes: Record<string, number | typeof UNREAD_COUNT_UNAVAILABLE>) {
    const ids = Object.keys(outcomes);
    (prisma.participant.findMany as jest.Mock).mockResolvedValue(
      ids.map((conversationId) => ({ conversationId }))
    );
    // `makePrisma()` du harnais de parité ne déclare que `conversation.findUnique` :
    // l'instantané lit `findMany` À PART, pour ne jamais passer par la relation
    // requise `participant.conversation` (une adhésion orpheline y faisait lever
    // Prisma et perdait l'instantané ENTIER — mesuré en prod le 2026-08-26).
    (prisma as { conversation: Record<string, unknown> }).conversation.findMany =
      jest.fn(async () => ids.map((id) => ({ id, lastMessageAt: null })));
    (manager as never as { readStatusService: { getUnreadCountsForUser: unknown } }).readStatusService.getUnreadCountsForUser =
      jest.fn(async () => new Map(Object.entries(outcomes)));
  }

  const snapshot = (socket: { emit: jest.Mock }) =>
    (manager as never as {
      _emitUnreadCountsSnapshot: (s: unknown, k: string, a: boolean) => Promise<void>;
    })._emitUnreadCountsSnapshot(socket, 'user-partial', false);

  it("sert la conversation MESURÉE et se tait sur celle qui ne l'est pas", async () => {
    seedSnapshot({ [MEASURED]: 4, [UNMEASURED]: UNREAD_COUNT_UNAVAILABLE });
    const socket = socketDouble();

    await snapshot(socket);

    expect(socket.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
      expect.objectContaining({ conversationId: MEASURED, unreadCount: 4 })
    );
    // Ni compteur, ni `bridge: null` : l'aveu ne voyage pas, il se tait. Un
    // `bridge: null` serait l'ORDRE d'effacement du cycle 63, donné sur la foi
    // d'une panne.
    expect(socket.emit).not.toHaveBeenCalledWith(
      SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
      expect.objectContaining({ conversationId: UNMEASURED })
    );
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });

  it('se tait entièrement quand AUCUN compteur du lecteur n\'a été mesuré', async () => {
    seedSnapshot({ [MEASURED]: UNREAD_COUNT_UNAVAILABLE, [UNMEASURED]: UNREAD_COUNT_UNAVAILABLE });
    const socket = socketDouble();

    await snapshot(socket);

    expect(socket.emit).not.toHaveBeenCalled();
  });

  // Le zéro MESURÉ, lui, part avec son `bridge: null` : « j'ai calculé, il n'y
  // en a pas » (contrat gelé §3.2). C'est ce témoin qui empêche le correctif de
  // devenir « ne jamais rien dire d'un zéro » — un pont périmé survivrait alors
  // à la lecture complète de sa conversation.
  it('sert un zéro MESURÉ, et affirme qu\'il n\'a pas de pont', async () => {
    seedSnapshot({ [MEASURED]: 0 });
    const socket = socketDouble();

    await snapshot(socket);

    expect(socket.emit).toHaveBeenCalledWith(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED, {
      conversationId: MEASURED,
      unreadCount: 0,
      bridge: null,
    });
  });
});
