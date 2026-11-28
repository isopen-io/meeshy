/**
 * #20824 — l'audience de `message:edited` ne dépend plus du TRANSPORT.
 *
 * ─── Le défaut ───────────────────────────────────────────────────────────────
 *
 * `emitEditedToReaders` adressait `ROOMS.conversation(id)` SEULE sur ses trois
 * branches de room, et le plan signé par lecteur faisait DOUBLE EMPLOI : il
 * décidait la signature des URL *et* les rooms de destination. Or le plan sort
 * `null` dès que la charge ne porte aucune pièce — ce qui est le cas des TROIS
 * routes REST d'édition, dont la relecture ne charge que `sender` (mesuré :
 * `include: { sender }` dans `messages-writes.ts`, `+ replyTo` dans
 * `messages-advanced-edit.ts`) — pendant que le transport SOCKET les charge
 * (`attachmentSocketSelect`). **La même édition prenait donc deux audiences
 * selon le transport qui la portait.**
 *
 * Conséquence : un lecteur revenu sur la LISTE a quitté `conversation:<id>` et
 * garde `user:<id>`. Il a reçu le `message:new` (par lecteur, rooms
 * personnelles) ; il ne recevait pas l'édition REST. La file hors ligne ne le
 * rattrape pas — elle saute les comptes CONNECTÉS — et le fil web tourne sous
 * `staleTime: Infinity` : sa bulle gardait la légende d'AVANT, indéfiniment.
 * **Le cas où une édition est une RÉDACTION est exactement celui qui coûte.**
 *
 * ─── Pourquoi c'est resté invisible quatre lots de suite ─────────────────────
 *
 * Les QUATRE familles d'ids (`deleted`, `expired`, `pinned`, `unpinned`) ont
 * reçu ce correctif (#18556, #19943, #20007) et `edited` en est resté dehors,
 * sur cette justification écrite au site d'appel : « ces charges ne portent que
 * des ids, jamais de contenu (c'est ce qui rend l'arbitrage simple, et ce qui le
 * distingue de l'édition, gardée par `readership`) ».
 *
 * **`readership` garde QUI A LE DROIT de lire, jamais QUELLES ROOMS sont
 * adressées.** La phrase est vraie de la confidentialité et muette sur
 * l'audience ; elle a tenu la question hors du champ pendant que les quatre
 * voisines l'ouvraient. Et `MessageHandler.ts` l'énonçait comme un FAIT
 * acquis — « `message:edited` ne fan que là » — pour justifier un éventail
 * `mention:created` séparé vers les rooms personnelles.
 *
 * ─── La réparation, et pourquoi elle ne coûte pas une lecture de plus ────────
 *
 * `translationReaders` CALCULE DÉJÀ `rooms` — les rooms personnelles des
 * lecteurs ADMIS — et `blockedReaderKeys` n'en gardait que
 * `excludedQueueKeys`. `message:translation`, même loi et même famille de
 * contenu, les consomme depuis toujours (`deliverTextTranslation.ts`).
 * `message:edited` était le seul consommateur de cette loi à jeter la moitié de
 * sa réponse.
 *
 * Reste le cas `{kind:'room'}` — personne sous plancher, donc la loi
 * court-circuite avant de nommer quiconque : là, l'audience se lit comme celle
 * des quatre voisines (`loadLiveAudience`).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { editedAudienceRooms } from '../editedAudience';
import { LIVE_AUDIENCE_SCAN_CAP } from '../conversationAudienceRooms';
import { liveParticipantTable, type LiveParticipantTableHooks } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';

const CONV = '507f1f77bcf86cd799439011';
const ROOM = ROOMS.conversation(CONV);

const BANNED_AT = new Date('2026-11-01T00:00:00.000Z');

const participants = (): MongoDocument[] => [
  { id: 'p-hote', userId: 'u-hote', conversationId: CONV, isActive: true },
  { id: 'p-list', userId: 'u-list', conversationId: CONV, isActive: true },
  // Un invité SANS compte : sa room personnelle est `user:<Participant.id>`.
  { id: 'p-guest', userId: null, conversationId: CONV, isActive: true },
  { id: 'p-gone', userId: 'u-gone', conversationId: CONV, isActive: false },
  { id: 'p-banned', userId: 'u-banned', conversationId: CONV, isActive: true, bannedAt: BANNED_AT },
];

const prismaOf = (rows: MongoDocument[], hooks?: LiveParticipantTableHooks) => ({
  participant: liveParticipantTable(rows, hooks),
});

const asList = (rooms: string | readonly string[]): string[] =>
  Array.isArray(rooms) ? [...rooms] : [rooms as string];

describe('editedAudienceRooms — `{kind:"room"}` : la room du fil ET les rooms personnelles', () => {
  it('adresse les rooms personnelles des participants VIVANTS, pas la seule room de conversation', async () => {
    const prisma = prismaOf(participants());

    const rooms = asList(await editedAudienceRooms(prisma as never, CONV, { kind: 'room' }));

    expect(rooms).toEqual(
      expect.arrayContaining([ROOM, 'user:u-hote', 'user:u-list', 'user:p-guest']),
    );
  });

  it('n’adresse ni un participant PARTI ni un participant BANNI', async () => {
    const prisma = prismaOf(participants());

    const rooms = asList(await editedAudienceRooms(prisma as never, CONV, { kind: 'room' }));

    expect(rooms).not.toContain('user:u-gone');
    expect(rooms).not.toContain('user:u-banned');
  });

  it('une lecture qui LÈVE replie sur la room de conversation — jamais sur rien', async () => {
    const onError = jest.fn();
    const prisma = prismaOf(participants(), {
      onRead: () => {
        throw new Error('participant.findMany down');
      },
    });

    const rooms = asList(await editedAudienceRooms(prisma as never, CONV, { kind: 'room' }, onError));

    expect(rooms).toEqual([ROOM]);
    expect(onError).toHaveBeenCalled();
  });

  it('borne son balayage comme les quatre familles voisines', async () => {
    const prisma = prismaOf(participants());

    await editedAudienceRooms(prisma as never, CONV, { kind: 'room' });

    expect(prisma.participant.lastArgs()).toMatchObject({ take: LIVE_AUDIENCE_SCAN_CAP + 1 });
  });
});

describe('editedAudienceRooms — `{kind:"readers"}` : les rooms que la LOI a déjà nommées', () => {
  const readers = {
    kind: 'readers' as const,
    rooms: ['user:u-hote', 'user:p-guest'],
    excludedQueueKeys: new Set(['p-invite']),
  };

  it('sert les rooms des lecteurs ADMIS, la room du fil comprise', async () => {
    const prisma = prismaOf(participants());

    const rooms = asList(await editedAudienceRooms(prisma as never, CONV, readers));

    expect(rooms).toEqual(expect.arrayContaining([ROOM, 'user:u-hote', 'user:p-guest']));
  });

  it('ne nomme JAMAIS la room d’un lecteur sous plancher', async () => {
    const prisma = prismaOf(participants());

    const rooms = asList(await editedAudienceRooms(prisma as never, CONV, readers));

    expect(rooms).not.toContain('user:p-invite');
  });

  /**
   * Le point de COÛT, et c'est lui qui distingue cette branche de l'autre : la
   * loi a déjà payé ses lectures pour nommer `rooms`. Les redemander à
   * `loadLiveAudience` serait un balayage de plus par édition — et un
   * ensemble PLUS LARGE que celui que la loi vient d'autoriser.
   */
  it('ne relit RIEN : la loi a déjà nommé ses lecteurs', async () => {
    const prisma = prismaOf(participants());

    await editedAudienceRooms(prisma as never, CONV, readers);

    expect(prisma.participant.reads()).toBe(0);
  });

  it('ne double pas la room de conversation quand la loi la nomme aussi', async () => {
    const prisma = prismaOf(participants());

    const rooms = asList(
      await editedAudienceRooms(prisma as never, CONV, { ...readers, rooms: [ROOM, 'user:u-hote'] }),
    );

    expect(rooms.filter((room) => room === ROOM)).toHaveLength(1);
  });
});
