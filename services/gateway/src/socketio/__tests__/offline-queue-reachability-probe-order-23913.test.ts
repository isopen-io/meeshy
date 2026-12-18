/**
 * #23913 — la file hors ligne n'interroge la joignabilité d'un compte qu'APRÈS
 * l'avoir admise : `has` d'abord, `get` seulement ensuite.
 *
 * Ce n'est pas un idiome de style, c'est le contrat de `ReachabilityView`, et
 * `offlineParticipantQueue.ts` le porte écrit sur place depuis #16687 :
 *
 * > Un appelant peut passer une carte dont `get` n'est pas appelable pour une
 * > clé absente, et le court-circuit est ce qui le garantit — hisser le `get`
 * > au-dessus du `has` a cassé le scellement au repos de toute la file le temps
 * > d'une révision.
 *
 * Il a été cassé une SECONDE fois par #23892, qui a hissé le `get` dans un
 * `const` quatre lignes sous ce commentaire — une factorisation raisonnable
 * (un `get` au lieu de deux), et c'est pourquoi elle se rejouera.
 *
 * Ce qui l'a attrapé les deux fois est un ACCIDENT : le double de
 * `atRestDeliveryQueue.test.ts` construisait son `connectedUsers` en `Set`, qui
 * n'a pas de `.get`. #23911 l'aligne sur la `Map` de production — la bonne
 * réparation pour ce double — et le contrat se retrouve gardé par RIEN.
 *
 * D'où ce témoin, qui le garde en le NOMMANT plutôt qu'en l'effleurant : une
 * vue dont `get` JETTE pour toute clé que `has` refuse. Un `Set` prouvait la
 * règle par ricochet ; un `get` qui jette la prouve par construction, et
 * aucune réparation de double ne peut la désarmer sans supprimer ce fichier.
 *
 * Ce que le témoin ne prouve PAS, et qui est écrit pour ne pas se relire comme
 * une garde complète : l'inversion est LATENTE en production. Les deux
 * fournisseurs de `connectedUsers` (`MeeshySocketIOHandler` → `getReachability`,
 * et son relais de `ready-listener`) rendent la `Map` du manager, dont `get`
 * est appelable pour n'importe quelle clé. Ce qui est gardé ici est le
 * CONTRAT du type, sur le seul chemin du dépôt où une entrée perdue l'est
 * DURABLEMENT : rien ne rejoue ce qui n'a jamais été écrit.
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  enqueueForOfflineParticipants,
  type OfflineParticipantQueueParams,
  type ReachabilityView,
} from '../offlineParticipantQueue';

const CONV = '507f1f77bcf86cd799439011';
const MSG = '507f1f77bcf86cd799439022';

/**
 * La vue qui EXERCE le contrat : `get` n'est licite que pour une clé que `has`
 * admet. Toute autre lecture JETTE — c'est la forme la plus stricte qu'un
 * appelant puisse légitimement passer, et donc celle qui fait tomber l'ordre
 * inverse sans ambiguïté sur la cause.
 */
const strictReachability = (connected: ReadonlyMap<string, { readonly leftConversations?: ReadonlySet<string> }>): {
  view: ReachabilityView;
  gets: string[];
} => {
  const gets: string[] = [];
  return {
    gets,
    view: {
      has: (key: string) => connected.has(key),
      get: (key: string) => {
        gets.push(key);
        if (!connected.has(key)) {
          throw new TypeError(
            `ReachabilityView.get appelé pour « ${key} », que has() refuse : le court-circuit a sauté (#23913)`,
          );
        }
        return connected.get(key);
      },
    },
  };
};

const queueWorld = (view: ReachabilityView) => {
  const calls: unknown[][] = [];
  return {
    calls,
    deps: {
      deliveryQueue: { enqueue: jest.fn(async (...args: unknown[]) => { calls.push(args); }) },
      prisma: {
        participant: { findMany: jest.fn(async () => [{ id: 'p-1', userId: 'u-1' }]) },
      } as never,
      connectedUsers: view,
    },
  };
};

describe('#23913 — la joignabilité se lit APRÈS l’admission, jamais avant', () => {
  it('un compte ABSENT de la vue s’enfile, sans que sa joignabilité soit lue', async () => {
    const { view, gets } = strictReachability(new Map());
    const { calls, deps } = queueWorld(view);

    await enqueueForOfflineParticipants(deps, {
      conversationId: CONV,
      messageId: MSG,
      eventType: 'new',
      payload: { id: MSG },
    } as OfflineParticipantQueueParams);

    // L'assertion qui PORTE la règle : la lecture n'a pas eu lieu. Sans elle,
    // le témoin ne dirait que « ça n'a pas jeté » — vrai de n'importe quelle
    // vue permissive, donc vrai du défaut dès que le double est une `Map`.
    expect(gets).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('un compte PRÉSENT voit bien sa joignabilité lue, et n’est pas enfilé', async () => {
    const { view, gets } = strictReachability(new Map([['u-1', {}]]));
    const { calls, deps } = queueWorld(view);

    await enqueueForOfflineParticipants(deps, {
      conversationId: CONV,
      messageId: MSG,
      eventType: 'new',
      payload: { id: MSG },
    } as OfflineParticipantQueueParams);

    // Le contre-témoin : sans lui, retirer le `get` ENTIER passerait au vert
    // sur le premier, et la file cesserait de voir les départs de salon (#23892).
    expect(gets).toEqual(['u-1']);
    expect(calls).toEqual([]);
  });
});
