/**
 * `emitUnreadCountsToRecipients` — ce que TOUT message committé doit à ses
 * DESTINATAIRES : la pastille de non-lus, quel que soit le tuyau d'arrivée.
 *
 * @jest-environment node
 */

import { PARTICIPATION_VIVANTE } from '../../../routes/conversations/utils/access-control';
import { describe, it, expect, jest } from '@jest/globals';

import { emitUnreadCountsToRecipients } from '../../../socketio/emitUnreadCountsToRecipients';

const CONV_ID = '507f1f77bcf86cd799439022';
const SENDER_PART_ID = '507f1f77bcf86cd799439031';
const SENDER_USER_ID = '507f1f77bcf86cd799439041';
const PEER_PART_ID = '507f1f77bcf86cd799439032';
const PEER_USER_ID = '507f1f77bcf86cd799439042';
const ANON_PART_ID = '507f1f77bcf86cd799439033';

type Participant = { id: string; userId: string | null; joinedAt: Date | null };

function makeIO() {
  const emit = jest.fn<any>();
  const to = jest.fn<any>(() => ({ emit }));
  return { io: { to }, to, emit };
}

function makePrisma(participants: Participant[]) {
  return {
    participant: { findMany: jest.fn<any>().mockResolvedValue(participants) },
  };
}

/**
 * Le collaborateur qui a COMPTÉ (#20825) — `complete: true`.
 *
 * Le double rend la MESURE, pas la projection d'affichage : c'est la forme que
 * le fan-out demande depuis que « zéro compté » et « zéro de repli » doivent
 * se distinguer. Un double qui rendrait la carte nue décrirait un autre
 * programme que celui qu'on livre.
 */
function makeReadStatusService(counts: Record<string, number> = {}) {
  return {
    measureUnreadCountsForParticipants: jest
      .fn<any>()
      .mockResolvedValue({
        counts: new Map(Object.entries(counts)),
        complete: true,
        // `unproven` fait partie de la forme, pas de la décoration (#20873) :
        // l'émetteur lit cette moitié du verdict, et un double qui l'omet
        // décrit un collaborateur que les fabriques ne peuvent pas produire.
        unproven: new Set<string>(),
      }),
  };
}

/**
 * Le collaborateur qui n'a RIEN PROUVÉ (#20825), dans sa forme RÉELLE.
 *
 * Elle ne REJETTE pas — c'est le point. Les deux couches de comptage
 * fail-open vers une carte de zéros aux mêmes clés (`unreadCountsCore` et
 * l'orchestrateur du service), donc la production voit une promesse RÉSOLUE
 * avec des zéros plausibles. Le seul témoin best-effort de ce chemin posait un
 * `mockRejectedValue`, une forme que le vrai collaborateur ne peut pas
 * produire : sous un rejet le `try` englobant abandonne et rien ne part
 * (sûr), si bien que la forme qui FAIT le mal n'était jamais exercée.
 */
function makeUnprovenReadStatusService(fallback: Record<string, number> = {}) {
  return {
    // La forme RÉELLE du `catch` de l'axe : il NOMME chaque participant qu'on
    // lui a demandé (#20873). Un `unproven` VIDE avec `complete: false` dirait
    // « quelque chose est faux, mais rien n'est faux » — l'invariant que
    // `MeasuredUnreadCounts` déclare, et que les fabriques tiennent.
    measureUnreadCountsForParticipants: jest.fn<any>(async (recipients: Participant[]) => ({
      counts: new Map(Object.entries(fallback)),
      complete: false,
      unproven: new Set(recipients.map((r) => r.id)),
    })),
  };
}

/**
 * Le verdict PARTIEL, celui que la lecture du masquage personnel produit
 * (#20873) : elle ne concerne que les porteurs de COMPTE, donc sa panne ne
 * prouve rien d'eux et ne dit RIEN des invités de lien de partage.
 */
function makePartlyProvenReadStatusService(
  counts: Record<string, number>,
  unproven: readonly string[]
) {
  return {
    measureUnreadCountsForParticipants: jest.fn<any>().mockResolvedValue({
      counts: new Map(Object.entries(counts)),
      complete: false,
      unproven: new Set(unproven),
    }),
  };
}

function sender(overrides: Partial<Participant> = {}): Participant {
  return { id: SENDER_PART_ID, userId: SENDER_USER_ID, joinedAt: null, ...overrides };
}

function peer(overrides: Partial<Participant> = {}): Participant {
  return { id: PEER_PART_ID, userId: PEER_USER_ID, joinedAt: null, ...overrides };
}

describe('emitUnreadCountsToRecipients — la pastille', () => {
  it('émet le compteur de chaque destinataire dans sa room personnelle', async () => {
    const { io, to, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 7 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(to).toHaveBeenCalledWith(`user:${PEER_USER_ID}`);
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 7,
    });
  });

  // Un participant absent de la Map n'est pas « inconnu » : c'est un participant
  // à jour, dont le compteur vaut zéro. Ne rien émettre laisserait sa pastille
  // afficher son ancienne valeur — exactement le mensonge que ce push corrige.
  // #20825 — ce témoin ne gèle plus le défaut : il NOMME l'origine du zéro.
  // Absent de la carte d'une passe COMPLÈTE, c'est un participant à jour, et le
  // serveur l'affirme. Le même zéro rendu par une passe tombée ne dit rien, et
  // son témoin est dans « rien n'est prouvé » plus bas.
  it('émet zéro pour un destinataire absent de la table des compteurs d\'une passe COMPLÈTE', async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService(),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 0,
    });
  });
});

describe('emitUnreadCountsToRecipients — exclusion de l\'expéditeur', () => {
  // `senderId` est un `Participant.id` sur les transports REST/ZMQ et lien.
  it('n\'émet rien vers l\'auteur identifié par son id de participant', async () => {
    const { io, to } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 1 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(to).not.toHaveBeenCalledWith(`user:${SENDER_USER_ID}`);
    expect(to).toHaveBeenCalledTimes(1);
  });

  // ...et un `User.id` sur le transport WS. Un seul des deux prédicats couvre
  // un seul des deux transports : l'auteur recevrait sinon la pastille de son
  // PROPRE message, que le décompte n'inclut d'ailleurs pas — un « 0 » poussé
  // à l'auteur écrase la pastille légitime de ses messages non lus antérieurs.
  it('n\'émet rien vers l\'auteur identifié par son id d\'utilisateur', async () => {
    const { io, to } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 1 }),
      conversationId: CONV_ID,
      senderId: SENDER_USER_ID,
    });

    expect(to).not.toHaveBeenCalledWith(`user:${SENDER_USER_ID}`);
    expect(to).toHaveBeenCalledTimes(1);
  });

  it('ne demande aucun compteur quand l\'auteur est le seul participant actif', async () => {
    const { io, to } = makeIO();
    const readStatusService = makeReadStatusService();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender()]) as any,
      readStatusService,
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(readStatusService.measureUnreadCountsForParticipants).not.toHaveBeenCalled();
    expect(to).not.toHaveBeenCalled();
  });

  /**
   * #16691 — la prémisse du témoin précédent (« ne fait rien sans auteur —
   * aucun destinataire n'est déductible ») était FAUSSE dans le sens qui
   * compte : sans auteur, aucun destinataire n'est à RETIRER. L'ensemble
   * correct est « tous les participants vivants », jamais ∅ — le gate ne
   * protégeait rien, il VIDAIT l'audience.
   *
   * Un message d'agent ou système arrivé par le chemin REST/ZMQ sans
   * `senderId` dans l'objet JS déclenchait `message:new`, l'enfilage hors
   * ligne ET `conversation:updated` — mais `conversation:unread-updated` ne
   * partait pour PERSONNE, et la liste web (`staleTime: Infinity` sur ce
   * cache) gardait la pastille précédente jusqu'à une relecture complète.
   *
   * #3614 avait retiré exactement ce gate de l'enfilage hors ligne et l'avait
   * laissé sur la pastille : un lot ferme une classe dans SA langue.
   */
  it('sans auteur, la pastille part à TOUS les participants vivants', async () => {
    const { io, to, emit } = makeIO();
    const prisma = makePrisma([sender(), peer()]);

    await emitUnreadCountsToRecipients({
      io,
      prisma: prisma as any,
      readStatusService: makeReadStatusService({ [SENDER_PART_ID]: 2, [PEER_PART_ID]: 5 }),
      conversationId: CONV_ID,
      senderId: null,
    });

    expect(prisma.participant.findMany).toHaveBeenCalled();
    expect(to).toHaveBeenCalledWith(`user:${SENDER_USER_ID}`);
    expect(to).toHaveBeenCalledWith(`user:${PEER_USER_ID}`);
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 5,
    });
  });

  /**
   * Le piège voisin, et c'est celui qu'un retrait NAÏF du gate aurait armé :
   * l'exclusion s'écrit `p.userId !== senderId`. Avec `senderId` nul, un
   * participant ANONYME (`userId: null`) satisfait `p.userId === senderId` et
   * se ferait exclure — soit exactement la population des liens de partage,
   * silencieusement privée de pastille par le correctif censé la servir.
   *
   * L'exclusion ne tourne donc pas du tout quand il n'y a pas d'auteur.
   */
  it('sans auteur, un participant ANONYME reste destinataire', async () => {
    const { io, to, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([{ id: ANON_PART_ID, userId: null, joinedAt: null }]) as any,
      readStatusService: makeReadStatusService({ [ANON_PART_ID]: 3 }),
      conversationId: CONV_ID,
      senderId: null,
    });

    expect(to).toHaveBeenCalledWith(`user:${ANON_PART_ID}`);
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 3,
    });
  });

  it('sans io, il n\'y a rien pour émettre — le gate qui RESTE', async () => {
    const prisma = makePrisma([sender(), peer()]);

    await emitUnreadCountsToRecipients({
      io: null as any,
      prisma: prisma as any,
      readStatusService: makeReadStatusService(),
      conversationId: CONV_ID,
      senderId: null,
    });

    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });
});

describe('emitUnreadCountsToRecipients — participants anonymes', () => {
  // Une conversation ouverte par lien de partage est peuplée de participants
  // SANS `User.id`. Sans ce repli, la population même de ce transport ne
  // recevrait jamais de pastille.
  it('adresse un participant sans compte par son id de participant', async () => {
    const { io, to, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), { id: ANON_PART_ID, userId: null, joinedAt: null }]) as any,
      readStatusService: makeReadStatusService({ [ANON_PART_ID]: 3 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(to).toHaveBeenCalledWith(`user:${ANON_PART_ID}`);
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 3,
    });
  });
});

describe('emitUnreadCountsToRecipients — source des participants', () => {
  /**
   * #16690 — la pastille s'adresse à l'appartenance VIVANTE, par la même
   * constante que les portes d'accès (`PARTICIPATION_VIVANTE`) : une ligne
   * `isActive: true, bannedAt ≠ null` existe en base, et sa room `user:<id>`
   * est rejointe inconditionnellement.
   *
   * **Ce témoin assert la REQUÊTE, et c'est sa limite** : il ne peut pas voir
   * ce que la clause FAIT, et c'est précisément sous cette forme que le défaut
   * a vécu — l'assertion portait sur `isActive: true` et passait au vert sur
   * une audience qui servait un banni. L'effet est gardé chez son voisin, par
   * un double qui ÉVALUE le `where`
   * (`socketio/__tests__/living-participation-audience.test.ts`). Celui-ci
   * garde ce que l'autre ne voit pas : la PROJECTION, qu'aucun témoin d'effet
   * ne peut attester (une audience dont le `select` ne ramène pas `id` n'ignore
   * pas la room de repli, elle ne la lit jamais).
   */
  it('lit les participants à l’appartenance VIVANTE de la conversation', async () => {
    const { io } = makeIO();
    const prisma = makePrisma([sender(), peer()]);

    await emitUnreadCountsToRecipients({
      io,
      prisma: prisma as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 1 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(prisma.participant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { conversationId: CONV_ID, ...PARTICIPATION_VIVANTE },
        select: { id: true, userId: true, joinedAt: true },
      })
    );
  });

  // Le manager et `MessageHandler` chargent déjà cette liste pour
  // `conversation:updated` et la file hors ligne. Une requête de plus tomberait
  // sur le chemin le plus chaud du service, à chaque message.
  it('réutilise la liste préchargée sans relire la base', async () => {
    const { io, to } = makeIO();
    const prisma = makePrisma([]);

    await emitUnreadCountsToRecipients({
      io,
      prisma: prisma as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 2 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      participants: [sender(), peer()],
    });

    expect(prisma.participant.findMany).not.toHaveBeenCalled();
    expect(to).toHaveBeenCalledWith(`user:${PEER_USER_ID}`);
  });

  // Le curseur de comptage retombe sur `joinedAt` quand le participant n'a
  // jamais lu : le tronquer ferait compter tout l'historique d'avant son
  // arrivée comme non lu.
  it('transmet le joinedAt de chaque destinataire au calcul du compteur', async () => {
    const { io } = makeIO();
    const joinedAt = new Date('2026-01-01T00:00:00.000Z');
    const readStatusService = makeReadStatusService({ [PEER_PART_ID]: 1 });

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer({ joinedAt })]) as any,
      readStatusService,
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(readStatusService.measureUnreadCountsForParticipants).toHaveBeenCalledWith(
      [expect.objectContaining({ id: PEER_PART_ID, joinedAt })],
      CONV_ID
    );
  });
});

describe('emitUnreadCountsToRecipients — le pont ✦ par destinataire (G-123)', () => {
  function makeBridgeService(map: Map<string, { bridge: unknown; lastReadAt?: Date }>) {
    return { buildBridgeDataForViewers: jest.fn<any>().mockResolvedValue(map) };
  }

  it('enrichit le payload du destinataire dont le service rend un pont', async () => {
    const { io, emit } = makeIO();
    const bridge = {
      kind: 'fallback',
      unreadCount: 3,
      suggestedMode: 'focal',
      data: { authors: ['Bob'], extraAuthorCount: 0, messageCount: 3 },
    };
    const bridgeService = makeBridgeService(new Map([[PEER_USER_ID, { bridge }]]));

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 3 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService,
    });

    // UNE conversation, le LOT des destinataires : le pont reste calculé par
    // lecteur, mais il n'est plus demandé lecteur par lecteur (REV-5/B2).
    expect(bridgeService.buildBridgeDataForViewers).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      viewers: [{ viewerId: PEER_USER_ID, unreadCount: 3 }],
    });
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 3,
      bridge,
    });
  });

  it("n'appelle pas le constructeur de pont pour un destinataire à zéro non-lu MESURÉ", async () => {
    const { io, emit } = makeIO();
    const bridgeService = makeBridgeService(new Map());

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      // Aucune entrée ⇒ 0, mais d'une passe COMPLÈTE (#20825) : le zéro est un
      // FAIT. Le même objet avec `complete: false` doit se taire, et c'est
      // l'autre témoin.
      readStatusService: makeReadStatusService(),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService,
    });

    expect(bridgeService.buildBridgeDataForViewers).not.toHaveBeenCalled();
    // Ne PAS appeler la passe n'est pas ne rien savoir : un compteur nul n'a
    // pas de pont, contrat gelé §3.2. Le serveur l'affirme (cycle 63).
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 0,
      bridge: null,
    });
  });

  it('reste exactement { conversationId, unreadCount } sans bridgeService — comportement historique intact', async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 5 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 5,
    });
  });

  it("n'ajoute pas bridge, et n'empêche pas l'émission du compteur, quand le pont échoue", async () => {
    const { io, emit } = makeIO();
    const onError = jest.fn();
    const bridgeService = {
      buildBridgeDataForViewers: jest.fn<any>().mockRejectedValue(new Error('bridge down')),
    };

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 2 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService,
      onError,
    });

    expect(onError).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 2,
    });
  });

  // Un pont par lecteur, jamais partagé — mais UN SEUL appel pour tout
  // l'événement : c'est ce couple (par lecteur, en un lot) que REV-5/B2
  // exige. Un lecteur absent de la map rendue n'a rien à annoncer et repart
  // avec son compteur nu.
  it('demande les ponts de TOUS les destinataires en UN appel, et les rend distincts', async () => {
    const { io, emit } = makeIO();
    const bridgeForPeer = { kind: 'fallback', unreadCount: 1, suggestedMode: 'focal', data: { authors: [], extraAuthorCount: 0, messageCount: 1 } };
    const buildBridgeDataForViewers = jest
      .fn<any>()
      .mockResolvedValue(new Map([[PEER_USER_ID, { bridge: bridgeForPeer }]]));

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer(), { id: ANON_PART_ID, userId: null, joinedAt: null }]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 1, [ANON_PART_ID]: 1 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService: { buildBridgeDataForViewers },
    });

    expect(buildBridgeDataForViewers).toHaveBeenCalledTimes(1);
    expect(buildBridgeDataForViewers).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      viewers: [
        { viewerId: PEER_USER_ID, unreadCount: 1 },
        { viewerId: ANON_PART_ID, unreadCount: 1 },
      ],
    });
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', { conversationId: CONV_ID, unreadCount: 1, bridge: bridgeForPeer });
    // L'invité est absent de la map RENDUE par une passe qui a bien tourné :
    // « il n'y en a pas », donc `null` explicite — jamais le silence.
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', { conversationId: CONV_ID, unreadCount: 1, bridge: null });
  });
});

describe('emitUnreadCountsToRecipients — best-effort', () => {
  it('ne rejette pas quand le calcul des compteurs échoue, et signale l\'erreur', async () => {
    const { io } = makeIO();
    const boom = new Error('cursors unavailable');
    const onError = jest.fn();

    await expect(
      emitUnreadCountsToRecipients({
        io,
        prisma: makePrisma([sender(), peer()]) as any,
        readStatusService: {
          // Un REJET existe (la projection d'affichage n'avale pas tout : un
          // `throw` hors des deux `catch` remonte), et ce témoin le garde. Ce
          // qu'il ne prouve PAS, et qu'il faut écrire : la forme DOMINANTE de
          // l'échec est une promesse RÉSOLUE à des zéros, exercée par
          // « rien n'est prouvé » (#20825).
          measureUnreadCountsForParticipants: jest.fn<any>().mockRejectedValue(boom),
        },
        conversationId: CONV_ID,
        senderId: SENDER_PART_ID,
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledWith(boom);
  });

  it('ne rejette pas quand la lecture des participants échoue', async () => {
    const { io } = makeIO();
    const onError = jest.fn();

    await expect(
      emitUnreadCountsToRecipients({
        io,
        prisma: { participant: { findMany: jest.fn<any>().mockRejectedValue(new Error('db down')) } } as any,
        readStatusService: makeReadStatusService(),
        conversationId: CONV_ID,
        senderId: SENDER_PART_ID,
        onError,
      })
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalled();
  });

  // Le manager expose `getIO()` qui rend `null` tant que Socket.IO n'est pas
  // démarré : un envoi REST pendant le boot ne doit pas devenir un 500.
  it('ne rejette pas sans serveur Socket.IO, et n\'interroge pas la base', async () => {
    const prisma = makePrisma([sender(), peer()]);

    await expect(
      emitUnreadCountsToRecipients({
        io: null,
        prisma: prisma as any,
        readStatusService: makeReadStatusService(),
        conversationId: CONV_ID,
        senderId: SENDER_PART_ID,
      })
    ).resolves.toBeUndefined();

    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });
});


/**
 * #20825 — un compteur FAIL-OPEN n'est pas une vérité.
 *
 * `conversation:unread-updated` est le SEUL signal vivant qui bouge la
 * pastille, et les deux clients le recopient autoritairement : iOS écrit
 * `userState.unreadCount` puis `recomputeTotalUnread()` (la pastille d'icône
 * d'app descend avec), le web patche la ligne ET efface la surcharge
 * optimiste. Pousser le repli de zéros d'une lecture tombée affirme donc
 * « j'ai calculé : tu n'as rien de non lu, et tu n'as aucun pont » — et rien
 * ne le répare, la liste web tournant en `staleTime: Infinity`.
 */
describe('emitUnreadCountsToRecipients — rien n\'est prouvé ⇒ rien ne part (#20825)', () => {
  it('ne pousse AUCUNE pastille quand la passe de comptage n\'a rien prouvé', async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      // La vraie forme : résolue, des zéros aux mêmes clés, aucun rejet.
      readStatusService: makeUnprovenReadStatusService({ [PEER_PART_ID]: 0 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).not.toHaveBeenCalled();
  });

  it('ne pousse pas non plus `bridge: null` — l\'effacement du pont rentrait par la couche du COMPTEUR', async () => {
    const { io, emit } = makeIO();
    const bridgeService = {
      buildBridgeDataForViewers: jest.fn<any>().mockResolvedValue(new Map()),
    };

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeUnprovenReadStatusService({ [PEER_PART_ID]: 0 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
      bridgeService,
    });

    // Le lot vide comptait pour « passe TOURNÉE » — vrai quand les zéros sont
    // mesurés, faux quand ils sont un repli. C'est par là que l'effacement
    // passait, sans qu'aucun témoin du contrat à trois états puisse le voir.
    expect(emit).not.toHaveBeenCalledWith(
      'conversation:unread-updated',
      expect.objectContaining({ bridge: null })
    );
    expect(bridgeService.buildBridgeDataForViewers).not.toHaveBeenCalled();
  });

  it('émet toujours pour une passe COMPLÈTE dont tous les compteurs sont nuls — le silence est réservé à l\'ignorance', async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 0 }),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 0,
    });
  });
});

/**
 * #20873 — LE GRAIN DU SILENCE.
 *
 * Le verdict porte `unproven`, et c'est la moitié qui décide ICI. Un émetteur
 * qui lit `complete` seul rend le grain inutile : la lecture du masquage
 * personnel ne concerne que les porteurs de compte, donc se taire pour tout le
 * monde retirerait sa pastille à toute la population des invités de lien de
 * partage pour une lecture qui ne la regardait pas.
 */
describe('emitUnreadCountsToRecipients — le silence est PAR DESTINATAIRE (#20873)', () => {
  const GUEST_PART_ID = ANON_PART_ID;

  it('tait le destinataire non prouvé et SERT l\'autre, dans la même passe', async () => {
    const { io, to, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer(), { id: GUEST_PART_ID, userId: null, joinedAt: null }]) as any,
      readStatusService: makePartlyProvenReadStatusService(
        { [PEER_PART_ID]: 4, [GUEST_PART_ID]: 2 },
        [PEER_PART_ID]
      ),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    // L'invité, que rien de tombé ne concernait, garde sa pastille exacte.
    expect(to).toHaveBeenCalledWith(`user:${GUEST_PART_ID}`);
    expect(emit).toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 2,
    });
    // Le porteur de compte, lui, n'est pas adressé du tout : ni compteur, ni
    // ordre d'effacement de pont.
    expect(to).not.toHaveBeenCalledWith(`user:${PEER_USER_ID}`);
    expect(emit).not.toHaveBeenCalledWith('conversation:unread-updated', {
      conversationId: CONV_ID,
      unreadCount: 4,
    });
  });

  it('ne pousse RIEN quand tous les destinataires sont non prouvés', async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makePartlyProvenReadStatusService({ [PEER_PART_ID]: 4 }, [PEER_PART_ID]),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).not.toHaveBeenCalled();
  });
});
