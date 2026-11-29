/**
 * #20824 — `message:edited` atteint qui a reçu `message:new`, pas seulement qui
 * est resté dans le fil.
 *
 * ─── LE DÉFAUT, ET POURQUOI IL A SURVÉCU À QUATRE LOTS ─────────────────────
 *
 * `message:new` part en régime PAR LECTEUR dès que le message porte une pièce
 * protégée (`messageNewEmission.emitPerReader`) : sa destination est la room
 * PERSONNELLE de chaque lecteur admis, room qu'on GARDE en quittant
 * `conversation:<id>` pour la liste (`handleConversationLeave` fait
 * `socket.leave(ROOMS.conversation(…))`, et iOS l'émet en sortant de l'écran).
 *
 * Les quatre familles d'ids — `deleted`, `expired`, `pinned`, `unpinned` — ont
 * reçu ce correctif (#18556, #19943, #20007) et adressent
 * `conversationAudienceRooms`. **L'édition, seule, est restée sur
 * `conversation:<id>`**, et la file hors ligne ne la rattrape pas : elle saute
 * les comptes CONNECTÉS. Le cache de fil garde donc la bulle d'AVANT, en
 * `staleTime: Infinity` côté web — et le cas où une édition est une RÉDACTION
 * est exactement celui qui coûte.
 *
 * Ce qui l'a tenue dehors est une note, juste et incomplète : « élargir n'ouvre
 * aucune surface de confidentialité : ces charges ne portent que des ids,
 * jamais de contenu — **ce qui distingue l'édition, gardée par `readership`** ».
 * Elle répond à une question de SÉCURITÉ (« élargir fuirait-il ? ») et jamais à
 * la question de COMPLÉTUDE (« la portée étroite perd-elle un lecteur
 * AUTORISÉ ? »).
 *
 * ─── POURQUOI ÉLARGIR EST SÛR ──────────────────────────────────────────────
 *
 * Parce que `readership` garde déjà l'édition, et qu'il la garde par des NOMS
 * DE ROOM : `blockedReaderKeys` porte les lecteurs bloqués **et** ceux que le
 * plancher d'historique exclut, et la branche d'émission les retire par
 * `except(ROOMS.user(clé))`. Élargir aux rooms personnelles ne les atteint
 * donc pas. Et la lecture `unknown` ne diffuse RIEN, avant même d'arriver ici.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { broadcastMessageMutation } from '../broadcastMessageMutation';
import { conversationAudienceRooms } from '../conversationAudienceRooms';
import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';

type Emitted = { rooms: string | string[]; excepts: string[]; event: string; payload: unknown };

const CONV = '507f1f77bcf86cd799439011';
const MSG = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const WRITTEN_AT = new Date('2026-11-01T10:00:00.000Z');

/** Personne n'est arrivé APRÈS le message : `readership` rend `{kind:'room'}`. */
const participants = (): MongoDocument[] => [
  { id: 'p-sender', userId: 'u-sender', conversationId: CONV, isActive: true, joinedAt: new Date('2026-10-01T00:00:00.000Z') },
  { id: 'p-list', userId: 'u-list', conversationId: CONV, isActive: true, joinedAt: new Date('2026-10-01T00:00:00.000Z') },
  { id: 'p-guest', userId: null, conversationId: CONV, isActive: true, joinedAt: new Date('2026-10-01T00:00:00.000Z') },
  { id: 'p-gone', userId: 'u-gone', conversationId: CONV, isActive: false, joinedAt: new Date('2026-10-01T00:00:00.000Z') },
  { id: 'p-banned', userId: 'u-banned', conversationId: CONV, isActive: true, bannedAt: WRITTEN_AT, joinedAt: new Date('2026-10-01T00:00:00.000Z') },
];

const prismaOf = (rows: MongoDocument[], links: MongoDocument[] = []) => ({
  participant: liveParticipantTable(rows),
  conversationShareLink: {
    findMany: jest.fn(async (args: any) => {
      const wanted: string[] = args?.where?.id?.in ?? [];
      return links.filter((link) => wanted.includes(link.id as string));
    }),
  },
  message: {
    findUnique: jest.fn(async () => ({ createdAt: WRITTEN_AT })),
    findFirst: jest.fn(async () => null),
  },
});

function managerInto(sink: Emitted[]) {
  // **Le double ENREGISTRE ses `except`, et c'est l'audit adversarial du lot
  // qui l'a exigé.** Sa première version jetait l'argument et republiait
  // `rooms` entier : ce fichier PORTE l'argumentaire « élargir ne fuit pas »
  // dans son doc-comment, et était précisément celui où cet argument ne
  // pouvait pas être testé. C'est le double « qui mente par ce qu'il
  // ACCEPTE » que `helpers/live-audience-double.ts` dénonce en tête.
  const chain = (rooms: string | string[], excepts: string[]): any => ({
    emit: (event: string, payload: unknown) => { sink.push({ rooms, excepts, event, payload }); },
    except: (rooms2: string | string[]) =>
      chain(rooms, [...excepts, ...(Array.isArray(rooms2) ? rooms2 : [rooms2])]),
  });
  return {
    getIO: () => ({
      to: (rooms: string | string[]) => chain(rooms, []),
    }),
    enqueueOfflineMessageMutation: jest.fn(async () => undefined),
    emitUnreadCountsToRecipients: jest.fn(async () => undefined),
  };
}

const editedRooms = (sink: Emitted[]): string[] =>
  sink
    .filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED)
    .flatMap((e) => (Array.isArray(e.rooms) ? e.rooms : [e.rooms]));

/** L'édition par le transport REST : sa charge ne porte PAS `attachments`. */
const editViaRest = async (prisma: unknown, manager: unknown): Promise<void> => {
  await broadcastMessageMutation({
    prisma: prisma as never,
    manager: manager as never,
    conversationId: CONV,
    actorUserId: 'u-sender',
    messageId: MSG,
    eventType: 'edited',
    payload: { messageId: MSG, conversationId: CONV, content: 'texte APRÈS édition', senderId: 'u-sender' },
  } as never);
};

describe('#20824 — l’édition atteint la liste comme le fil', () => {
  it('adresse la room de conversation ET les rooms personnelles des lecteurs VIVANTS', async () => {
    const sink: Emitted[] = [];

    await editViaRest(prismaOf(participants()), managerInto(sink));

    const rooms = editedRooms(sink);
    expect(rooms).toContain(ROOMS.conversation(CONV));
    // Le lecteur revenu sur la LISTE : il a quitté la room du fil, il garde la sienne.
    expect(rooms).toContain(ROOMS.user('u-list'));
    // L'invité sans compte porte sa room personnelle sous son `Participant.id`.
    expect(rooms).toContain(ROOMS.user('p-guest'));
  });

  /**
   * #20855 — la porte des LIENS, que `readership` n'interroge pas sur sa
   * branche `kind: 'room'` (son ensemble d'exclusions y est VIDE).
   *
   * Un invité dont le lien vient d'échoir reste VIVANT au sens de
   * `PARTICIPATION_VIVANTE` : il entrait donc dans cette audience, et l'édition
   * porte du TEXTE. Il n'y avait aucune exposition avant ce site — les trois
   * consommateurs de `kind: 'room'` émettent vers `conversation:<id>` seule,
   * que l'invité quitte en sortant de l'écran — donc c'est l'adressage des
   * rooms PERSONNELLES qui a rendu la question nôtre.
   */
  it('n adresse pas l invité dont le lien d entrée est ÉCHU (#20855)', async () => {
    const sink: Emitted[] = [];
    const guests = [
      ...participants(),
      { id: 'p-expired', userId: null, conversationId: CONV, isActive: true, shareLinkId: 'link-dead', joinedAt: new Date('2026-10-01T00:00:00.000Z') },
      { id: 'p-valid', userId: null, conversationId: CONV, isActive: true, shareLinkId: 'link-live', joinedAt: new Date('2026-10-01T00:00:00.000Z') },
    ];
    const links = [
      { id: 'link-dead', expiresAt: new Date('2026-10-15T00:00:00.000Z') },
      { id: 'link-live', expiresAt: new Date('2099-01-01T00:00:00.000Z') },
    ];

    await editViaRest(prismaOf(guests, links), managerInto(sink));

    const rooms = editedRooms(sink);
    expect(rooms).not.toContain(ROOMS.user('p-expired'));
    // Et l'invité au lien VIVANT reste servi : la garde n'est pas un rideau.
    expect(rooms).toContain(ROOMS.user('p-valid'));
  });

  /**
   * FAIL-CLOSED, hérité de `withoutExpiredShareLinks` : une lecture de liens qui
   * tombe retire TOUS les invités de lien, pas aucun. Les membres inscrits, eux,
   * ne dépendent d'aucun lien et restent servis.
   */
  it('retire TOUS les invités de lien quand la lecture des liens tombe (#20855)', async () => {
    const sink: Emitted[] = [];
    const guests = [
      ...participants(),
      { id: 'p-link', userId: null, conversationId: CONV, isActive: true, shareLinkId: 'link-x', joinedAt: new Date('2026-10-01T00:00:00.000Z') },
    ];
    const prisma = {
      ...prismaOf(guests),
      conversationShareLink: { findMany: jest.fn(async () => { throw new Error('mongo down'); }) },
    };

    await editViaRest(prisma, managerInto(sink));

    const rooms = editedRooms(sink);
    expect(rooms).not.toContain(ROOMS.user('p-link'));
    expect(rooms).toContain(ROOMS.user('u-list'));
  });

  /**
   * Le COÛT : zéro requête de liens quand personne n'est entré par un lien —
   * `withoutExpiredShareLinks` court-circuite sur un ensemble vide, soit la
   * forme d'une conversation entre comptes. Sans ce témoin, la garde pourrait
   * devenir une requête par édition sans que rien ne le dise.
   */
  it('ne lit AUCUN lien quand aucun participant n en porte (#20855)', async () => {
    const sink: Emitted[] = [];
    const prisma = prismaOf(participants());

    await editViaRest(prisma, managerInto(sink));

    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  /**
   * `PARTICIPATION_VIVANTE`, et c'est la seule ligne qui la distingue d'un
   * `isActive` nu : un participant ACTIF et BANNI n'est pas une audience.
   */
  it('n adresse ni le parti ni le banni', async () => {
    const sink: Emitted[] = [];

    await editViaRest(prismaOf(participants()), managerInto(sink));

    const rooms = editedRooms(sink);
    expect(rooms).not.toContain(ROOMS.user('u-gone'));
    expect(rooms).not.toContain(ROOMS.user('u-banned'));
  });

  /**
   * **UNE seule émission**, parce que Socket.IO ne dédoublonne que PAR
   * émission : `to()` prend le tableau entier. Deux émissions livreraient deux
   * `message:edited` au lecteur présent dans les deux rooms — la forme exacte
   * du défaut que #20779 a mesuré ailleurs.
   */
  it('émet UNE fois, toutes les adresses dans le même appel', async () => {
    const sink: Emitted[] = [];

    await editViaRest(prismaOf(participants()), managerInto(sink));

    expect(sink.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED)).toHaveLength(1);
  });

  /**
   * **L'ARGUMENT du lot, testé là où il est écrit.** Un invité entré APRÈS le
   * message est sous plancher d'historique : `readership` le nomme, et son
   * exclusion porte sur un NOM DE ROOM. Sa room personnelle fait donc partie
   * des adresses — il appartient à l'audience vivante — et elle est RETIRÉE de
   * la même diffusion par `except`.
   *
   * C'est ce qui rend l'élargissement sûr, et sans ce témoin le fichier
   * affirmait la propriété sans jamais l'exercer.
   */
  it('EXCEPTE la room personnelle d un lecteur sous plancher, qu elle adresse pourtant', async () => {
    const sink: Emitted[] = [];
    // Un plancher ACCORDÉ par un admin : `historyVisibleFrom` postérieur au
    // message est la forme la plus directe d'un lecteur sous plancher (l'autre
    // étant un lien `allowViewHistory: false`).
    const tardif = {
      id: 'p-tardif', userId: 'u-tardif', conversationId: CONV, isActive: true,
      role: 'member', shareLinkId: null, permissions: {},
      joinedAt: new Date('2026-11-02T10:00:00.000Z'),
      historyVisibleFrom: new Date('2026-11-02T10:00:00.000Z'),
    };

    await editViaRest(prismaOf([...participants(), tardif]), managerInto(sink));

    const edits = sink.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED);
    const common = edits.find((e) => e.excepts.length > 0);
    expect(common).toBeDefined();
    // Adressée — il est dans l'audience vivante…
    expect(Array.isArray(common?.rooms) ? common?.rooms : []).toContain(ROOMS.user('u-tardif'));
    // …et retirée de cette même diffusion.
    expect(common?.excepts).toContain(ROOMS.user('u-tardif'));
  });

  /**
   * Et une lecture d'audience qui ne conclut pas ne diffuse rien de plus large
   * qu'avant : elle replie sur la room de conversation SEULE.
   *
   * **Posé sur `conversationAudienceRooms` et non par une panne simulée**, et
   * c'est le point utile : les deux lectures du chemin interrogent la MÊME
   * table, donc une panne les emporte toutes les deux et `readership` sort
   * `'unknown'` — alors RIEN n'est émis, par un repli fail-closed qui existait
   * avant ce lot et ne dit rien de celui-ci. Le repli qu'on teste est une
   * propriété de la composition d'adresses, et il s'assert là où il vit.
   */
  it('replie sur la room de conversation seule quand l audience ne conclut pas', () => {
    // Une seule adresse sort en CHAÎNE, pas en tableau d'un élément : c'est le
    // contrat de `to()`, et l'assertion le dit tel quel.
    expect(conversationAudienceRooms(CONV, { targets: [], complete: false })).toBe(ROOMS.conversation(CONV));
    expect(conversationAudienceRooms(CONV, { targets: [], complete: true })).toBe(ROOMS.conversation(CONV));
  });
});
