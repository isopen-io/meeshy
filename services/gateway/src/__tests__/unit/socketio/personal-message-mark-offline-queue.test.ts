/**
 * #16688 — un appareil resté hors ligne converge sur les MARQUES PERSONNELLES
 * du lecteur, même quand un AUTRE appareil du compte était connecté.
 *
 * Les trois familles — `message:starred`, `message:hidden-for-me`,
 * `message:restored-for-me` — sont diffusées sur la seule room `user:{id}`
 * pour que les AUTRES appareils du compte convergent : leurs deux modules
 * producteurs l'écrivent dans leur préambule, et les deux clients qui les
 * consomment (web et iOS) le disent dans le leur.
 *
 * Elles ne pouvaient PAS entrer dans la file de rejeu hors ligne, qui est le
 * seul rattrapage d'une absence : `enqueueForOfflineParticipants` décide de
 * l'audience par `connectedUsers.has(queueKey)`, la clé est le COMPTE, et
 * l'appareil qui pose la marque EST le compte. Le prédicat mesurait la présence
 * de l'ÉMETTEUR, jamais celle du destinataire.
 *
 * Les témoins portent sur l'EFFET — une entrée écrite dans la file, sous le
 * bon `eventType`, avec la bonne identité de dédup — jamais sur un statut HTTP.
 *
 * @jest-environment node
 */

import { describe, it, expect, afterEach, beforeEach } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  setSharedDeliveryQueue,
  getSharedPersonalMarkEnqueuer,
} from '../../../services/delivery-queue-registry';
import {
  enqueuePersonalVisibilityMark,
  enqueueStarMark,
  enqueueViewOnceOpenedMark,
} from '../../../socketio/enqueuePersonalMessageMark';
import {
  ACTOR_ADDRESSED_EVENT_TYPES,
  DRAINED_EVENT,
  PERSONAL_MARK_EVENT_TYPES,
  carriesMessageText,
  drainedEventName,
} from '../../../socketio/queuedEventContract';
import { announcesMessageArrival } from '../../../socketio/queuedMessageArrival';

const READER = '507f1f77bcf86cd799430001';
const CONV_A = '507f1f77bcf86cd799430011';
const CONV_B = '507f1f77bcf86cd799430012';
const MSG_1 = '507f1f77bcf86cd799430021';
const MSG_2 = '507f1f77bcf86cd799430022';
const MSG_3 = '507f1f77bcf86cd799430023';

type Written = { readonly userId: string; readonly entry: QueuedMessagePayload };

/**
 * Le double ENREGISTRE ce qu'on lui demande d'enfiler, et il déclare les DEUX
 * capacités du registre : un double réduit à `purgeMessage` rendrait
 * `getSharedPersonalMarkEnqueuer()` nul, donc tout témoin d'enfilage
 * trivialement vert — un double mentant par ce qu'il ne sait pas faire.
 */
const recordingQueue = (): Written[] => {
  const written: Written[] = [];
  setSharedDeliveryQueue({
    purgeMessage: async () => 0,
    enqueue: async (userId: string, entry: QueuedMessagePayload) => {
      written.push({ userId, entry });
    },
  });
  return written;
};

let written: Written[];
beforeEach(() => {
  written = recordingQueue();
});
afterEach(() => setSharedDeliveryQueue(undefined));

describe('les marques personnelles entrent dans la file de rejeu hors ligne (#16688)', () => {
  it('une étoile POSÉE est enfilée sous la clé du compte, avec son état absolu', async () => {
    await enqueueStarMark({
      userId: READER,
      state: { messageId: MSG_1, conversationId: CONV_A, starred: true, starredAt: '2026-11-08T10:00:00.000Z' },
    });

    expect(written).toHaveLength(1);
    expect(written[0].userId).toBe(READER);
    expect(written[0].entry.eventType).toBe('starred');
    expect(written[0].entry.messageId).toBe(MSG_1);
    expect(written[0].entry.conversationId).toBe(CONV_A);
    expect(written[0].entry.payload).toEqual({
      messageId: MSG_1,
      conversationId: CONV_A,
      starred: true,
      starredAt: '2026-11-08T10:00:00.000Z',
    });
  });

  it("l'étoile n'a PAS de dedupKey : la clé par défaut est `messageId`, donc un retrait SUPPLANTE la pose", async () => {
    await enqueueStarMark({
      userId: READER,
      state: { messageId: MSG_1, conversationId: CONV_A, starred: true, starredAt: '2026-11-08T10:00:00.000Z' },
    });
    await enqueueStarMark({
      userId: READER,
      state: { messageId: MSG_1, conversationId: CONV_A, starred: false, starredAt: null },
    });

    // La supplantation est l'affaire d'`ENQUEUE_DEDUP_LUA` ; ce que ce témoin
    // garde est la condition qui la rend possible — même identité de dédup et
    // même `eventType` pour les deux transitions du MÊME message.
    expect(written.map((w) => w.entry.dedupKey)).toEqual([undefined, undefined]);
    expect(new Set(written.map((w) => w.entry.messageId))).toEqual(new Set([MSG_1]));
    expect(new Set(written.map((w) => w.entry.eventType))).toEqual(new Set(['starred']));
  });

  it('un masquage GROUPE par conversation — jamais une entrée par message', async () => {
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [
        { messageId: MSG_1, conversationId: CONV_A },
        { messageId: MSG_2, conversationId: CONV_A },
        { messageId: MSG_3, conversationId: CONV_B },
      ],
      at: '2026-11-08T10:00:00.000Z',
    });

    expect(written).toHaveLength(2);
    const byConversation = new Map(written.map((w) => [w.entry.conversationId, w.entry]));
    expect([...byConversation.keys()].sort()).toEqual([CONV_A, CONV_B].sort());
    expect(byConversation.get(CONV_A)?.payload).toEqual({
      userId: READER,
      messages: [
        { messageId: MSG_1, conversationId: CONV_A },
        { messageId: MSG_2, conversationId: CONV_A },
      ],
      hiddenAt: '2026-11-08T10:00:00.000Z',
    });
    expect(byConversation.get(CONV_B)?.payload).toEqual({
      userId: READER,
      messages: [{ messageId: MSG_3, conversationId: CONV_B }],
      hiddenAt: '2026-11-08T10:00:00.000Z',
    });
  });

  it('la dedupKey d’un lot nomme le LOT : deux lots qui se recouvrent ne se supplantent pas', async () => {
    const at = '2026-11-08T10:00:00.000Z';
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [{ messageId: MSG_1, conversationId: CONV_A }, { messageId: MSG_2, conversationId: CONV_A }],
      at,
    });
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [{ messageId: MSG_1, conversationId: CONV_A }],
      at,
    });

    const keys = written.map((w) => w.entry.dedupKey);
    expect(keys.every((k) => typeof k === 'string' && k.length > 0)).toBe(true);
    // Les deux lots partagent leur PREMIER message : sous la clé par défaut ils
    // se seraient supplantés, et le second aurait emporté MSG_2 avec lui.
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('le même lot réécrit garde la MÊME clé, quel que soit l’ordre des messages', async () => {
    const at = '2026-11-08T10:00:00.000Z';
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [{ messageId: MSG_1, conversationId: CONV_A }, { messageId: MSG_2, conversationId: CONV_A }],
      at,
    });
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [{ messageId: MSG_2, conversationId: CONV_A }, { messageId: MSG_1, conversationId: CONV_A }],
      at,
    });
    expect(written[0].entry.dedupKey).toBe(written[1].entry.dedupKey);
  });

  it('masquage et restauration ne se supplantent PAS : deux eventType, rejoués dans l’ordre', async () => {
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [{ messageId: MSG_1, conversationId: CONV_A }],
      at: '2026-11-08T10:00:00.000Z',
    });
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'restored-for-me',
      messages: [{ messageId: MSG_1, conversationId: CONV_A }],
      at: '2026-11-08T10:01:00.000Z',
    });

    expect(written.map((w) => w.entry.eventType)).toEqual(['hidden-for-me', 'restored-for-me']);
    expect(written[1].entry.payload).toEqual({
      userId: READER,
      messages: [{ messageId: MSG_1, conversationId: CONV_A }],
      restoredAt: '2026-11-08T10:01:00.000Z',
    });
  });

  it('un id de conversation non interrogeable n’est PAS enfilé : il désarmerait le gate d’autorisation du drain', async () => {
    await enqueueStarMark({
      userId: READER,
      state: { messageId: MSG_1, conversationId: 'conv-lisible-par-un-humain', starred: true, starredAt: null },
    });
    expect(written).toHaveLength(0);
  });

  it('un lot vide n’écrit rien', async () => {
    await enqueuePersonalVisibilityMark({
      userId: READER,
      eventType: 'hidden-for-me',
      messages: [],
      at: '2026-11-08T10:00:00.000Z',
    });
    expect(written).toHaveLength(0);
  });

  it('une file en panne ne lève jamais : le canal est best-effort, l’écriture est déjà commise', async () => {
    setSharedDeliveryQueue({
      purgeMessage: async () => 0,
      enqueue: async () => {
        throw new Error('redis down');
      },
    });
    await expect(
      enqueueStarMark({
        userId: READER,
        state: { messageId: MSG_1, conversationId: CONV_A, starred: true, starredAt: null },
      })
    ).resolves.toBeUndefined();
  });

  it('aucune file dans ce processus : rien n’est enfilé, rien ne lève', async () => {
    setSharedDeliveryQueue(undefined);
    expect(getSharedPersonalMarkEnqueuer()).toBeUndefined();
    await expect(
      enqueueStarMark({
        userId: READER,
        state: { messageId: MSG_1, conversationId: CONV_A, starred: true, starredAt: null },
      })
    ).resolves.toBeUndefined();
  });

  it('un objet enregistré qui ne sait QUE purger n’est pas vu comme un enfileur', () => {
    setSharedDeliveryQueue({ purgeMessage: async () => 0 });
    expect(getSharedPersonalMarkEnqueuer()).toBeUndefined();
  });
});

describe('le contrat de file des marques personnelles (#16688)', () => {
  it('les trois familles rejouent le MÊME événement que la diffusion directe', () => {
    expect(drainedEventName('starred')).toBe(SERVER_EVENTS.MESSAGE_STARRED);
    expect(drainedEventName('hidden-for-me')).toBe(SERVER_EVENTS.MESSAGE_HIDDEN_FOR_ME);
    expect(drainedEventName('restored-for-me')).toBe(SERVER_EVENTS.MESSAGE_RESTORED_FOR_ME);
  });

  it('aucune ne porte de TEXTE : ni scellement au repos, ni index de purge, ni garde de vivacité', () => {
    for (const eventType of PERSONAL_MARK_EVENT_TYPES) {
      expect(carriesMessageText(eventType)).toBe(false);
    }
  });

  it('aucune n’est une ARRIVÉE : jamais d’accusé de remise pour une étoile', () => {
    for (const eventType of PERSONAL_MARK_EVENT_TYPES) {
      expect(announcesMessageArrival(eventType)).toBe(false);
    }
  });

  it('les trois sont dans la table du drain, et la table reste TOTALE', () => {
    for (const eventType of PERSONAL_MARK_EVENT_TYPES) {
      expect(DRAINED_EVENT[eventType]).toBeDefined();
    }
  });
});

/**
 * LE BALAYAGE — une QUATRIÈME famille de marque personnelle ne peut pas entrer
 * muette.
 *
 * Un témoin par famille ne dit rien de celle qu'un lot futur ajoutera sans
 * savoir que cette loi existe : c'est exactement ce qui s'est passé ici, où
 * trois familles ont vécu des mois sans producteur d'entrées parce qu'aucune
 * n'était dans aucune énumération.
 *
 * Il vérifie D'ABORD qu'il TROUVE quelque chose : une sonde dont le balayage
 * rend `[]` reste verte sans rien garder.
 */
describe('balayage — toute marque personnelle a un producteur d’entrées de file (#16688)', () => {
  const GATEWAY_SRC = join(__dirname, '..', '..', '..');

  /** Les seules unités qui ont le droit d'écrire une entrée par la porte inconditionnelle. */
  const PRODUCERS = [
    'enqueuePersonalVisibilityMark',
    'enqueueStarMark',
    'enqueueViewOnceOpenedMark',
  ] as const;

  it('tous les producteurs existent et sont exportés par l’unité unique', () => {
    const source = readFileSync(join(GATEWAY_SRC, 'socketio', 'enqueuePersonalMessageMark.ts'), 'utf8');
    for (const producer of PRODUCERS) {
      expect(source).toContain(`export async function ${producer}(`);
    }
  });

  it('chaque famille adressée à l’ACTEUR a au moins un site de PRODUCTION qui l’enfile', () => {
    const sites: Record<string, string[]> = {
      'hidden-for-me': [join(GATEWAY_SRC, 'services', 'personalMessageVisibilitySync.ts')],
      'restored-for-me': [join(GATEWAY_SRC, 'services', 'personalMessageVisibilitySync.ts')],
      starred: [join(GATEWAY_SRC, 'routes', 'me', 'starred-messages.ts')],
      // #20306 — la quatrième. Son site est le producteur UNIQUE des faits de
      // vue unique du dépôt, et non une route : l'ouverture est annoncée par
      // un module de diffusion, pas par le transport qui l'enregistre.
      consumed: [join(GATEWAY_SRC, 'socketio', 'broadcastViewOnceFact.ts')],
    };
    // La sonde prouve d'abord qu'elle balaie bien quelque chose.
    expect(Object.keys(sites).sort()).toEqual([...ACTOR_ADDRESSED_EVENT_TYPES].sort());

    for (const eventType of ACTOR_ADDRESSED_EVENT_TYPES) {
      const found = sites[eventType].some((file) => {
        const source = readFileSync(file, 'utf8');
        return PRODUCERS.some((producer) => source.includes(`${producer}({`));
      });
      expect(found).toBe(true);
    }
  });

  it('les familles déclarées au contrat et celles couvertes par ce balayage sont les MÊMES', () => {
    const contract = readFileSync(join(GATEWAY_SRC, 'socketio', 'queuedEventContract.ts'), 'utf8');
    const declared = /PERSONAL_MARK_EVENT_TYPES = \[([^\]]+)\]/.exec(contract);
    expect(declared).not.toBeNull();
    const names = [...(declared as RegExpExecArray)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(names.sort()).toEqual([...PERSONAL_MARK_EVENT_TYPES].sort());
  });

  /**
   * L'ensemble LARGE est celui que la règle gouverne, et il est strictement
   * plus grand : une famille de plus adressée à l'acteur doit y entrer, sans
   * quoi le témoin de producteur ci-dessus ne la cherche pas.
   */
  it('l’ensemble adressé à l’ACTEUR contient les marques personnelles, et davantage', () => {
    for (const eventType of PERSONAL_MARK_EVENT_TYPES) {
      expect(ACTOR_ADDRESSED_EVENT_TYPES).toContain(eventType);
    }
    expect(ACTOR_ADDRESSED_EVENT_TYPES.length).toBeGreaterThan(PERSONAL_MARK_EVENT_TYPES.length);
  });

  /**
   * Cette phrase est vraie des TROIS et fausse de `consumed`, qui a une
   * SECONDE audience — les participants absents, qui reçoivent le compteur
   * anonymisé. D'où l'itération sur l'ensemble ÉTROIT : l'élargir ferait passer
   * ce témoin pour la mauvaise raison, `broadcastViewOnceFact` n'épelant pas
   * `enqueueForOfflineParticipants` (il y arrive par le manager).
   */
  it('aucune des trois ne passe par l’éventail de CONVERSATION, dont le prédicat ne peut pas les servir', () => {
    for (const file of [
      join(GATEWAY_SRC, 'services', 'personalMessageVisibilitySync.ts'),
      join(GATEWAY_SRC, 'routes', 'me', 'starred-messages.ts'),
    ]) {
      expect(readFileSync(file, 'utf8')).not.toContain('enqueueForOfflineParticipants');
    }
  });
});

/**
 * #20306 — L'OUVERTURE D'UNE VUE UNIQUE EST LA QUATRIÈME FAMILLE, et elle
 * n'était pas dans l'énumération de ce fichier.
 *
 * Le préambule de `enqueuePersonalMessageMark.ts` décrit le défaut — « un test
 * de joignabilité posé sur le COMPTE ne dit rien d'un événement dont l'ACTEUR
 * est ce compte » — et nomme TROIS familles. La seconde affirmation d'une
 * énumération (« ce sont LES familles où la règle s'applique », leçon 261)
 * n'avait pas été vérifiée : `consumed` la satisfait exactement, et le cycle
 * 213 l'a mesurée dehors.
 *
 * Alice a un téléphone et une tablette ; la socket de la tablette est fermée.
 * Elle ouvre une photo à vue unique depuis son téléphone. SON compte est
 * connecté, donc `enqueueForOfflineParticipants` saute son entrée, et la
 * tablette n'apprend jamais rien : la bulle y annonce encore « non ouverte »
 * jusqu'à une relecture complète de `GET …/messages`.
 *
 * ## Ce que cette famille a de plus que les trois autres : DEUX audiences
 *
 * `consumed` part vers la room de conversation ANONYMISÉE (le compteur, sans
 * personne — une ouverture nominative est un accusé de lecture) et vers
 * l'ouvreur NOMINATIVEMENT. C'est pourquoi elle n'entre pas dans
 * `PERSONAL_MARK_EVENT_TYPES`, dont le doc-comment affirme « jamais par
 * `enqueueForOfflineParticipants` » — vrai des trois, faux de celle-ci.
 */
describe('l’ouverture d’une vue unique atteint les AUTRES appareils de l’ouvreur (#20306)', () => {
  const openedState = {
    messageId: MSG_1,
    conversationId: CONV_A,
    userId: READER,
    participantId: 'p-reader',
    byAuthor: false,
    viewOnceCount: 1,
    maxViewOnceCount: 2,
    isFullyConsumed: false,
  };

  it('enfile le fait NOMINATIF sous la clé de l’ouvreur, avec son compteur', async () => {
    await enqueueViewOnceOpenedMark({ userId: READER, state: openedState });

    expect(written).toHaveLength(1);
    expect(written[0].userId).toBe(READER);
    expect(written[0].entry.eventType).toBe('consumed');
    expect(written[0].entry.messageId).toBe(MSG_1);
    expect(written[0].entry.conversationId).toBe(CONV_A);
    // NOMINATIF, et c'est le point : c'est le seul champ que le puits web lit
    // (`applyMessageConsumed` sort si `data.userId !== viewerId`).
    expect(written[0].entry.payload).toMatchObject({ userId: READER, viewOnceCount: 1 });
  });

  it('rejoue le MÊME événement que la diffusion directe', () => {
    expect(drainedEventName('consumed')).toBe(SERVER_EVENTS.MESSAGE_CONSUMED);
  });

  it('ne porte pas de TEXTE, et n’est pas une arrivée', () => {
    expect(carriesMessageText('consumed')).toBe(false);
    expect(announcesMessageArrival('consumed')).toBe(false);
  });

  /**
   * La clé de dédup nomme le fait « MOI, j'ai ouvert M » — jamais le compteur.
   *
   * Ce témoin ne garde PAS une collision d'aujourd'hui : l'identité de dédup
   * est `(dedupKey ?? messageId, eventType)`, donc une clé par défaut
   * (`<messageId>`) serait déjà disjointe des entrées anonymisées de
   * l'éventail (`consumed:<messageId>:<compteur>`). Il garde la PROPRIÉTÉ qui
   * rend cette disjonction indépendante de l'autre producteur : le jour où
   * `queuedFact` simplifie sa clé ou revient au défaut, les deux écrivent la
   * même identité dans la file de l'ouvreur et la supplantation est
   * silencieuse — une rangée qui reste « non ouverte » sur un appareil.
   */
  it('sa clé de dédup reste hors de l’espace de noms de l’éventail de conversation', async () => {
    await enqueueViewOnceOpenedMark({ userId: READER, state: openedState });
    await enqueueViewOnceOpenedMark({ userId: READER, state: { ...openedState, viewOnceCount: 2 } });

    const keys = written.map((w) => w.entry.dedupKey);
    expect(keys[0]).toBeDefined();
    // Stable d'une ouverture à l'autre : un seul fait par (lecteur, message).
    expect(keys[0]).toBe(keys[1]);
    // Et disjointe de la forme que `broadcastViewOnceFact` donne aux absents.
    for (const key of keys) {
      expect(key).not.toMatch(/^consumed:/);
    }
  });

  it('aucune file dans ce processus : rien n’est enfilé, rien ne lève', async () => {
    setSharedDeliveryQueue(undefined);
    await expect(enqueueViewOnceOpenedMark({ userId: READER, state: openedState })).resolves.toBeUndefined();
  });

  it('une file qui lève n’est pas une ouverture perdue : l’écriture a déjà été commise', async () => {
    setSharedDeliveryQueue({
      purgeMessage: async () => 0,
      enqueue: async () => {
        throw new Error('redis down');
      },
    });
    await expect(enqueueViewOnceOpenedMark({ userId: READER, state: openedState })).resolves.toBeUndefined();
  });

  it('la famille a son producteur, exporté par l’unité unique', () => {
    const source = readFileSync(
      join(__dirname, '..', '..', '..', 'socketio', 'enqueuePersonalMessageMark.ts'),
      'utf8',
    );
    expect(source).toContain('export async function enqueueViewOnceOpenedMark(');
  });

  /**
   * Le site de PRODUCTION, et il est UNIQUE : `broadcastViewOnceFact` est le
   * seul producteur de faits `consumed` du dépôt (mesuré — la route de
   * consommation est son unique appelant).
   */
  it('son site de production l’enfile', () => {
    const source = readFileSync(
      join(__dirname, '..', '..', '..', 'socketio', 'broadcastViewOnceFact.ts'),
      'utf8',
    );
    expect(source).toContain('enqueueViewOnceOpenedMark({');
  });
});
