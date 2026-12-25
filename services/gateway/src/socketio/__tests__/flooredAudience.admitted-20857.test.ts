/**
 * #20857 — les deux canaux « room directe » porteurs de TEXTE adressent
 * l'audience ADMISE, pas la room du fil nue.
 *
 * ─── LES DEUX DÉFAUTS, ET ILS TIRENT EN SENS OPPOSÉS ───────────────────────
 *
 * `transcription:ready` et `audio-translation:*` adressent
 * `ROOMS.conversation(id)` puis en RETIRENT les lecteurs sous plancher
 * (`flooredAudience` + `targetWithout`). Cette forme est à la fois trop
 * ÉTROITE et trop LARGE, et c'est ce qui l'a rendue difficile à voir : chaque
 * moitié rassure sur l'autre.
 *
 * **Trop ÉTROITE (#20857)** — un lecteur revenu sur la LISTE a quitté
 * `conversation:<id>` et garde `user:<id>`. Il ne reçoit donc ni la
 * transcription ni la traduction audio de son propre fil, alors que six autres
 * familles d'ids ont reçu l'élargissement (#18556, #19943, #20007, #20824,
 * #20846) et que `emitAttachmentUpdated` — la jumelle DÉCLARÉE de ces deux
 * canaux, sept lignes plus bas dans la même fonction — adresse déjà l'audience
 * admise.
 *
 * **Trop LARGE (famille #20855)** — `flooredAudience` dérive ses exclusions de
 * `blockedReaderKeys(readership)`, qui est VIDE sur le verdict `{kind:'room'}`
 * (c'est ce que le verdict affirme). La porte des LIENS n'est donc jamais
 * interrogée : un invité dont le lien d'entrée est ÉCHU reste dans
 * `conversation:<id>` — le handshake l'y met sous `PARTICIPATION_VIVANTE`
 * seul — et recevait **la transcription Whisper entière, ses segments, son
 * analyse de locuteur, et l'URL de la piste TTS**. `emitAttachmentUpdated` a
 * fermé cet écart en #20855 ; ses deux canaux frères sont restés dehors.
 *
 * ─── LA NOTE QUI LES Y TENAIT ──────────────────────────────────────────────
 *
 * « `emitToConversationParticipants` ne convient PAS ici : il chaîne la room de
 * conversation AVEC la room personnelle de chaque participant, ce qui
 * ÉLARGIRAIT l'audience de ces deux événements. On veut l'audience
 * d'aujourd'hui, moins les exclus — jamais plus. »
 *
 * Elle répond à « élargir fuirait-il ? » et jamais à « la portée étroite perd-
 * elle un lecteur AUTORISÉ ? ». Et sa prémisse est fausse dans l'autre sens :
 * **« l'audience d'aujourd'hui » n'est pas l'audience AUTORISÉE**, c'est
 * l'audience qui se trouve être dans la room — laquelle contient précisément
 * l'invité que la porte des liens refuse.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { flooredAudience, flooredMessageContext, targetWithout } from '../flooredAudience';
import { matchesMongoWhere, type MongoDocument } from '../../__tests__/helpers/mongo-where';

/**
 * L'adresse NORMALISÉE en tableau.
 *
 * `conversationAudienceRooms` rend une CHAÎNE quand il n'y a qu'une room — la
 * forme que Socket.IO attend pour une adresse unique — et un `[...chaîne]`
 * l'éclate en CARACTÈRES, ce qui rend un témoin illisible plutôt que rouge.
 * Normaliser est donc une affaire de témoin, pas de production.
 */
const adresse = (rooms: string | readonly string[]): readonly string[] =>
  typeof rooms === 'string' ? [rooms] : rooms;

/** Un message SANS protection : le seul cas où l'audience s'élargit. */
const SANS = { isViewOnce: false, isBlurred: false, expiresAt: null, deletedAt: null, isEncrypted: false } as const;
const NU = { piece: SANS, carrier: SANS } as const;

const CONV = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const MSG = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ECRIT = new Date('2026-10-08T10:00:00Z');
const AVANT = new Date('2026-10-01T00:00:00Z');
const ECHU = new Date('2026-10-05T00:00:00Z');

/** Personne n'est arrivé APRÈS le message : la loi rend `{kind:'room'}`. */
const participants = (): MongoDocument[] => [
  { id: 'p-hote', userId: 'u-hote', isActive: true, conversationId: CONV, role: 'creator', joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  // Le lecteur revenu sur la LISTE — il a quitté `conversation:<id>`.
  { id: 'p-liste', userId: 'u-liste', isActive: true, conversationId: CONV, role: 'member', joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  // L'invité au lien ÉCHU, arrivé AVANT le message : aucun plancher ne l'exclut.
  //
  // **Il est INSCRIT (`userId` non nul), et c'est la correction d'un défaut de
  // ce témoin relevé par l'audit adversarial.** La première rédaction le
  // modélisait anonyme (`userId: null`) — or `guestLinkWatch.schedule` COUPE la
  // socket d'un invité anonyme à l'échéance de son lien, donc le système fermait
  // déjà ce cas ailleurs. La population que `loadAdmittedAudience` documente
  // comme SANS AUCUNE BORNE est l'INSCRIT entré par lien, pour qui
  // `_authenticateJWTUser` appelle `guestLinkWatch.dispose`. Le témoin exerçait
  // donc le cas fermé et laissait le cas exposé non couvert.
  { id: 'p-echu', userId: 'u-echu', isActive: true, conversationId: CONV, role: 'member', joinedAt: AVANT, shareLinkId: 'lnk-echu', historyVisibleFrom: null },
  { id: 'p-parti', userId: 'u-parti', isActive: false, conversationId: CONV, role: 'member', joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-banni', userId: 'u-banni', isActive: true, conversationId: CONV, role: 'member', bannedAt: ECRIT, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
];

function prismaOf(rows: MongoDocument[]) {
  return {
    message: { findUnique: jest.fn(async () => ({ createdAt: ECRIT })), findFirst: jest.fn(async () => null) },
    userMessageDeletion: { findMany: async () => [] },
    participant: {
      findMany: jest.fn(async (args: any) =>
        rows.filter((row) => matchesMongoWhere(row, args.where)).slice(0, args.take ?? rows.length)),
    },
    conversationShareLink: {
      findMany: jest.fn(async () => [{ id: 'lnk-echu', expiresAt: ECHU, allowViewHistory: true }]),
    },
  };
}

describe('#20857 — les deux canaux « room directe » adressent l’audience ADMISE', () => {
  it('l’adresse porte la room du fil ET les rooms personnelles des participants ADMIS', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: NU });

    expect(audience.kind).toBe('ok');
    if (audience.kind !== 'ok') return;
    expect(adresse(audience.rooms)).toEqual([
      ROOMS.conversation(CONV),
      ROOMS.user('u-hote'),
      ROOMS.user('u-liste'),
    ]);
  });

  it('le lecteur revenu sur la LISTE est dans l’audience', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: NU });

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).toContain(ROOMS.user('u-liste'));
  });

  /**
   * Le volet de la famille #20855, et le plus grave des deux : la room du fil
   * est TOUJOURS amorcée, donc sans cette exclusion l'invité au lien échu
   * reçoit le texte par là, le fil ouvert.
   */
  it('l’invité au lien ÉCHU n’est PAS adressé, et sa room est RETIRÉE de la diffusion', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: NU });

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('u-echu'));
    expect([...audience.exceptRooms]).toContain(ROOMS.user('u-echu'));
  });

  it('un participant PARTI ou BANNI n’entre pas dans l’adresse', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: NU });

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('u-parti'));
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('u-banni'));
  });

  it('la cible amputée retire bien la room de l’invité échu', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: NU });
    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    const retirees: string[] = [];
    const cible = { emit: jest.fn(), except: (room: string | string[]) => { retirees.push(...[room].flat()); return cible; } };

    const servie = targetWithout(cible, audience.exceptRooms);

    expect(servie).not.toBeNull();
    expect(retirees).toContain(ROOMS.user('u-echu'));
  });

  it('sans aucun lien échu, aucune exclusion n’est posée', async () => {
    const sansEchu = participants().filter((p) => p.id !== 'p-echu');

    const audience = await flooredAudience(prismaOf(sansEchu) as never, CONV, MSG, undefined, { protection: NU });

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect([...audience.exceptRooms]).toEqual([]);
    expect(adresse(audience.rooms)).toContain(ROOMS.conversation(CONV));
  });

  /**
   * Audit adversarial — **une lecture INCOMPLÈTE se TAIT.**
   *
   * La première rédaction de ce témoin assertait que le repli rendait la room
   * du fil, c'est-à-dire la moitié qui ne peut pas NUIRE, et se taisait sur
   * celle qui ouvre une porte : `exceptRooms` revenait VIDE, donc l'invité au
   * lien échu — vivant, le fil ouvert — recevait la transcription. Les deux
   * moitiés ne se dégradent pas dans le même sens, et c'est ce que
   * `translationReaders` dit déjà de son propre complément.
   */
  it('une lecture d’audience TOMBÉE se tait, au lieu de sous-exclure', async () => {
    const prisma = prismaOf(participants());
    let lectures = 0;
    prisma.participant.findMany = jest.fn(async (args: any) => {
      lectures += 1;
      // La DEUXIÈME lecture est celle de l'audience : sur le verdict
      // `{kind:'room'}`, la loi sort après UNE lecture de suspects.
      if (lectures >= 2) throw new Error('mongo down');
      return participants().filter((row) => matchesMongoWhere(row, args.where)).slice(0, args.take ?? 99);
    }) as never;

    const audience = await flooredAudience(prisma as never, CONV, MSG, undefined, { protection: NU });

    expect(audience.kind).toBe('unknown');
  });

  /**
   * **Ce que ce fichier NE prouve PAS, et pourquoi** : la TRONCATURE au plafond
   * atteint la même branche (`complete === false`) que la panne ci-dessus, mais
   * elle n'est pas exercée ici. Il faudrait faire rendre au double plus de
   * lignes que la sonde (`cap + 1`, soit 50 001 par défaut), ou faire descendre
   * un `cap` depuis `flooredAudience` — c'est-à-dire élargir l'API de
   * production pour un témoin, ce que le dépôt a tranché en sens inverse
   * (#20440). La branche est couverte ; le second CHEMIN qui y mène ne l'est
   * pas, et c'est écrit plutôt que suggéré par un témoin qui ne crée pas sa
   * condition — la première rédaction en portait un, qui passait un `cap`
   * qu'aucun code ne lisait et n'assertait donc rien.
   */

  /**
   * Audit adversarial, constat BLOQUANT — un message PROTÉGÉ n'élargit pas.
   *
   * Mesuré sur l'arbre d'avant : pour un vocal à VUE UNIQUE, l'adresse passait
   * de `["conversation:<id>"]` à `["conversation:<id>", "user:…", "user:…"]`,
   * donc la transcription Whisper entière, ses segments, son analyse de
   * locuteur et l'URL NUE de la piste TTS atteignaient des rooms personnelles
   * qui ne les recevaient pas avant. La jumelle déclarée, sept lignes plus bas
   * dans la même fonction, met `transcription` à `null` pour ces mêmes rooms.
   */
  describe('un message PROTÉGÉ n’élargit pas (#20892)', () => {
    for (const [nom, protection] of [
      ['vue unique', { isViewOnce: true }],
      ['flouté', { isBlurred: true }],
      ['éphémère', { expiresAt: new Date('2026-12-01T00:00:00.000Z') }],
      ['supprimé', { deletedAt: new Date('2026-12-01T00:00:00.000Z') }],
      ['chiffré', { isEncrypted: true }],
    ] as const) {
      it(`${nom} : la room du fil SEULE`, async () => {
        const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG, undefined, { protection: { piece: SANS, carrier: { ...SANS, ...protection } } });

        if (audience.kind !== 'ok') throw new Error('audience irrésolue');
        expect(adresse(audience.rooms)).toEqual([ROOMS.conversation(CONV)]);
      });
    }

    it('FAIL-CLOSED — une protection NON LUE vaut protégée', async () => {
      const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);

      if (audience.kind !== 'ok') throw new Error('audience irrésolue');
      expect(adresse(audience.rooms)).toEqual([ROOMS.conversation(CONV)]);
    });

    it('aucune lecture d’audience n’est payée sous protection', async () => {
      const prisma = prismaOf(participants());

      await flooredAudience(prisma as never, CONV, MSG, undefined, { protection: { piece: SANS, carrier: { isViewOnce: true } } });

      // UNE seule : celle de la loi. L'audience n'est pas lue.
      expect((prisma.participant.findMany as jest.Mock).mock.calls.length).toBe(1);
    });
  });

  /** #21818 — la pièce et le message qui la porte se jugent chacun pour ce qu'il est. */
  describe('la pièce lue sur sa propre ligne (#21818)', () => {
    const PIECE = 'cccccccccccccccccccccccc';
    const audienceDe = async (message: MongoDocument | null, attachmentId = PIECE) => {
      const prisma = prismaOf(participants());
      const findUnique = async (args: any) => {
        if (!args.select?.conversationId) return { createdAt: ECRIT };
        if (!message) throw new Error('mongo down');
        const { attachments: pieces, ...porteur } = message as { attachments: MongoDocument[] };
        const demandees = args.select.attachments;
        const servie = (row: MongoDocument, select: Record<string, unknown>) =>
          Object.fromEntries(Object.entries(row).filter(([colonne]) => select[colonne]));
        return {
          ...servie(porteur, args.select),
          ...(demandees ? { attachments: pieces.filter((p) => p.id === demandees.where.id).map((p) => servie(p, demandees.select)) } : {}),
        };
      };
      prisma.message.findUnique = jest.fn(findUnique) as never;
      const { protection } = await flooredMessageContext(prisma as never, { messageId: MSG, attachmentId });
      const audience = await flooredAudience(prisma as never, CONV, MSG, undefined, { protection });
      if (audience.kind !== 'ok') throw new Error('audience irrésolue');
      return adresse(audience.rooms);
    };
    const messageDe = (porteur: MongoDocument, piece: MongoDocument = {}): MongoDocument => ({
      ...SANS, id: MSG, conversationId: CONV, effectFlags: 0, encryptionMode: null, ...porteur,
      attachments: [{ id: PIECE, isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null, ...piece }],
    });
    const ADMIS = [ROOMS.conversation(CONV), ROOMS.user('u-hote'), ROOMS.user('u-liste')];

    it.each(['server', 'hybrid'])('un vocal avec légende, %s : l’audience admise', async (encryptionMode) => {
      expect(await audienceDe(messageDe({ encryptionMode, isEncrypted: true }))).toEqual(ADMIS);
    });

    it.each<readonly [string, MongoDocument, MongoDocument]>([
      ['message e2ee', { encryptionMode: 'e2ee', isEncrypted: true }, {}],
      ['pièce chiffrée, message server', { encryptionMode: 'server', isEncrypted: true }, { isEncrypted: true, encryptionMode: 'server' }],
      ['pièce e2ee, message server', { encryptionMode: 'server' }, { encryptionMode: 'e2ee' }],
      ['pièce à vue unique', {}, { isViewOnce: true }],
      ['pièce floutée', {}, { isBlurred: true }],
      ['message à vue unique, server', { encryptionMode: 'server', isEncrypted: true, isViewOnce: true }, {}],
    ])('%s : la room du fil SEULE', async (_nom, porteur, piece) => {
      expect(await audienceDe(messageDe(porteur, piece))).toEqual([ROOMS.conversation(CONV)]);
    });

    it('une pièce qui n’est pas de ce message : la room du fil SEULE', async () => {
      expect(await audienceDe(messageDe({}), 'eeeeeeeeeeeeeeeeeeeeeeee')).toEqual([ROOMS.conversation(CONV)]);
    });

    it('une lecture tombée : la room du fil SEULE', async () => {
      expect(await audienceDe(null)).toEqual([ROOMS.conversation(CONV)]);
    });
  });
});
