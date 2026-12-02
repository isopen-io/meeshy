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
  /**
   * La n-ième lecture de participants LÈVE, et elle seule.
   *
   * Indispensable pour atteindre le repli de la lecture d'AUDIENCE : la
   * première lecture est celle des suspects de `translationReaders`, donc
   * `participantsEnPanne` (toutes) fait répondre `unknown` à la loi et le
   * repli n'est jamais joué. L'audit adversarial de ce lot a mesuré qu'AUCUN
   * témoin ne l'exerçait, et qu'une mutation rendant `[]` au repli aurait tu
   * la branche nominale entière sans faire rougir personne.
   */
  lectureEnPanne?: number;
  /** La ligne `Message` porte une protection — vue unique, flou, échéance. */
  protection?: Readonly<Record<string, unknown>>;
  /** La ligne `Message` est INTROUVABLE sur la relecture de protection. */
  messageIntrouvable?: boolean;
  /** Les liens de partage et leur échéance — `null` = jamais échu. */
  liens?: ReadonlyArray<{ id: string; expiresAt: Date | null }>;
  /** La cible ne sait pas exclure (double maigre, adaptateur en défaut). */
  cibleSansExcept?: boolean;
} = {}) {
  const stats = { translations_sent: 0, errors: 0 };
  const roomsDeLAdaptateur = new Map<string, Set<string>>(
    Object.entries(options.socketsParRoom ?? {}).map(([room, sockets]) => [room, new Set(sockets)]),
  );
  const adresses: Array<string | string[]> = [];
  const emis: Array<{ event: string; rooms: string | string[] }> = [];
  const table = liveParticipantTable(options.participants ?? nominal(), {
    onRead: (lecture) => {
      if (options.participantsEnPanne) throw new Error('mongo down');
      if (options.lectureEnPanne === lecture) throw new Error('mongo down');
    },
  });
  const exclusions: string[][] = [];
  const to = jest.fn((rooms: string | string[]) => {
    adresses.push(rooms);
    const emit = jest.fn((event: string) => {
      emis.push({ event, rooms });
      return undefined;
    });
    if (options.cibleSansExcept) return { emit };
    return {
      emit,
      except: jest.fn((retirees: string[]) => {
        exclusions.push(retirees);
        return { emit };
      }),
    };
  });
  const enfile: OfflineParticipantQueueParams[] = [];
  const prisma = {
    message: {
      findUnique: jest.fn(async () =>
        options.messageIntrouvable
          ? null
          : { conversationId: CONV, senderId: 'p-auteur', createdAt: ECRIT, ...(options.protection ?? {}) }),
    },
    participant: { findMany: table.findMany },
    conversationShareLink: {
      findMany: jest.fn(async () =>
        options.liens ?? [{ id: 'lnk-ferme', allowViewHistory: false, expiresAt: null }]),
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
  const exclusionsDeLaTraduction = (): string[] => exclusions.flat();
  return { livrer, adresses, adresseDeLaTraduction, exclusionsDeLaTraduction, enfile, stats, lectures: table.reads };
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

  /**
   * Audit adversarial, F5 — le repli que NUL témoin n'exerçait.
   *
   * `loadLiveAudience` ne lève pas : une lecture tombée rend
   * `{ targets: [], complete: false }`, et `conversationAudienceRooms` SEMENCE
   * toujours la room du fil, donc l'adresse redevient exactement celle d'avant
   * ce lot — **jamais moins**. C'est la propriété qui décide que ce lot ne peut
   * pas faire PERDRE une remise, et elle n'était prouvée par rien : sans le
   * `lectureEnPanne: 2`, la panne frappe la lecture des SUSPECTS et la loi
   * répond `unknown` avant d'arriver ici.
   */
  it('une lecture d’audience tombée replie sur la room du fil SEULE, et l’enfilage a lieu', async () => {
    const m = monde({ lectureEnPanne: 2 });

    await m.livrer();

    expect(m.adresseDeLaTraduction()).toBe(ROOMS.conversation(CONV));
    expect(m.enfile).toHaveLength(1);
    expect(m.stats.errors).toBe(0);
  });

  /**
   * Audit adversarial, F2 — `message:translation` n'est gardé sur AUCUNE des
   * trois protections (#20892), et ce lot ne le répare pas. Il ne l'AGGRAVE
   * pas : sur un message protégé, `messageNewEmission` n'adresse que la room du
   * fil, celle de l'expéditeur et celles des masqués — un lecteur parti n'a donc
   * pas même reçu le `message:new`, et lui servir la traduction serait le texte
   * d'un message qui ne lui a jamais été remis.
   */
  describe('un message PROTÉGÉ n’élargit pas — la surface neuve reste fermée (#20892)', () => {
    for (const [nom, protection] of [
      ['vue unique', { isViewOnce: true }],
      ['flouté', { isBlurred: true }],
      ['éphémère', { expiresAt: new Date('2026-12-01T00:00:00.000Z') }],
    ] as const) {
      it(`${nom} : la room du fil SEULE`, async () => {
        const m = monde({ protection });

        await m.livrer();

        expect(m.adresseDeLaTraduction()).toBe(ROOMS.conversation(CONV));
      });
    }

    /**
     * Ce témoin atteste la garde AMONT, pas le repli `protection === null` —
     * lequel est inatteignable, les deux valeurs sortant de la même lecture. Sa
     * limite est écrite parce qu'un témoin dont la limite ne l'est pas se lit
     * comme une garde complète.
     */
    it('une ligne de message INTROUVABLE n’émet rien du tout — la garde AMONT, pas le repli', async () => {
      const m = monde({ messageIntrouvable: true });

      await m.livrer();

      // Pas de `conversationId` ⇒ rien ne part du tout : la garde amont de ce
      // fichier prend le pas, et c'est plus strict que le repli de protection.
      expect(m.adresseDeLaTraduction()).toBeNull();
    });

    it('sans protection, l’audience est bien élargie — le témoin du témoin', async () => {
      const m = monde({ protection: { isViewOnce: false, isBlurred: false, expiresAt: null } });

      await m.livrer();

      expect(m.adresseDeLaTraduction()).toEqual([
        ROOMS.conversation(CONV),
        ROOMS.user('u-auteur'),
        ROOMS.user('u-liste'),
        ROOMS.user('p-invite'),
      ]);
    });
  });

  /**
   * Audit adversarial, F4 — au-delà de `DISTINCT_COUNT_ROOM_BOUND` rooms
   * adressées, le compteur cesse de dédoublonner et se replie sur la taille de
   * la room du fil : un SOUS-compte, le même sens que le sous-compte
   * node-local qu'il a déjà en multi-nœuds. Sur-compter serait la seule dérive
   * inacceptable.
   */
  it('au-delà de la borne, le compteur SOUS-compte au lieu de parcourir toute l’audience', async () => {
    const foule = Array.from({ length: 1_200 }, (_, index) => ({
      id: `p-${index}`, userId: `u-${index}`, conversationId: CONV, isActive: true,
      joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null,
    }));
    const m = monde({
      participants: foule,
      socketsParRoom: {
        [ROOMS.conversation(CONV)]: ['s-a', 's-b'],
        [ROOMS.user('u-7')]: ['s-sept'],
      },
    });

    await m.livrer();

    const adresse = m.adresseDeLaTraduction();
    expect(Array.isArray(adresse) && adresse.length).toBe(1_201);
    expect(m.stats.translations_sent).toBe(2);
  });

  /**
   * #20855, volet TRADUCTION — l'adresse ne suffit pas, il faut aussi qui TAIRE.
   *
   * Rétrécir la liste des rooms ne ferme PAS la room de conversation, qui est
   * toujours amorcée et qui est jointe sans regarder les liens : un invité au
   * lien ÉCHU recevait la traduction dès qu'il avait le fil OUVERT — le cas le
   * plus probable. Le même mécanisme que #20855 a posé sur l'édition, sur la
   * MÊME lecture.
   */
  describe('un invité au lien ÉCHU est TU, même le fil ouvert (#20855)', () => {
    /** Arrivé AVANT le message (donc aucun plancher), par un lien désormais échu. */
    const inviteLienEchu = (): MongoDocument => ({
      id: 'p-echu', userId: null, conversationId: CONV, isActive: true,
      joinedAt: AVANT, shareLinkId: 'lnk-echu', historyVisibleFrom: null,
    });
    const liensEchus = [{ id: 'lnk-echu', expiresAt: new Date('2026-10-15T00:00:00.000Z') }];

    it('sa room personnelle n’est pas adressée ET sa clé est retirée de la diffusion', async () => {
      const m = monde({ participants: [...nominal(), inviteLienEchu()], liens: liensEchus });

      await m.livrer();

      const adresse = m.adresseDeLaTraduction();
      const rooms = Array.isArray(adresse) ? adresse : [adresse ?? ''];
      expect(rooms).not.toContain(ROOMS.user('p-echu'));
      // La room du fil est TOUJOURS amorcée : sans l'`except`, il la recevrait
      // par là. C'est l'assertion qui porte le volet #20855.
      expect(rooms).toContain(ROOMS.conversation(CONV));
      expect(m.exclusionsDeLaTraduction()).toContain(ROOMS.user('p-echu'));
    });

    it('FAIL-CLOSED — une cible qui ne sait pas exclure n’émet RIEN quand il y a quelqu’un à taire', async () => {
      const m = monde({
        participants: [...nominal(), inviteLienEchu()],
        liens: liensEchus,
        cibleSansExcept: true,
      });

      await m.livrer();

      expect(m.adresseDeLaTraduction()).toBeNull();
      expect(m.stats.translations_sent).toBe(0);
    });

    it('le compteur ne compte pas les sockets TAIRES', async () => {
      const m = monde({
        participants: [...nominal(), inviteLienEchu()],
        liens: liensEchus,
        socketsParRoom: {
          [ROOMS.conversation(CONV)]: ['s-auteur', 's-echu'],
          [ROOMS.user('p-echu')]: ['s-echu'],
        },
      });

      await m.livrer();

      // `s-echu` est dans la room du fil et retiré par `except` : une seule
      // socket a vraiment été servie.
      expect(m.stats.translations_sent).toBe(1);
    });

    it('sans lien échu, aucune exclusion n’est posée — l’émission reste NUE', async () => {
      const m = monde();

      await m.livrer();

      expect(m.exclusionsDeLaTraduction()).toEqual([]);
      expect(m.adresseDeLaTraduction()).not.toBeNull();
    });
  });

  it('une audience irrésolvable n’émet toujours RIEN, et ne lit aucune audience', async () => {
    const m = monde({ participantsEnPanne: true });

    await m.livrer();

    expect(m.adresseDeLaTraduction()).toBeNull();
    expect(m.enfile).toEqual([]);
    expect(m.stats.translations_sent).toBe(0);
  });
});
