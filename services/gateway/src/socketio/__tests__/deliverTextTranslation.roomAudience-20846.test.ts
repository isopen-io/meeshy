/**
 * #20846 — une traduction atteint le MÊME ensemble de lecteurs que le
 * `message:new` du message qu'elle traduit, y compris dans le cas NOMINAL.
 *
 * ─── LE DÉFAUT, ET POURQUOI IL EST L'INVERSE DE L'INTUITION ────────────────
 *
 * `deliverTextTranslation` sert la traduction sur les deux branches du verdict
 * de `translationReaders`. La branche RESTREINTE (`{kind:'readers'}`) adresse
 * les rooms PERSONNELLES des lecteurs admis — c'est elle qui a servi de
 * précédent à #20824, et elle est juste. La branche de ROOM adressait
 * `conversation:<id>` SEULE, et c'est le cas **NOMINAL** : la loi rend
 * `{kind:'room'}` dès que personne n'est sous plancher d'historique, ce qui est
 * l'état ordinaire d'une conversation.
 *
 * Un lecteur revenu sur la LISTE a quitté `conversation:<id>`
 * (`handleConversationLeave` fait `socket.leave`, et iOS l'émet en sortant de
 * l'écran) et GARDE `user:<id>`. Il ne recevait donc pas la traduction d'un
 * message dans une conversation sans invité tardif — alors qu'il la recevait
 * dans une conversation qui en a un. **L'audience était plus large quand la loi
 * était plus restrictive**, ce qui rend le défaut invisible en recette : on
 * reproduit le cas rare et on conclut que ça marche.
 *
 * ─── CE QUE LA TROISIÈME AUDIENCE NE RATTRAPE PAS, ET C'EST MESURÉ ─────────
 *
 * Ce site a une audience que `message:edited` n'a pas : l'enfilage hors ligne
 * des participants absents à l'instant où NLLB répond. Elle ne couvre PAS le
 * connecté-hors-room — `offlineParticipantQueue` tient pour joignable tout
 * compte présent dans `connectedUsers` dont la room de CETTE conversation n'a
 * pas ÉCHOUÉ à être rejointe (`allConversationRoomsUnreachable`,
 * `unreachableConversations`). Un départ VOLONTAIRE vers la liste ne pose
 * aucun de ces deux drapeaux : `reachableHere` est vrai, et rien n'est enfilé.
 *
 * Ni émission, ni entrée de file : la traduction était **perdue sèchement**, et
 * le Prisme redevenait fonction de l'écran où se trouve le lecteur — ouvrir la
 * conversation la traduisait, rester sur la liste la laissait indéfiniment dans
 * la langue de l'expéditeur.
 *
 * ─── POURQUOI ÉLARGIR NE FUIT PAS ──────────────────────────────────────────
 *
 * Parce que la branche de room n'est atteinte QUE sur le verdict
 * `{kind:'room'}`, qui affirme que la room ENTIÈRE peut lire — il n'y a personne
 * à exclure. Sur le verdict restreint, l'audience reste celle de la loi ; sur
 * `unknown`, rien ne part. Ajouter les rooms personnelles des participants
 * VIVANTS du fil n'y ajoute aucun lecteur que `conversation:<id>` n'aurait pas
 * servi s'il y était resté.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { deliverTextTranslation } from '../deliverTextTranslation';
import type { OfflineParticipantQueueParams } from '../offlineParticipantQueue';
import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';

const CONV = '507f1f77bcf86cd799439011';
const MSG = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ECRIT = new Date('2026-11-01T10:00:00.000Z');
const AVANT = new Date('2026-10-01T00:00:00.000Z');
const apres = (minutes: number) => new Date(ECRIT.getTime() + minutes * 60_000);

/** L'auteur, un lecteur revenu sur la LISTE, et un invité SANS ligne `User`. */
const nominal = (): MongoDocument[] => [
  { id: 'p-auteur', userId: 'u-auteur', conversationId: CONV, isActive: true, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-liste', userId: 'u-liste', conversationId: CONV, isActive: true, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-invite', userId: null, conversationId: CONV, isActive: true, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-parti', userId: 'u-parti', conversationId: CONV, isActive: false, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-banni', userId: 'u-banni', conversationId: CONV, isActive: true, bannedAt: ECRIT, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
];

/** Un invité arrivé APRÈS le message, sans historique : la loi se RESTREINT. */
const tardif = (): MongoDocument => ({
  id: 'p-tardif', userId: null, conversationId: CONV, isActive: true,
  joinedAt: apres(30), shareLinkId: 'lnk-ferme', historyVisibleFrom: null,
});

function monde(options: {
  participants?: MongoDocument[];
  /** Les sockets que l'ADAPTATEUR porte, par room — `{ 'conversation:…': ['s1'] }`. */
  socketsParRoom?: Readonly<Record<string, readonly string[]>>;
  participantsEnPanne?: boolean;
} = {}) {
  const stats = { translations_sent: 0, errors: 0 };
  const roomsDeLAdaptateur = new Map<string, Set<string>>(
    Object.entries(options.socketsParRoom ?? {}).map(([room, sockets]) => [room, new Set(sockets)]),
  );
  const adresses: Array<string | string[]> = [];
  const emis: Array<{ event: string; rooms: string | string[] }> = [];
  const table = liveParticipantTable(options.participants ?? nominal(), {
    onRead: () => {
      if (options.participantsEnPanne) throw new Error('mongo down');
    },
  });
  const to = jest.fn((rooms: string | string[]) => {
    adresses.push(rooms);
    return {
      emit: jest.fn((event: string) => {
        emis.push({ event, rooms });
        return undefined;
      }),
    };
  });
  const enfile: OfflineParticipantQueueParams[] = [];
  const prisma = {
    message: { findUnique: jest.fn(async () => ({ conversationId: CONV, senderId: 'p-auteur', createdAt: ECRIT })) },
    participant: { findMany: table.findMany },
    conversationShareLink: {
      findMany: jest.fn(async () => [{ id: 'lnk-ferme', allowViewHistory: false }]),
    },
    conversation: { findUnique: jest.fn(async () => null) },
  };
  const livrer = () =>
    deliverTextTranslation(
      {
        prisma: prisma as never,
        io: { to, sockets: { adapter: { rooms: roomsDeLAdaptateur } } } as never,
        normalizeConversationId: async (id: string) => id,
        enqueueForOfflineParticipants: async (params) => { enfile.push(params); },
        stats,
      },
      {
        taskId: 't-1',
        targetLanguage: 'en',
        result: { messageId: MSG, translatedText: 'Hello', sourceLanguage: 'fr', confidenceScore: 0.9 },
      },
    );
  const adresseDeLaTraduction = (): string | string[] | null =>
    emis.find(({ event }) => event === SERVER_EVENTS.MESSAGE_TRANSLATION)?.rooms ?? null;
  return { livrer, adresses, adresseDeLaTraduction, enfile, stats, lectures: table.reads };
}

describe('#20846 — la traduction atteint le lecteur revenu sur la liste dans le cas NOMINAL', () => {
  it('la branche de room adresse la room du fil ET les rooms personnelles des participants VIVANTS', async () => {
    const m = monde();

    await m.livrer();

    const adresse = m.adresseDeLaTraduction();
    expect(Array.isArray(adresse)).toBe(true);
    expect(adresse).toEqual([
      ROOMS.conversation(CONV),
      ROOMS.user('u-auteur'),
      ROOMS.user('u-liste'),
      ROOMS.user('p-invite'),
    ]);
  });

  /**
   * Le témoin qui TOMBE si la branche nominale retombe sur la room du fil
   * seule — il nomme le lecteur, pas la forme de l'adresse.
   */
  it('le lecteur qui a quitté le fil pour la liste est dans l’audience', async () => {
    const m = monde();

    await m.livrer();

    const adresse = m.adresseDeLaTraduction();
    expect([...(Array.isArray(adresse) ? adresse : [adresse ?? ''])]).toContain(ROOMS.user('u-liste'));
  });

  it('un participant PARTI ou BANNI n’y entre pas — la loi de participation VIVANTE', async () => {
    const m = monde();

    const adresse = await m.livrer().then(() => m.adresseDeLaTraduction());

    const rooms = Array.isArray(adresse) ? adresse : [adresse ?? ''];
    expect(rooms).not.toContain(ROOMS.user('u-parti'));
    expect(rooms).not.toContain(ROOMS.user('u-banni'));
  });

  /**
   * #20222 — « rien émis ⇒ rien compté » est une propriété de la FORME, et le
   * compteur doit dire ce qui a RÉELLEMENT été servi. Une socket présente à la
   * fois dans la room du fil et dans sa room personnelle est servie UNE fois
   * (Socket.IO dédoublonne par émission) : la somme des tailles de rooms la
   * compterait deux fois.
   */
  it('le compteur compte les sockets DISTINCTES de l’audience élargie, sans doubler', async () => {
    const m = monde({
      socketsParRoom: {
        [ROOMS.conversation(CONV)]: ['s-auteur', 's-ouvert'],
        [ROOMS.user('u-auteur')]: ['s-auteur'],
        [ROOMS.user('u-liste')]: ['s-liste'],
      },
    });

    await m.livrer();

    expect(m.stats.translations_sent).toBe(3);
  });

  it('la branche RESTREINTE compte toujours ses sockets, et n’adresse pas la room du fil', async () => {
    const m = monde({
      participants: [...nominal(), tardif()],
      socketsParRoom: {
        [ROOMS.conversation(CONV)]: ['s-auteur', 's-tardif'],
        [ROOMS.user('u-auteur')]: ['s-auteur'],
        [ROOMS.user('u-liste')]: ['s-liste'],
      },
    });

    await m.livrer();

    const rooms = m.adresseDeLaTraduction();
    expect(rooms).not.toContain(ROOMS.conversation(CONV));
    expect(m.stats.translations_sent).toBe(2);
  });

  /**
   * La PARESSE : la lecture d'audience ne se paie que si la branche de room va
   * servir. Sur le verdict restreint, l'adresse vient de la loi elle-même, et
   * une lecture de plus serait une dépense pure sur le chemin qui coûte déjà le
   * plus (trois lectures bornées).
   */
  it('aucune lecture d’audience n’est payée quand la branche de room ne sert pas', async () => {
    const restreint = monde({ participants: [...nominal(), tardif()] });
    await restreint.livrer();
    const sousLaLoiRestreinte = restreint.lectures();

    const nominalMonde = monde();
    await nominalMonde.livrer();

    expect(sousLaLoiRestreinte).toBe(3);
    expect(nominalMonde.lectures()).toBe(2);
  });

  it('une audience irrésolvable n’émet toujours RIEN, et ne lit aucune audience', async () => {
    const m = monde({ participantsEnPanne: true });

    await m.livrer();

    expect(m.adresseDeLaTraduction()).toBeNull();
    expect(m.enfile).toEqual([]);
    expect(m.stats.translations_sent).toBe(0);
  });
});
