/**
 * #20817 — un échec de jonction d'une room PERSONNELLE est RENDU, jamais avalé.
 *
 * Le site d'origine enveloppait `Promise.allSettled` d'un `try/catch` :
 *
 * ```ts
 * try {
 *   await Promise.allSettled([socket.join(ROOMS.user(id)), socket.join(ROOMS.feed(id))]);
 * } catch (error) {
 *   logger.error('failed to join personal rooms (JWT auth)', { error });
 * }
 * ```
 *
 * **`Promise.allSettled` ne rejette JAMAIS** : un `join` refusé est « settled
 * as rejected » et son issue est jetée, donc le `catch` ne peut pas se
 * déclencher et le `logger.error` ne sort jamais. La garde est
 * syntaxiquement présente et le collaborateur ne lève pas — la famille « une
 * garde conditionnée à ce qu'elle garde est un no-op » (cycle 96), dans la
 * variante qui la rend invisible.
 *
 * Ce module répond en LISANT les `PromiseSettledResult` un par un. Les deux
 * rooms ne se valent pas, et le verdict les nomme séparément : la room
 * `user:` décide des EXCLUSIONS de confidentialité (`exceptSeparated` porte
 * sur elle, #20338 / #20711), la room `feed:` n'est qu'une adresse de
 * LIVRAISON.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import type { Socket } from 'socket.io';

import { joinPersonalRoomsWithRetry } from '../join-personal-rooms';

const socketWith = (join: jest.Mock) => ({ join } as unknown as Socket);

const rejectingRooms = (...rooms: readonly string[]) =>
  jest.fn<any>().mockImplementation(async (room: string) => {
    if (rooms.includes(room)) throw new Error('adapter down');
  });

describe('#20817 — joinPersonalRoomsWithRetry', () => {
  it('rejoint les DEUX rooms personnelles, composées par le module', async () => {
    const join = jest.fn<any>().mockResolvedValue(undefined);

    const verdict = await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: 'aaaaaaaaaaaaaaaaaaaa0123',
      withFeedRoom: true,
    });

    expect(verdict).toEqual({ personalRoom: 'joined', feedRoom: 'joined' });
    expect(join.mock.calls.map(([room]) => room)).toEqual([
      'user:aaaaaaaaaaaaaaaaaaaa0123',
      'feed:aaaaaaaaaaaaaaaaaaaa0123',
    ]);
  });

  /**
   * LE témoin du lot : sous le site d'origine, cette mutation rendait un
   * verdict muet (rien n'était lu, rien ne sortait).
   */
  it('REND l échec définitif de la room personnelle au lieu de l avaler', async () => {
    const verdict = await joinPersonalRoomsWithRetry(
      socketWith(rejectingRooms('user:aaaaaaaaaaaaaaaaaaaa0123')),
      { personalRoomKey: 'aaaaaaaaaaaaaaaaaaaa0123', withFeedRoom: true },
    );

    expect(verdict).toEqual({ personalRoom: 'failed', feedRoom: 'joined' });
  });

  /**
   * Les deux rooms sont INDÉPENDANTES : un `feed:` échoué ne peut pas faire
   * refuser une socket dont la room d'exclusion est bien là, et réciproquement.
   */
  it('ne confond pas l échec de la room de FIL avec celui de la room personnelle', async () => {
    const verdict = await joinPersonalRoomsWithRetry(
      socketWith(rejectingRooms('feed:aaaaaaaaaaaaaaaaaaaa0123')),
      { personalRoomKey: 'aaaaaaaaaaaaaaaaaaaa0123', withFeedRoom: true },
    );

    expect(verdict).toEqual({ personalRoom: 'joined', feedRoom: 'failed' });
  });

  /**
   * Même réessai borné que la porte des conversations, et pour la même raison
   * (`joinConversationRoomsWithRetry`) : un refus transitoire de l'adaptateur
   * ne doit pas coûter une reconnexion.
   */
  it('rattrape un échec TRANSITOIRE par le réessai', async () => {
    let attempts = 0;
    const join = jest.fn<any>().mockImplementation(async (room: string) => {
      if (room.startsWith('user:')) {
        attempts += 1;
        if (attempts === 1) throw new Error('adapter down');
      }
    });

    const verdict = await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: 'aaaaaaaaaaaaaaaaaaaa0123',
      withFeedRoom: true,
    });

    expect(verdict.personalRoom).toBe('joined');
    expect(attempts).toBe(2);
  });

  /**
   * Le réessai est BORNÉ : un adaptateur définitivement cassé ne tient pas la
   * poignée de main ouverte indéfiniment.
   */
  it('borne ses tentatives', async () => {
    const join = rejectingRooms('user:aaaaaaaaaaaaaaaaaaaa0123');

    await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: 'aaaaaaaaaaaaaaaaaaaa0123',
      withFeedRoom: true,
    });

    expect(join.mock.calls.filter(([room]) => String(room).startsWith('user:')).length).toBe(3);
  });

  /**
   * La porte INVITÉE n'a pas de room de fil (un invité de lien ne lit aucun
   * fil social). Le verdict le DIT — `'not-requested'`, jamais `'joined'` :
   * « je ne l'ai pas demandée » et « je l'ai eue » se lisent pareil au site
   * d'appel et ne disent pas la même chose, et c'est le `[]` contre
   * `undefined` de `joinUserConversations` (#16687) rejoué sur une room.
   */
  it('ne joint aucune room de fil quand elle n est pas demandée, et le DIT', async () => {
    const join = jest.fn<any>().mockResolvedValue(undefined);

    const verdict = await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: 'anon-123',
      withFeedRoom: false,
    });

    expect(verdict).toEqual({ personalRoom: 'joined', feedRoom: 'not-requested' });
    expect(join.mock.calls.map(([room]) => room)).toEqual(['user:anon-123']);
  });
});

describe('#20817 — une clé vide ne se joint pas', () => {
  /**
   * `ROOMS.user('')` rend `'user:'`, le PRÉFIXE dont
   * `separatedCompanionSpectators` dérive l'identité d'un lecteur depuis ses
   * rooms : y admettre une socket lui donnerait un lecteur d'identifiant vide.
   * Les deux portes tirent leur clé d'une ligne lue en base, donc le cas ne se
   * présente pas — c'est un piège qu'on désarme, pas une panne qu'on répare.
   */
  it('refuse sans rien joindre', async () => {
    const join = jest.fn<any>().mockResolvedValue(undefined);

    const verdict = await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: '',
      withFeedRoom: true,
    });

    expect(verdict).toEqual({ personalRoom: 'failed', feedRoom: 'failed' });
    expect(join).not.toHaveBeenCalled();
  });

  /**
   * La garde teste la forme FALSY, pas `=== ''`, et ce témoin la tient :
   * `ROOMS.user(undefined)` rend `'user:undefined'` — une room PARTAGÉE par
   * toutes les sockets dans ce cas, donc une diffusion CROISÉE, strictement
   * pire qu'une room vide. L'ancien code couvrait ce cas
   * (`if (user.id && typeof user.id === 'string')`) ; le rétrécir pour
   * économiser un `if` l'aurait perdu. Le `as` est le prix d'un témoin qui
   * exerce ce que le type interdit déjà.
   */
  it('refuse aussi une clé absente, qui composerait une room PARTAGÉE', async () => {
    const join = jest.fn<any>().mockResolvedValue(undefined);

    const verdict = await joinPersonalRoomsWithRetry(socketWith(join), {
      personalRoomKey: undefined as unknown as string,
      withFeedRoom: false,
    });

    expect(verdict).toEqual({ personalRoom: 'failed', feedRoom: 'not-requested' });
    expect(join).not.toHaveBeenCalled();
  });
});
