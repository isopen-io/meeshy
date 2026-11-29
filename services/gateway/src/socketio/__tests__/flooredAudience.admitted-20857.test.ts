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

import { flooredAudience, targetWithout } from '../flooredAudience';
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
  { id: 'p-echu', userId: null, isActive: true, conversationId: CONV, role: 'member', joinedAt: AVANT, shareLinkId: 'lnk-echu', historyVisibleFrom: null },
  { id: 'p-parti', userId: 'u-parti', isActive: false, conversationId: CONV, role: 'member', joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
  { id: 'p-banni', userId: 'u-banni', isActive: true, conversationId: CONV, role: 'member', bannedAt: ECRIT, joinedAt: AVANT, shareLinkId: null, historyVisibleFrom: null },
];

function prismaOf(rows: MongoDocument[]) {
  return {
    message: { findUnique: jest.fn(async () => ({ createdAt: ECRIT })), findFirst: jest.fn(async () => null) },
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
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);

    expect(audience.kind).toBe('ok');
    if (audience.kind !== 'ok') return;
    expect(adresse(audience.rooms)).toEqual([
      ROOMS.conversation(CONV),
      ROOMS.user('u-hote'),
      ROOMS.user('u-liste'),
    ]);
  });

  it('le lecteur revenu sur la LISTE est dans l’audience', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).toContain(ROOMS.user('u-liste'));
  });

  /**
   * Le volet de la famille #20855, et le plus grave des deux : la room du fil
   * est TOUJOURS amorcée, donc sans cette exclusion l'invité au lien échu
   * reçoit le texte par là, le fil ouvert.
   */
  it('l’invité au lien ÉCHU n’est PAS adressé, et sa room est RETIRÉE de la diffusion', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('p-echu'));
    expect([...audience.exceptRooms]).toContain(ROOMS.user('p-echu'));
  });

  it('un participant PARTI ou BANNI n’entre pas dans l’adresse', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('u-parti'));
    expect(adresse(audience.rooms)).not.toContain(ROOMS.user('u-banni'));
  });

  it('la cible amputée retire bien la room de l’invité échu', async () => {
    const audience = await flooredAudience(prismaOf(participants()) as never, CONV, MSG);
    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    const retirees: string[] = [];
    const cible = { emit: jest.fn(), except: (room: string) => { retirees.push(room); return cible; } };

    const servie = targetWithout(cible, audience.exceptRooms);

    expect(servie).not.toBeNull();
    expect(retirees).toContain(ROOMS.user('p-echu'));
  });

  it('sans aucun lien échu, aucune exclusion n’est posée', async () => {
    const sansEchu = participants().filter((p) => p.id !== 'p-echu');

    const audience = await flooredAudience(prismaOf(sansEchu) as never, CONV, MSG);

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect([...audience.exceptRooms]).toEqual([]);
    expect(adresse(audience.rooms)).toContain(ROOMS.conversation(CONV));
  });

  /**
   * Le repli : une lecture d'audience qui TOMBE ne doit pas rendre l'audience
   * plus ÉTROITE que ce qu'elle était avant ce lot — la room du fil est
   * toujours amorcée par `conversationAudienceRooms`.
   */
  it('une lecture d’audience tombée replie sur la room du fil, jamais sur rien', async () => {
    const prisma = prismaOf(participants());
    let lectures = 0;
    prisma.participant.findMany = jest.fn(async (args: any) => {
      lectures += 1;
      if (lectures >= 2) throw new Error('mongo down');
      return participants().filter((row) => matchesMongoWhere(row, args.where)).slice(0, args.take ?? 99);
    }) as never;

    const audience = await flooredAudience(prisma as never, CONV, MSG);

    if (audience.kind !== 'ok') throw new Error('audience irrésolue');
    expect(adresse(audience.rooms)).toEqual([ROOMS.conversation(CONV)]);
  });
});
