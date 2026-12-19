import { describe, it, expect, jest } from '@jest/globals';
import { wireCallEvents } from '../callEventsWiring';

/**
 * #20982 — ce que le manager HAND DOWN aux événements d'appel.
 *
 * Ce témoin vit dans un fichier NEUF, et c'est une décision de budget autant
 * que de lisibilité : `MeeshySocketIOManager.test.ts` (8 157 lignes) et
 * `CallEventsHandler.test.ts` (4 649) sont tous deux hors budget et gelés par
 * le cliquet des suites, qui interdit qu'ils remontent. Le lot y a donc fait
 * l'ajustement minimal — une arité — et la RAISON de ce cinquième argument se
 * vérifie ici, où elle a la place d'être écrite.
 *
 * Ce qui se garde :
 *
 *  1. le port du transport des réactions est SERVI, et par ses deux verbes —
 *     pas par un `expect.anything()`. C'est la différence entre « quelque chose
 *     est passé » et « ce qui est passé peut faire les trois audiences » ;
 *  2. les deux rappels projettent bien les cartes du manager — un
 *     `socketToUser` qui ne connaît pas la socket rend `undefined`, et un
 *     `connectedUsers` qui ne connaît pas l'utilisateur aussi. C'est la
 *     fail-closed de la porte anonyme de `setupCallEvents` (audit P1-20) : si
 *     le second rappel rendait un objet par défaut, un invité anonyme
 *     passerait pour un inscrit.
 *
 * @jest-environment node
 */

const harness = () => {
  const setupCallEvents = jest.fn();
  const reactionMutations = { getIO: () => null, enqueueOfflineReactionMutation: jest.fn(async () => {}) };
  const io = {} as never;
  wireCallEvents(
    {
      callEvents: { setupCallEvents } as never,
      io,
      socketToUser: new Map([['s-1', 'u-bob']]),
      connectedUsers: new Map([['u-bob', { id: 'u-bob', isAnonymous: true }]]),
      reactionMutations,
    },
    { id: 's-1' } as never
  );
  const [socket, servedIo, getUserId, getUserInfo, transport] = setupCallEvents.mock.calls[0] as [
    { id: string },
    unknown,
    (socketId: string) => string | undefined,
    (socketId: string) => { id: string; isAnonymous: boolean } | undefined,
    unknown,
  ];
  return { socket, servedIo, getUserId, getUserInfo, transport, io, reactionMutations };
};

describe('wireCallEvents — le câblage par socket des événements d’appel (#20982)', () => {
  it('sert la socket, l’io et le transport des TROIS audiences, par ses deux verbes', () => {
    const h = harness();
    expect(h.socket).toEqual({ id: 's-1' });
    expect(h.servedIo).toBe(h.io);
    expect(h.transport).toBe(h.reactionMutations);
    expect(h.transport).toMatchObject({ getIO: expect.any(Function), enqueueOfflineReactionMutation: expect.any(Function) });
  });

  it('projette les deux cartes du manager, et rend `undefined` plutôt qu’un défaut', () => {
    const h = harness();
    expect(h.getUserId('s-1')).toBe('u-bob');
    expect(h.getUserId('s-inconnue')).toBeUndefined();
    // La porte anonyme de `setupCallEvents` LIT `isAnonymous` : un objet par
    // défaut ici ferait passer un invité anonyme pour un inscrit.
    expect(h.getUserInfo('s-1')).toEqual({ id: 'u-bob', isAnonymous: true });
    expect(h.getUserInfo('s-inconnue')).toBeUndefined();
  });
});
