import { describe, expect, test } from 'bun:test';

import { createJoinFlights } from './join-flights';

const JOINED = { ok: true } as const;
const REFUSED = { ok: false, code: 'CALL_ENDED' } as const;
/* La passerelle met un code à TOUTE exception de `call:join` (`parseCallHandlerError`) :
   ceux-ci ne disent RIEN de l'appel, et l'un d'eux est levé APRÈS la création de la
   participation (« Participant not found after joining », `CallEventsHandler`). */
const REFUS_SANS_PREUVE = ['RATE_LIMIT_EXCEEDED', 'INTERNAL', 'VALIDATION_ERROR', 'Participant not found after joining'] as const;
/* Ceux-là PROUVENT qu'il n'y a plus rien à quitter. */
const REFUS_QUI_PROUVE = ['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE'] as const;
const NO_ACK = { ok: false, code: 'NO_ACK' } as const;

describe('les jointures en vol', () => {
  test('une jointure qui n’a pas été abandonnée rend la main à son hôte', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'current', depart: null });
  });

  test('rien en vol : un raccroché n’est pas différé', () => {
    expect(createJoinFlights().abandon('call:end')).toBe(false);
  });

  test('une jointure abandonnée doit son départ une fois l’accusé positif reçu', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.abandon('call:end')).toBe(true);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un accusé absent vaut une admission possible : le départ part', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:leave');
    expect(flights.settle(ticket, NO_ACK, null)).toEqual({ kind: 'abandoned', depart: 'call:leave' });
  });

  test('un refus ne crée aucune participation : aucun départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, REFUSED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('le même appel vivant de nouveau : l’accusé abandonné ne le quitte pas', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un autre appel vivant n’efface pas le départ dû au premier', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(ticket, JOINED, 'call-9')).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('un départ ne se règle qu’une fois', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(ticket, JOINED, null);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une fin PROUVÉE oublie la jointure en vol sans lui devoir de départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.forget();
    expect(flights.abandon('call:end')).toBe(false);
    expect(flights.settle(ticket, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('deux jointures abandonnées du même appel : un seul départ, au règlement de la dernière', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure d’un autre appel ne retient pas le départ dû', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    flights.begin('call-9');
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('accusés inversés : le départ attend le règlement de la première jointure', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure admise suffit : le refus de la suivante ne retire pas le départ', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe qui aboutit annule le départ, même réglée avant l’accusé abandonné', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(second, JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('une rejointe refusée rend le départ dû par la jointure abandonnée admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(first, JOINED, 'call-7')).toEqual({ kind: 'abandoned', depart: null });
    expect(flights.settle(second, REFUSED, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une admission déjà comptée survit au raccroché de la rejointe suivante', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.settle(first, JOINED, 'call-7');
    flights.abandon('call:end');
    expect(flights.settle(second, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une rejointe sans accusé ne vaut pas rejointe : la participation admise est quittée', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.settle(first, JOINED, 'call-7');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une rejointe aboutie puis quittée n’efface pas le départ d’une jointure abandonnée ensuite', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(flights.begin('call-7'), JOINED, 'call-7');
    const third = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, REFUSED, null);
    expect(flights.settle(third, JOINED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure oubliée par une fin prouvée ne compte pas comme admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.forget();
    flights.settle(first, REFUSED, null);
    expect(flights.settle(second, JOINED, null)).toEqual({ kind: 'abandoned', depart: null });
  });

  test('un départ réglé ne se redoit pas à la jointure suivante du même appel', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.abandon('call:end');
    flights.settle(first, JOINED, null);
    flights.settle(second, JOINED, null);
    const third = flights.begin('call-7');
    expect(flights.settle(third, REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
});

/**
 * **UNE JOINTURE EN VOL DOIT SON DÉPART, SAUF PREUVE QUE L'APPEL EST FINI** (#23429).
 *
 * `admitted` ne reconnaissait que deux issues comme « la passerelle a pu admettre la
 * jointure » : un accusé positif, et l'absence d'accusé. Or la passerelle met un code à
 * TOUTE exception de `call:join` (`parseCallHandlerError`,
 * `services/gateway/src/socketio/utils/call-error-parsing.ts`) — `RATE_LIMIT_EXCEEDED`,
 * `INTERNAL`, `VALIDATION_ERROR`, et « Participant not found after joining », levé APRÈS
 * que `joinCall` a créé la participation. Raccroché pendant l'attente, puis l'un de ces
 * refus : aucun `call:end` ne partait. L'appelant sonnait jusqu'au délai, le journal
 * disait « manqué », et une participation fantôme restait jusqu'au balayage des
 * battements (~120 s).
 *
 * Le défaut n'est donc pas une liste trop courte : c'est le SENS du défaut. On renonce au
 * départ dû seulement quand la passerelle a PROUVÉ qu'il n'y a plus rien à quitter.
 */
describe('le départ dû d’une jointure abandonnée, face au refus de la passerelle', () => {
  for (const code of REFUS_SANS_PREUVE)
    test(`« ${code} » ne prouve rien de l’appel : le départ dû part`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
    });

  for (const code of REFUS_QUI_PROUVE)
    test(`« ${code} » prouve qu’il n’y a plus rien à quitter : aucun départ`, () => {
      const flights = createJoinFlights();
      const ticket = flights.begin('call-7');
      flights.abandon('call:end');
      expect(flights.settle(ticket, { ok: false, code }, null)).toEqual({ kind: 'abandoned', depart: null });
    });

  test('un refus sans preuve sur une jointure JAMAIS abandonnée ne doit aucun départ — rien n’a été quitté', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, { ok: false, code: 'INTERNAL' }, null)).toEqual({ kind: 'current', depart: null });
  });
});
