import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative, sep } from 'path';

import { isHandWrittenSource, walk } from '../../__tests__/helpers/file-size-sweep';
import { reactionAudienceTarget } from '../reactionAudience';

/**
 * #20989 — UN PAIR CONNECTÉ QUI A FERMÉ LE FIL N'ÉTAIT ATTEINT PAR AUCUN DES
 * DEUX CANAUX.
 *
 * La chaîne, en trois faits mesurés dans la source :
 *
 *  1. les émetteurs de réaction n'adressaient que `conversation:<id>` ;
 *  2. un client QUITTE délibérément cette room en fermant le fil
 *     (`ConversationHandler.handleConversationLeave` fait `socket.leave`, que
 *     le SDK iOS émet à la fermeture) ;
 *  3. un départ délibéré ne pose AUCUN marqueur d'injoignabilité — les seuls
 *     écrivains de `unreachableConversations` sont des ÉCHECS de jonction.
 *
 * Donc, dans `offlineParticipantQueue` : connecté + rien qui le dise
 * injoignable ⇒ `reachableHere` vrai ⇒ `continue` ⇒ **aucune entrée de file**.
 * Et hors de la room ⇒ **aucune émission**. Il n'y a pas de troisième canal :
 * ses comptes de réactions en cache restaient faux jusqu'à la réouverture du
 * fil.
 *
 * Ce que ces témoins gardent, c'est la PROPRIÉTÉ de l'adresse — la room de
 * conversation ne se perd jamais, les rooms personnelles s'y ajoutent — et les
 * deux replis, qui doivent tous deux rendre l'adresse d'AVANT le lot plutôt que
 * de rétrécir.
 *
 * @jest-environment node
 */

const CONV = 'conv-20989';
const MSG = 'msg-20989';

const prismaWith = (rows: unknown, options: { readonly throws?: boolean } = {}) => ({
  userMessageDeletion: { findMany: jest.fn(async () => []) },
  participant: {
    findMany: jest.fn(async (_args: unknown) => {
      if (options.throws) throw new Error('mongo down');
      return rows;
    }),
  },
});

const roomsOf = (target: string | string[]): readonly string[] =>
  Array.isArray(target) ? target : [target];

describe('#20989 — l’adresse d’une diffusion de réaction', () => {
  it('ajoute la room PERSONNELLE de chaque participant vivant à la room de conversation', async () => {
    const prisma = prismaWith([
      { id: 'p-alice', userId: 'u-alice' },
      { id: 'p-bob', userId: 'u-bob' },
    ]);

    const rooms = roomsOf(await reactionAudienceTarget(prisma as never, CONV, { about: MSG }));

    // C'est `user:u-bob` qui atteint Bob quand il a fermé le fil : sa socket
    // rejoint cette room à l'authentification et ne la quitte jamais pour un
    // fil.
    expect(rooms).toEqual([`conversation:${CONV}`, 'user:u-alice', 'user:u-bob']);
  });

  it('adresse un participant SANS COMPTE par son `Participant.id`', async () => {
    const prisma = prismaWith([{ id: 'p-invite', userId: null }]);

    // `userId ?? id` : un invité de lien a bien une room personnelle, et
    // l'adresser par `userId` seul sauterait une room qui existe.
    expect(roomsOf(await reactionAudienceTarget(prisma as never, CONV, { about: MSG }))).toContain('user:p-invite');
  });

  it('lit sous la loi d’audience — `PARTICIPATION_VIVANTE`, et bornée', async () => {
    const prisma = prismaWith([]);

    await reactionAudienceTarget(prisma as never, CONV, { about: MSG });

    const args = prisma.participant.findMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      select: Record<string, unknown>;
      take?: number;
    };
    expect(args.where).toMatchObject({ conversationId: CONV, isActive: true });
    // La garde de BANNISSEMENT, dans la forme que la loi partagée écrit.
    expect(JSON.stringify(args.where)).toContain('bannedAt');
    // La projection est celle des deux identités d'une room, et rien d'autre :
    // cette charge ne porte que des ids, elle n'a aucun contenu à résoudre.
    expect(args.select).toEqual({ id: true, userId: true });
    expect(args.take).toBeGreaterThan(0);
  });

  it('replie sur la room de conversation SEULE quand la lecture TOMBE — jamais sur rien', async () => {
    const onError = jest.fn();
    const prisma = prismaWith([], { throws: true });

    const target = await reactionAudienceTarget(prisma as never, CONV, { about: MSG, onError });

    // Le comportement d'AVANT le lot, exactement. Élargir une adresse ne doit
    // jamais pouvoir la rétrécir : une panne de lecture rend ce qu'on avait,
    // pas moins.
    expect(target).toBe(`conversation:${CONV}`);
    expect(onError).toHaveBeenCalled();
  });

  it('replie de même sur une conversation SANS participant vivant', async () => {
    // `[]` avec `complete: true` est une AFFIRMATION (« personne »), et elle
    // rend la même adresse qu'une panne — la distinction ne change rien ICI,
    // et c'est pour cela que `loadLiveAudience` la porte pour ses autres
    // consommateurs, pas pour celui-ci.
    expect(await reactionAudienceTarget(prismaWith([]) as never, CONV, { about: MSG })).toBe(`conversation:${CONV}`);
  });
});

/**
 * L'INVENTAIRE PAR SITE de l'adresse, et pourquoi il remplace un témoin de
 * comportement chez `ReactionHandler`.
 *
 * Ce lot avait d'abord posé un témoin behavioural dans
 * `handlers/__tests__/ReactionHandler.test.ts`. Ce fichier est **gelé à sa
 * mesure exacte** par le cliquet des suites (1015), qui interdit qu'il remonte :
 * la place n'existait pas, et raboter des commentaires une ligne à la fois pour
 * la fabriquer est le mauvais usage de la contrainte. Le budget décide **où** la
 * garde vit, pas si elle existe.
 *
 * Le remplacement est strictement plus LARGE que ce qu'il remplace : il couvre
 * les TROIS émetteurs d'un coup, et le quatrième qui viendra.
 *
 * Il garde la propriété par l'autre bout — **qui ÉMET un événement de la famille
 * des réactions doit nommer `reactionAudienceTarget`** — parce que c'est le seul
 * discriminant qui ne dépend pas du harnais de chaque site. Un site qui réécrit
 * `ROOMS.conversation(...)` à la main reparaît ici avant d'avoir perdu une
 * seule réaction.
 */
describe('#20989 — l’inventaire par SITE de l’adresse d’une réaction', () => {
  const SRC = join(__dirname, '../..');

  /** Les familles dont l'adresse est gouvernée par ce lot. */
  const FAMILIES = [
    'SERVER_EVENTS.REACTION_ADDED',
    'SERVER_EVENTS.REACTION_REMOVED',
    'SERVER_EVENTS.ATTACHMENT_REACTION_ADDED',
    'SERVER_EVENTS.ATTACHMENT_REACTION_REMOVED',
  ] as const;

  /**
   * Les sites qui NOMMENT une de ces familles **sans** gouverner d'adresse, et
   * leur raison. La distinction « ÉMET » / « DÉCLARE » se porte en DONNÉE,
   * comme au cliquet de #20982 — un prédicat qui tentait de la deviner comptait
   * `serverEmit.ts` parmi les émetteurs, parce qu'il DÉFINIT `emitServerEvent`
   * et nomme la famille dans un type. Deviner une intention depuis un texte
   * fabrique des verdicts ; une liste avec ses raisons se relit.
   */
  const DECLARES_ONLY: Readonly<Record<string, string>> = {
    'socketio/queuedEventContract.ts': 'la carte famille de file → nom sur le fil, aucune émission',
    'socketio/serverEmit.ts': 'la PORTE elle-même : elle définit `emitServerEvent` et type la famille',
  };

  const productionFiles = (): readonly string[] =>
    walk(SRC, isHandWrittenSource).map((path) => relative(SRC, path).split(sep).join('/'));

  it('voit un corpus substantiel — sinon un balayage vide passerait au vert', () => {
    expect(productionFiles().length).toBeGreaterThan(500);
  });

  it('tout site qui NOMME une famille de réaction gouverne son adresse, ou dit pourquoi il n’a pas à le faire', () => {
    const fautifs = productionFiles().filter((site) => {
      const text = readFileSync(join(SRC, site), 'utf8');
      if (!FAMILIES.some((family) => text.includes(family))) return false;
      if (DECLARES_ONLY[site] !== undefined) return false;
      return !text.includes('reactionAudienceTarget');
    });

    expect(fautifs).toEqual([]);
  });

  it('chaque entrée de la liste blanche nomme bien une famille — une entrée POURRIE rend le cliquet plus permissif en silence', () => {
    const mortes = Object.keys(DECLARES_ONLY).filter((site) => {
      const text = readFileSync(join(SRC, site), 'utf8');
      return !FAMILIES.some((family) => text.includes(family));
    });

    expect(mortes).toEqual([]);
  });

  it('les trois émetteurs connus le nomment — un inventaire qui a POURRI est plus permissif en silence', () => {
    const porteurs = [
      'socketio/handlers/ReactionHandler.ts',
      'socketio/handlers/AttachmentReactionHandler.ts',
      'socketio/broadcastReactionMutation.ts',
    ];

    const muets = porteurs.filter((site) => !readFileSync(join(SRC, site), 'utf8').includes('reactionAudienceTarget'));
    expect(muets).toEqual([]);
  });
});
