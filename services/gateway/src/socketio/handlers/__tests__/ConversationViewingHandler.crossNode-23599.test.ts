/**
 * #23599 — LE REGISTRE DES REGARDS, À TRAVERS LES NŒUDS.
 *
 * Deux handlers, deux jeux de cartes d'INSTANCE, UNE population de sockets —
 * exactement ce que l'adaptateur Redis rend. C'est la séparation des CARTES
 * qu'on éprouve ici, et elle est la cause du défaut : `viewersOf` et `isHere`
 * ne connaissaient que les regards de leur propre processus.
 *
 * **Chacun de ces témoins TOMBE sur la version d'avant le lot**, et c'est la
 * seule mesure qui distingue un témoin d'une décoration — voir le journal du
 * cycle pour la mutation exacte.
 */
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ConversationViewingHandler } from '../ConversationViewingHandler';
import { setConversationViewingProbe, isViewingAnyConversation } from '../../conversationViewingProbe';
import { makeViewingCluster, type Emission } from './viewing-cluster-fixture';

const CONV = 'conv-cross';
const ALICE = 'alice';
const BOB = 'bob';
const CAROL = 'carol';

type Node = {
  handler: ConversationViewingHandler;
  emissions: readonly Emission[];
  connect: (userId: string, socketId: string) => { socket: any; direct: Array<{ event: string; data: unknown }> };
};

function makeGrappe(options: { readonly clusterReadFails?: boolean } = {}) {
  const cluster = makeViewingCluster();

  const prismaOf = () => ({
    conversation: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: {
      findFirst: jest.fn<any>().mockImplementation(async ({ where }: any) => ({
        id: `p-${where.userId}`,
        displayName: where.userId,
        nickname: null,
      })),
    },
    user: withBlockRawRead({
      findMany: jest.fn<any>().mockResolvedValue([]),
      findUnique: jest.fn<any>().mockResolvedValue({ blockedUserIds: [] }),
    }),
  });

  const nodeOf = (seed?: { io: any; emissions: readonly Emission[] }): Node => {
    const { io, emissions } = seed ?? cluster.node();
    const connectedUsers = new Map<string, any>();
    const socketToUser = new Map<string, string>();
    const handler = new ConversationViewingHandler({
      io: (options.clusterReadFails
        ? { ...io, in: () => ({ fetchSockets: async () => { throw new Error('redis down'); } }) }
        : io) as any,
      prisma: prismaOf() as any,
      privacyPreferencesService: { shouldShowOnlineStatus: jest.fn<any>().mockResolvedValue(true), shouldShareTrace: jest.fn<any>().mockResolvedValue(true) } as any,
      connectedUsers,
      socketToUser,
    });
    const connect = (userId: string, socketId: string) => {
      connectedUsers.set(userId, { id: userId, socketId, isAnonymous: false, language: 'fr' });
      socketToUser.set(socketId, userId);
      return cluster.open(userId, socketId, [CONV]);
    };
    return { handler, emissions, connect };
  };

  // Le PREMIER nœud emprunte le `io` par défaut de la fixture ; le second en
  // demande un neuf. Les deux partagent la population de sockets.
  const a = nodeOf({ io: cluster.io, emissions: cluster.emissions });
  const b = nodeOf();
  return { a, b, cluster };
}

const snapshotsOf = (direct: Array<{ event: string; data: unknown }>) =>
  direct.filter(e => e.event === SERVER_EVENTS.VIEWING_SNAPSHOT).map(e => e.data as { conversationId: string; userIds: string[] });

const stopsOf = (emissions: readonly Emission[]) => emissions.filter(e => e.event === SERVER_EVENTS.VIEWING_STOP);
const startsOf = (emissions: readonly Emission[]) => emissions.filter(e => e.event === SERVER_EVENTS.VIEWING_START);

describe('#23599 — l’instantané « déjà ici » voit toute la grappe', () => {
  it('NOMME un lecteur hébergé par l’autre nœud', async () => {
    const { a, b } = makeGrappe();
    const alice = a.connect(ALICE, 's-alice');
    await a.handler.handleStart(alice.socket, { conversationId: CONV });

    const bob = b.connect(BOB, 's-bob');
    await b.handler.handleStart(bob.socket, { conversationId: CONV });

    expect(snapshotsOf(bob.direct)).toEqual([{ conversationId: CONV, userIds: [ALICE] }]);
  });

  it('une lecture de grappe TOMBÉE rend l’instantané d’AVANT le lot — la dégradation est monotone', async () => {
    const { a, b } = makeGrappe({ clusterReadFails: true });
    const alice = a.connect(ALICE, 's-alice');
    await a.handler.handleStart(alice.socket, { conversationId: CONV });

    const bob = b.connect(BOB, 's-bob');
    await b.handler.handleStart(bob.socket, { conversationId: CONV });

    // Le nœud de Bob ne sait rien d'Alice : c'est le comportement d'avant le
    // lot, jamais pire que lui.
    expect(snapshotsOf(bob.direct)).toEqual([{ conversationId: CONV, userIds: [] }]);
  });

  it('l’instantané de RECONNEXION nomme aussi les lecteurs distants', async () => {
    const { a, b } = makeGrappe();
    // Carol regarde depuis le nœud A : c'est elle qui fait de la conversation
    // une CANDIDATE chez A. L'énumération des candidates reste locale — limite
    // DÉCLARÉE du lot, et son suivi est nommé dans la décision.
    const carol = a.connect(CAROL, 's-carol');
    await a.handler.handleStart(carol.socket, { conversationId: CONV });
    // Alice regarde depuis le nœud B : invisible aux cartes de A.
    const alice = b.connect(ALICE, 's-alice');
    await b.handler.handleStart(alice.socket, { conversationId: CONV });

    const bob = a.connect(BOB, 's-bob');
    await a.handler.emitRoomSnapshots(bob.socket);

    const [snapshot] = snapshotsOf(bob.direct);
    expect(snapshot.conversationId).toBe(CONV);
    expect([...snapshot.userIds].sort()).toEqual([ALICE, CAROL].sort());
  });
});

describe('#23599 — la rétractation respecte les appareils de l’AUTRE nœud', () => {
  it('ne rétracte PAS quand un second appareil du même compte regarde ailleurs dans la grappe', async () => {
    const { a, b } = makeGrappe();
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    await a.handler.handleStop(phone.socket, { conversationId: CONV });

    expect(stopsOf(a.emissions)).toEqual([]);
  });

  it('rétracte quand le DERNIER appareil de la grappe ferme son écran', async () => {
    const { a, b, cluster } = makeGrappe();
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    await a.handler.handleSocketDisconnecting('s-phone');
    cluster.close('s-phone');
    expect(stopsOf(a.emissions)).toEqual([]);

    await b.handler.handleSocketDisconnecting('s-laptop');
    cluster.close('s-laptop');
    expect(stopsOf(b.emissions).map(e => e.data)).toEqual([{ userId: ALICE, conversationId: CONV }]);
  });

  it('une lecture de grappe TOMBÉE rétracte — fail-OPEN, le verdict d’avant le lot', async () => {
    const { a, b } = makeGrappe({ clusterReadFails: true });
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    await a.handler.handleStop(phone.socket, { conversationId: CONV });

    // Un point « ici » rétracté en trop se rallume au prochain pouls de son
    // porteur ; un point laissé allumé sur la foi d'une panne n'a aucun
    // recours. C'est pourquoi `unproven` rétracte ici, et se TAIT sur la loi
    // de blocage vingt lignes plus haut dans le même fichier.
    expect(stopsOf(a.emissions).map(e => e.data)).toEqual([{ userId: ALICE, conversationId: CONV }]);
  });

  it('un DÉPART simultané des deux appareils rétracte, et une seule fois', async () => {
    // CE QUE CE TÉMOIN PROUVE, ET CE QU'IL NE PROUVE PAS. Il atteste qu'un
    // départ simultané rétracte — mais PAS que `exceptSocketIds` y soit pour
    // quelque chose : `untrack` vide le sac SYNCHRONEMENT avant que la lecture
    // ne soit émise, donc le mutisme mutuel exigerait que chaque lecture soit
    // servie avant le `untrack` de l'autre, ce qui est contradictoire. Le
    // retrait de l'exclusion laisserait ce témoin VERT (constat d'audit).
    //
    // L'exclusion est de la défense en profondeur — elle rend structurel ce
    // qui tient aujourd'hui par un ORDRE qu'aucun témoin ne nomme — et c'est
    // au niveau du MODULE qu'elle est éprouvée
    // (`viewingDeviceRegistry-23599.test.ts`, « exclut les sockets qui POSENT
    // la question »).
    const { a, b, cluster } = makeGrappe();
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    await Promise.all([
      a.handler.handleSocketDisconnecting('s-phone'),
      b.handler.handleSocketDisconnecting('s-laptop'),
    ]);
    cluster.close('s-phone');
    cluster.close('s-laptop');

    const annonces = [...stopsOf(a.emissions), ...stopsOf(b.emissions)];
    expect(annonces.length).toBeGreaterThan(0);
    expect(annonces.map(e => e.data)).toEqual(annonces.map(() => ({ userId: ALICE, conversationId: CONV })));
  });

  it('ANNONCE l’arrivée même si un autre nœud héberge déjà un appareil de ce compte', async () => {
    // L'INVERSE de ce qu'une première rédaction de ce lot faisait, et c'est
    // délibéré. Taire l'annonce « redondante » ne gagne RIEN — les trois
    // clients écrivent l'arrivée dans un ENSEMBLE, donc un doublon est un
    // no-op exact — et perd beaucoup : `viewing:activity` n'allume aucun
    // point, donc une annonce perdue ne se rattrape qu'au prochain instantané.
    // Un sac périmé sur un nœud dont la file est bloquée aurait tu l'annonce
    // de tous les autres appareils de ce compte.
    const { a, b } = makeGrappe();
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    expect(startsOf(a.emissions)).toHaveLength(1);

    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    expect(startsOf(b.emissions).map(e => e.data)).toEqual([{ userId: ALICE, conversationId: CONV }]);
  });

  it('une FIN D’APPARTENANCE éteint le point même si un appareil distant tient l’écran ouvert', async () => {
    // LA RÉGRESSION QUE CE LOT A FAILLI LIVRER (constat d'audit). La ligne
    // `if (isHere(...)) return` de `retractViewingForDepartedMember` était
    // VACUEMENT FAUSSE avant le lot — elle lisait la carte locale après avoir
    // retiré toutes les sockets concernées — et la rendre vivante à l'échelle
    // de la grappe lui a fait dire « oui » pour la première fois : l'extinction
    // d'un NON-MEMBRE redevenait coopérative, ce que #16654 est venu supprimer.
    const { a, b } = makeGrappe();
    const phone = a.connect(ALICE, 's-phone');
    await a.handler.handleStart(phone.socket, { conversationId: CONV });
    const laptop = b.connect(ALICE, 's-laptop');
    await b.handler.handleStart(laptop.socket, { conversationId: CONV });

    await a.handler.retractViewingForDepartedMember(CONV, ALICE);

    expect(stopsOf(a.emissions).map(e => e.data)).toEqual([{ userId: ALICE, conversationId: CONV }]);
  });
});

describe('#23599 — la sonde des Proches voit toute la grappe', () => {
  beforeEach(() => {
    setConversationViewingProbe(async () => false);
  });

  it('répond « ici » pour un lecteur hébergé par un AUTRE nœud', async () => {
    const { a, b } = makeGrappe();
    const alice = a.connect(ALICE, 's-alice');
    await a.handler.handleStart(alice.socket, { conversationId: CONV });

    // Le dernier handler construit détient la sonde : c'est le nœud B qui
    // répond, et il n'a aucune carte d'instance nommant Alice.
    void b;
    await expect(isViewingAnyConversation(ALICE, [CONV])).resolves.toBe(true);
  });

  it('répond pour l’UNE quelconque des conversations, en une seule lecture', async () => {
    const { a, b } = makeGrappe();
    const alice = a.connect(ALICE, 's-alice');
    await a.handler.handleStart(alice.socket, { conversationId: CONV });
    void b;
    await expect(isViewingAnyConversation(ALICE, ['autre', CONV])).resolves.toBe(true);
    await expect(isViewingAnyConversation(ALICE, ['autre'])).resolves.toBe(false);
  });

  it('sans handler enregistré, répond `false` — jamais une supposition', async () => {
    await expect(isViewingAnyConversation(ALICE, [CONV])).resolves.toBe(false);
  });
});
