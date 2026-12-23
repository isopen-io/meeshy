import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { broadcastMessageMutation } from '../broadcastMessageMutation';

import { matchesMongoWhere, type MongoDocument } from '../../__tests__/helpers/mongo-where';
import { NO_SEALED_QUOTE } from '../quotedEphemeralAudience';
type Emitted = { room: string | string[]; event: string; payload: any; excepted?: string[] };

/**
 * « Cette émission ATTEINT-elle cette room ? » — et non « la nomme-t-elle »,
 * qui est la question que `room === …` posait et qui cesse d'être la bonne dès
 * que la branche de room adresse PLUSIEURS rooms (#20824).
 *
 * Les deux conditions sont nécessaires, et c'est le témoin de la citation
 * SCELLÉE qui l'a montré : la diffusion commune NOMME désormais la room
 * personnelle du lecteur échu — elle fait partie de l'audience — et l'en
 * RETIRE par `except`. Un prédicat qui ne lirait que les adresses compterait
 * ce lecteur deux fois (la commune et sa variante scellée) et manquerait la
 * propriété que le témoin garde : il ne reçoit QUE la scellée.
 *
 * Même forme que le prédicat du fichier frère (`…historyFloor.test.ts` :
 * `rooms.includes(room) && !excepts.includes(room)`).
 */
const reaches = (emitted: Emitted, room: string): boolean => {
  const named = Array.isArray(emitted.room) ? emitted.room.includes(room) : emitted.room === room;
  return named && !(emitted.excepted ?? []).includes(room);
};

function makeManager(
  sink: Emitted[],
  overrides: Partial<{ getIO: any; enqueue: any; emitUnread: any }> = {}
) {
  const enqueue = overrides.enqueue ?? jest.fn(async (_params: any) => {});
  const emitUnread = overrides.emitUnread ?? jest.fn(async (_params: any) => {});
  const getIO =
    overrides.getIO ??
    (() => ({
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => {
          sink.push({ room, event, payload });
        },
      }),
    }));
  return {
    getIO,
    enqueueOfflineMessageMutation: enqueue,
    emitUnreadCountsToRecipients: emitUnread,
  } as any;
}

const ECRIT_LE = new Date('2026-08-01T00:00:00Z');

/**
 * Le double ÉVALUE le `where` (`matchesMongoWhere`), il ne rend plus une liste
 * fixe. C'est ce que le programme réel fait, et la différence est portante
 * depuis que l'édition passe par le plancher d'historique : la requête des
 * lecteurs TARDIFS (`joinedAt > createdAt OR historyVisibleFrom > createdAt`)
 * doit pouvoir ne rien rendre, sans quoi chaque participant est tenu pour
 * suspect et l'audience se restreint dans tous les témoins de ce fichier.
 *
 * Un double partiel ne se signale qu'au moment où le module grandit — c'est
 * arrivé ici, et la réparation est de COMPLÉTER le double, jamais d'affaiblir
 * la production.
 */
function makePrisma() {
  const participant: MongoDocument = {
    id: 'participant-B',
    userId: 'user-B',
    conversationId: 'conv-1',
    isActive: true,
    role: 'member',
    // AVANT le message : ce participant n'est pas un lecteur tardif, donc la
    // loi rend `{ kind: 'room' }` et rien ne change pour les témoins d'ici.
    joinedAt: new Date('2026-07-01T00:00:00Z'),
    shareLinkId: null,
    historyVisibleFrom: null,
    permissions: null,
    anonymousSession: null,
    user: { role: 'USER' },
  };
  return {
    userMessageDeletion: { findMany: async () => [] },
    userConversationPreferences: { findMany: async () => [] },
    participant: {
      findMany: jest.fn(async (args: any) =>
        [participant].filter((row) => matchesMongoWhere(row, args?.where ?? {})),
      ),
    },
    conversationShareLink: { findMany: jest.fn(async () => []) },
    message: {
      findUnique: jest.fn(async () => ({ createdAt: ECRIT_LE })),
      findFirst: jest.fn(async () => ({
        id: 'msg-latest',
        content: 'latest',
        senderId: 'participant-A',
        createdAt: ECRIT_LE,
        metadata: null,
      })),
    },
  } as any;
}

const base = {
  conversationId: 'conv-1',
  actorUserId: 'user-A',
  messageId: 'msg-1',
};

describe('broadcastMessageMutation', () => {
  it('reaches all three audiences: conversation room, list-screen user rooms, offline queue', async () => {
    const emitted: Emitted[] = [];
    const enqueue = jest.fn(async (_params: any) => {});
    const payload = { id: 'msg-1', conversationId: 'conv-1', content: 'edited' };

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { enqueue }),
      ...base,
      eventType: 'edited',
      payload,
    });

    // (1) live room emit
    // #20824 — l'audience d'une ÉDITION rejoint celle de ses quatre jumelles
    // d'ids (#18556, #19943, #20007) : la room de conversation SUIVIE des rooms
    // personnelles des participants vivants, qu'un lecteur garde en quittant le
    // fil pour la liste. L'assertion portait `room: 'conversation:conv-1'`
    // seule ; elle est rouverte SCIEMMENT, l'élargissement étant le lot — même
    // forme et même raison que celle de `deleted` juste en dessous.
    expect(emitted).toContainEqual({
      room: ['conversation:conv-1', 'user:user-B'],
      event: SERVER_EVENTS.MESSAGE_EDITED,
      payload,
    });
    // (2) conversation-list preview refresh, on the participant's user room
    expect(emitted.some(
      (e) => reaches(e, 'user:user-B') && e.event === SERVER_EVENTS.CONVERSATION_UPDATED,
    )).toBe(true);
    // (3) offline replay — avec l'ADRESSE que l'émission (1) vient d'employer
    // (#23892). Elle est assertée ICI, dans le témoin qui vérifie les trois
    // audiences, parce que c'est le seul endroit où la déclaration et l'adresse
    // réelle se lisent à dix lignes l'une de l'autre : `['conversation:conv-1',
    // 'user:user-B']` PORTE la room personnelle, donc `participant-rooms` est
    // la déclaration juste, et un futur resserrement de (1) ferait tomber ce
    // témoin-ci avant de faire perdre des messages.
    expect(enqueue).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      actorUserId: 'user-A',
      eventType: 'edited',
      messageId: 'msg-1',
      payload,
      atRest: undefined,
      liveAudience: 'participant-rooms',
    });
  });

  it('maps a deletion to message:deleted and queues it under the deleted eventType', async () => {
    const emitted: Emitted[] = [];
    const enqueue = jest.fn(async (_params: any) => {});
    const payload = { messageId: 'msg-1', conversationId: 'conv-1' };

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { enqueue }),
      ...base,
      eventType: 'deleted',
      payload,
    });

    // #19943 — l'audience d'une suppression est celle de son jumeau `expired` :
    // la room de conversation SUIVIE des rooms personnelles des participants
    // vivants. L'assertion portait `room: 'conversation:conv-1'` seule ; elle
    // est rouverte SCIEMMENT, l'élargissement étant le lot.
    expect(emitted).toContainEqual({
      room: ['conversation:conv-1', 'user:user-B'],
      event: SERVER_EVENTS.MESSAGE_DELETED,
      payload,
    });
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'deleted' }));
  });

  it('does nothing when no manager is available', async () => {
    const prisma = makePrisma();

    await expect(
      broadcastMessageMutation({
        prisma,
        manager: null,
        ...base,
        eventType: 'edited',
        payload: {},
      }),
    ).resolves.toBeUndefined();

    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  // The mutation is already committed by the time this runs: a broadcast
  // failure must never turn a successful edit/delete into a 500. Each channel
  // is independent, so a failure in one must not cost the caller the others.
  it('still reaches the preview and the offline queue when the room emit throws', async () => {
    const emitted: Emitted[] = [];
    const enqueue = jest.fn(async (_params: any) => {});
    const onError = jest.fn();
    let firstCall = true;
    const getIO = () => ({
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => {
          if (firstCall) {
            firstCall = false;
            throw new Error('room emit exploded');
          }
          emitted.push({ room, event, payload });
        },
      }),
    });

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { getIO, enqueue }),
      ...base,
      eventType: 'edited',
      payload: {},
      onError,
    });

    expect(onError).toHaveBeenCalled();
    expect(emitted.some((e) => e.event === SERVER_EVENTS.CONVERSATION_UPDATED)).toBe(true);
    expect(enqueue).toHaveBeenCalled();
  });

  it('reports, but does not rethrow, an enqueue that throws synchronously', async () => {
    const emitted: Emitted[] = [];
    const onError = jest.fn();
    const enqueue = jest.fn((_params: any) => {
      throw new Error('no delivery queue wired');
    });

    await expect(
      broadcastMessageMutation({
        prisma: makePrisma(),
        manager: makeManager(emitted, { enqueue }),
        ...base,
        eventType: 'deleted',
        payload: {},
        onError,
      }),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalled();
    // The live emit happened before the failing channel — it is not lost.
    expect(emitted.some((e) => e.event === SERVER_EVENTS.MESSAGE_DELETED)).toBe(true);
  });

  /**
   * Le témoin au-dessus ne couvre que la moitié SYNCHRONE : un `enqueue` qui
   * `throw` avant de rendre sa promesse, ce que le `try/catch` attrape. Une
   * implémentation `async` qui REJETTE passe à côté — le `try/catch` ne voit
   * rien, la promesse est détachée par `void`, et Node 22
   * (`--unhandled-rejections=throw` par défaut) termine le process.
   *
   * `MessageMutationManager` est une interface STRUCTURELLE : tout ce qui porte
   * la méthode est un manager valide, donc « l'implémentation actuelle avale
   * ses erreurs » n'est pas une garantie que ce fichier possède. Le jumeau
   * `broadcastReactionMutation` la possède, lui, via
   * `Promise.resolve(...).catch(...)` sur l'appel identique — ce témoin est
   * l'exact miroir de cette garantie, du côté des messages.
   */
  it('reports, but does not abandon, an enqueue that rejects asynchronously', async () => {
    const emitted: Emitted[] = [];
    const onError = jest.fn();
    const enqueue = jest.fn(async (_params: any) => {
      throw new Error('redis unreachable');
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      await broadcastMessageMutation({
        prisma: makePrisma(),
        manager: makeManager(emitted, { enqueue }),
        ...base,
        eventType: 'deleted',
        payload: {},
        onError,
      });
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    expect(unhandled).toEqual([]);
    expect(onError).toHaveBeenCalled();
    // Le canal latéral a échoué ; l'émission live reste livrée.
    expect(emitted.some((e) => e.event === SERVER_EVENTS.MESSAGE_DELETED)).toBe(true);
  });
});

/**
 * La QUATRIÈME audience d'une suppression : la pastille de non-lus.
 *
 * Le cycle 89 a câblé le recalcul sur le transport WebSocket
 * (`MessageHandler.handleMessageDelete`), à côté de l'aperçu de liste. Les DEUX
 * transports REST de suppression — `DELETE /messages/:id` (Android) et
 * `DELETE /conversations/:id/messages/:id` (le SDK iOS) — passent tous deux par
 * ce broadcaster partagé, et n'y trouvaient rien : le lecteur voyait le message
 * disparaître pendant que sa pastille continuait de le compter, indéfiniment
 * (la liste web tourne en `staleTime: Infinity`).
 *
 * Le décompte lui-même était déjà juste — `measureUnreadCountsForParticipants`
 * filtre `deletedAt: null` — il ne manquait que de le REDEMANDER.
 *
 * L'exclusion porte sur l'AUTEUR (`authorId`), jamais sur l'acteur : un
 * modérateur qui supprime le message d'un autre est lui-même un destinataire à
 * rafraîchir. C'est la règle du § « La pastille de non-lus » de
 * `src/socketio/README.md`, et le contraire de la file hors ligne, qui exclut
 * bien l'acteur.
 *
 * `authorId` est REQUIS par le type sur `eventType: 'deleted'` : un sixième
 * transport de suppression ne peut pas rouvrir la brèche en silence.
 */
describe('broadcastMessageMutation — la pastille de non-lus d\'une suppression', () => {
  it('repousse les non-lus, en excluant l\'AUTEUR et non l\'acteur', async () => {
    const emitted: Emitted[] = [];
    const emitUnread = jest.fn(async (_params: any) => {});

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { emitUnread }),
      ...base,
      eventType: 'deleted',
      authorId: 'participant-author',
      payload: { messageId: 'msg-1', conversationId: 'conv-1' },
    });

    expect(emitUnread).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      senderId: 'participant-author',
      about: 'msg-1',
    });
  });

  it('ne touche pas la pastille pour une ÉDITION — le compte n\'a pas bougé', async () => {
    const emitted: Emitted[] = [];
    const emitUnread = jest.fn(async (_params: any) => {});

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { emitUnread }),
      ...base,
      eventType: 'edited',
      payload: {},
    });

    expect(emitUnread).not.toHaveBeenCalled();
  });

  it('reste best-effort : une pastille qui échoue ne coûte ni la room, ni la file', async () => {
    const emitted: Emitted[] = [];
    const enqueue = jest.fn(async (_params: any) => {});
    const onError = jest.fn();
    const emitUnread = jest.fn(async (_params: any) => {
      throw new Error('unread service down');
    });

    await expect(
      broadcastMessageMutation({
        prisma: makePrisma(),
        manager: makeManager(emitted, { enqueue, emitUnread, }),
        ...base,
        eventType: 'deleted',
        authorId: 'participant-author',
        payload: { messageId: 'msg-1', conversationId: 'conv-1' },
        onError,
      }),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalled();
    expect(emitted.some((e) => e.event === SERVER_EVENTS.MESSAGE_DELETED)).toBe(true);
    expect(enqueue).toHaveBeenCalled();
  });

  it('tolère un manager sans la méthode (double de test partiel)', async () => {
    const emitted: Emitted[] = [];
    const manager = makeManager(emitted);
    delete (manager as Record<string, unknown>).emitUnreadCountsToRecipients;

    await expect(
      broadcastMessageMutation({
        prisma: makePrisma(),
        manager,
        ...base,
        eventType: 'deleted',
        authorId: 'participant-author',
        payload: {},
        onError: jest.fn(),
      }),
    ).resolves.toBeUndefined();
  });
});

describe('broadcastMessageMutation — message:edited d’une réponse dont la citation est échue pour un lecteur (#8562)', () => {
  const CONSUMED = new Date('2026-09-29T09:00:00.000Z');
  const payload = {
    id: 'msg-1',
    conversationId: 'conv-1',
    content: 'réponse éditée',
    replyTo: { id: 'flame-1', content: 'le code du coffre est 4271', attachments: [{ id: 'a1' }] },
  };
  const sealed = new Map([['user-B', CONSUMED]]);

  const exceptingManager = (emitted: Array<Emitted & { excepted: string[] }>, enqueue: any) =>
    makeManager(emitted, {
      enqueue,
      getIO: () => ({
        to: (room: string) => {
          const target = (excepted: string[]) => ({
            except: (rooms: string[]) => target([...excepted, ...rooms]),
            emit: (event: string, p: unknown) => {
              emitted.push({ room, event, payload: p, excepted });
            },
          });
          return target([]);
        },
      }),
    });

  it('la room sans le lecteur échu, et lui seul reçoit la citation SCELLÉE', async () => {
    const emitted: Array<Emitted & { excepted: string[] }> = [];
    const enqueue = jest.fn(async (_params: any) => {});

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: exceptingManager(emitted, enqueue),
      ...base,
      eventType: 'edited',
      payload: payload as any,
      sealedQuoteAudience: { ...NO_SEALED_QUOTE, deaths: sealed },
    });

    const edited = emitted.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED);
    const toRoom = edited.find((e) => reaches(e, 'conversation:conv-1'));
    expect(toRoom?.excepted).toEqual(['user:user-B']);
    expect(toRoom?.payload.replyTo.content).toBe('le code du coffre est 4271');
    const toB = edited.filter((e) => reaches(e, 'user:user-B'));
    expect(toB).toHaveLength(1);
    expect(toB[0].payload.replyTo).toMatchObject({ content: '', deletedAt: CONSUMED, attachments: [] });
    // #8630 — la réponse meurt avec ce qu'elle cite, pour B : l'édition ne la ressuscite pas.
    expect(toB[0].payload.content).toBe('');
    expect(toB[0].payload.expiresAt).toEqual(CONSUMED);
    expect(toRoom?.payload.content).toBe('réponse éditée');

    const resolve = (enqueue.mock.calls[0][0] as any).resolvePayloadForReader;
    expect(resolve('user-B').replyTo.content).toBe('');
    expect(resolve('user-C').replyTo.content).toBe('le code du coffre est 4271');
  });

  it('#26082 — citation réservée à l’auteur : ni la room, ni la file ; un éphémère échu garde aussi son échéance', async () => {
    const emitted: Array<Emitted & { excepted: string[] }> = [];
    const enqueue = jest.fn(async (_params: any) => {});

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: exceptingManager(emitted, enqueue),
      ...base,
      eventType: 'edited',
      payload: payload as any,
      sealedQuoteAudience: { ...NO_SEALED_QUOTE, deaths: sealed, authorOnly: new Set(['user-A']) },
    });

    const edited = emitted.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED);
    const toRoom = edited.find((e) => reaches(e, 'conversation:conv-1'));
    expect(toRoom?.payload.content).toBe('réponse éditée');
    expect(toRoom?.payload.replyTo).toBeUndefined();
    const only = (room: string) => edited.filter((e) => e !== toRoom && reaches(e, room)).map((e) => e.payload);
    expect(only('user:user-A')[0].replyTo.content).toBe('le code du coffre est 4271');
    expect(only('user:user-B')[0]).toMatchObject({ content: '', expiresAt: CONSUMED });
    expect(only('user:user-B')[0].replyTo).toBeUndefined();

    const resolve = (enqueue.mock.calls[0][0] as any).resolvePayloadForReader;
    expect(resolve('user-C')).toMatchObject({ content: 'réponse éditée' });
    expect(resolve('user-C').replyTo).toBeUndefined();
    expect(resolve('user-B')).toMatchObject({ content: '', expiresAt: CONSUMED });
  });

  it('une cible qui ne sait pas exclure scelle pour TOUS — jamais le texte au lecteur échu', async () => {
    const emitted: Emitted[] = [];

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted),
      ...base,
      eventType: 'edited',
      payload: payload as any,
      sealedQuoteAudience: { ...NO_SEALED_QUOTE, deaths: sealed },
    });

    const edited = emitted.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED);
    expect(edited).toHaveLength(1);
    expect(JSON.stringify(edited[0].payload)).not.toContain('4271');
  });
});

/**
 * #16689 — l'HYGIÈNE DE CHAMP de la charge diffusée, pas son audience.
 *
 * `clientMessageId` est l'id OPTIMISTE de l'auteur. Les quatre chemins d'ENVOI
 * le retirent déjà de la charge des pairs (`stripClientMessageId`), avec leur
 * raison écrite à `routes/links/messages.ts:85` : « un rejeu portant le
 * `clientMessageId` de l'auteur ferait fuiter son espace d'ids optimistes dans
 * celui d'un autre utilisateur ».
 *
 * Les trois transports REST d'ÉDITION étalent la ligne Prisma BRUTE
 * (`...withServedEditAttribution(updatedMessage, …)`), donc TOUS les scalaires,
 * `clientMessageId` compris. Et le type ne pouvait pas le voir :
 * `MessageEditedMutationPayload` déclare le NOYAU étroit, mais le contrôle des
 * propriétés excédentaires est invisible à travers un SPREAD (§ CLAUDE.md,
 * cycle 106) — ce que ces témoins reproduisent en passant une VARIABLE, comme
 * la production, et non un littéral frais.
 *
 * Le piège est armé côté web : `realtime-apply.ts:244-246` pose comme INVARIANT
 * qu'un écho de pair ne porte jamais de cid — « sa présence PROUVE que cet écho
 * est le nôtre ». Un pair prend donc l'édition d'un autre pour la confirmation
 * de son propre envoi optimiste.
 */
describe('broadcastMessageMutation — hygiène de champ (#16689)', () => {
  const authored = {
    id: 'msg-1',
    conversationId: 'conv-1',
    senderId: 'user-A',
    content: 'édité',
    messageType: 'text',
    createdAt: new Date('2026-11-07T10:00:00Z'),
    clientMessageId: 'cid-de-l-auteur',
  };

  it("ne diffuse PAS le clientMessageId de l'auteur à la room", async () => {
    const emitted: Emitted[] = [];

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted),
      ...base,
      eventType: 'edited',
      payload: authored as any,
    });

    const toRoom = emitted.find(
      (e) => e.event === SERVER_EVENTS.MESSAGE_EDITED && reaches(e, 'conversation:conv-1')
    );
    expect(toRoom).toBeDefined();
    expect(toRoom!.payload).not.toHaveProperty('clientMessageId');
    // Et la charge n'est pas TRONQUÉE pour autant : le reste du noyau survit.
    expect(toRoom!.payload).toMatchObject({
      id: 'msg-1',
      conversationId: 'conv-1',
      senderId: 'user-A',
      content: 'édité',
      messageType: 'text',
    });
  });

  it("ne PERSISTE PAS le clientMessageId de l'auteur dans la file hors ligne", async () => {
    const emitted: Emitted[] = [];
    const enqueue = jest.fn(async (_params: any) => {});

    await broadcastMessageMutation({
      prisma: makePrisma(),
      manager: makeManager(emitted, { enqueue }),
      ...base,
      eventType: 'edited',
      payload: authored as any,
    });

    expect(enqueue).toHaveBeenCalledTimes(1);
    const queued = (enqueue.mock.calls[0][0] as any).payload;
    expect(queued).not.toHaveProperty('clientMessageId');
    expect(queued).toMatchObject({ id: 'msg-1', content: 'édité' });
  });
});
