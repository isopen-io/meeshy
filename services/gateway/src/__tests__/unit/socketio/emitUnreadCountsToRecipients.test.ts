/**
 * `emitUnreadCountsToRecipients` — ce que TOUT message committé doit à ses
 * DESTINATAIRES : la pastille de non-lus, quel que soit le tuyau d'arrivée.
 *
 * @jest-environment node
 */

import { PARTICIPATION_VIVANTE } from '../../../routes/conversations/utils/access-control';
import { describe, it, expect, jest } from '@jest/globals';

import { emitUnreadCountsToRecipients } from '../../../socketio/emitUnreadCountsToRecipients';
import { UNREAD_COUNT_UNAVAILABLE } from '../../../services/unreadCountOutcome';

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
 * Le double rend UNE ENTRÉE PAR DESTINATAIRE DEMANDÉ, parce que c'est le
 * contrat du vrai service (#20825) : « un compteur par plancher soumis, ou
 * l'aveu qu'il n'a pas été calculé ». `counts` surcharge les destinataires
 * nommés ; les autres sont des zéros MESURÉS.
 *
 * Il rendait auparavant la carte de `counts` NUE, et l'éventail lisait
 * `?? 0` — un zéro FABRIQUÉ PAR LE DOUBLE. Deux témoins de ce fichier
 * reposaient dessus sans pouvoir dire d'où venait leur zéro.
 */
function makeReadStatusService(counts: Record<string, number> = {}) {
  return {
    getUnreadCountsForParticipants: jest.fn<any>(
      async (participants: ReadonlyArray<{ id: string }>) =>
        new Map(participants.map((p) => [p.id, counts[p.id] ?? 0]))
    ),
  };
}

/** Un compteur qui n'a PAS été mesuré pour ce destinataire — l'aveu, pas un zéro. */
function makeReadStatusServiceUnableTo(unmeasured: readonly string[]) {
  return {
    getUnreadCountsForParticipants: jest.fn<any>(
      async (participants: ReadonlyArray<{ id: string }>) =>
        new Map(
          participants.map((p) => [p.id, unmeasured.includes(p.id) ? UNREAD_COUNT_UNAVAILABLE : 0])
        )
    ),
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

  // Un destinataire dont le compteur vaut zéro est un participant à JOUR : sa
  // pastille doit tomber, et ne rien émettre lui laisserait son ancienne
  // valeur — exactement le mensonge que ce push corrige.
  //
  // #20825 — ce témoin disait « absent de la table des compteurs ⇒ zéro », et
  // ne pouvait donc PAS dire d'où venait son zéro : le double rendait une
  // carte vide, l'éventail lisait `?? 0`, et la même absence couvrait « à
  // jour » et « on n'a pas pu compter ». Il nomme maintenant un zéro MESURÉ ;
  // son jumeau ci-dessous couvre l'autre provenance.
  it('émet zéro pour un destinataire dont le compteur est MESURÉ à zéro', async () => {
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

  // L'autre provenance du même zéro, et elle ne se dit pas pareil : rien ne
  // part. Un destinataire ABSENT de la carte relève du même verdict — le
  // contrat du compteur est de rendre une entrée par clé demandée, donc une
  // clé manquante est une anomalie, jamais un fait (#20825).
  it("ne pousse RIEN pour un destinataire dont le compteur n'a pas été mesuré", async () => {
    const { io, emit } = makeIO();

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      readStatusService: makeReadStatusServiceUnableTo([PEER_PART_ID]),
      conversationId: CONV_ID,
      senderId: SENDER_PART_ID,
    });

    expect(emit).not.toHaveBeenCalled();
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

    expect(readStatusService.getUnreadCountsForParticipants).not.toHaveBeenCalled();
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

    expect(readStatusService.getUnreadCountsForParticipants).toHaveBeenCalledWith(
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

  it("n'appelle pas le constructeur de pont pour un destinataire à zéro non-lu", async () => {
    const { io, emit } = makeIO();
    const bridgeService = makeBridgeService(new Map());

    await emitUnreadCountsToRecipients({
      io,
      prisma: makePrisma([sender(), peer()]) as any,
      // Un zéro MESURÉ (#20825) : c'est ce qui rend `bridge: null` légitime —
      // « j'ai calculé, il n'y en a pas ». Un compteur non mesuré ne dirait
      // rien du tout, et le témoin voisin le prouve.
      readStatusService: makeReadStatusService({ [PEER_PART_ID]: 0 }),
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
          getUnreadCountsForParticipants: jest.fn<any>().mockRejectedValue(boom),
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
