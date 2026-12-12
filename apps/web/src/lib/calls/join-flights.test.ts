import { describe, expect, test } from 'bun:test';

import { createJoinFlights } from './join-flights';

const JOINED = { ok: true } as const;
const REFUSED = { ok: false, code: 'CALL_ENDED' } as const;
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

  test('une fin du moteur oublie la jointure en vol sans lui devoir de départ', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    flights.clear();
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

  test('une jointure oubliée par la fin du moteur ne compte pas comme admise', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    flights.clear();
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
  test('une jointure courante sans accusé doit son départ : la passerelle a pu l’admettre (#22437)', () => {
    const flights = createJoinFlights();
    const ticket = flights.begin('call-7');
    expect(flights.settle(ticket, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: 'call:end' });
  });

  test('une jointure courante refusée ou admise ne doit aucun départ', () => {
    const flights = createJoinFlights();
    expect(flights.settle(flights.begin('call-7'), REFUSED, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(flights.begin('call-7'), JOINED, 'call-7')).toEqual({ kind: 'current', depart: null });
  });

  test('une jointure courante sans accusé attend le dernier accusé du même appel, puis part une fois', () => {
    const flights = createJoinFlights();
    const first = flights.begin('call-7');
    flights.abandon('call:end');
    const second = flights.begin('call-7');
    expect(flights.settle(second, NO_ACK, 'call-7')).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(first, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:end' });
  });

  test('une jointure courante sans accusé, réglée, ne se redoit pas', () => {
    const flights = createJoinFlights();
    flights.settle(flights.begin('call-7'), NO_ACK, 'call-7');
    expect(flights.settle(flights.begin('call-7'), REFUSED, null)).toEqual({ kind: 'current', depart: null });
  });
});

describe('le départ dû d’une jointure courante perdue (#22437)', () => {
  test('il garde l’événement choisi au raccroché d’une jointure du même appel encore en vol', () => {
    const flights = createJoinFlights();
    const abandoned = flights.begin('call-7');
    flights.abandon('call:leave');
    const lost = flights.begin('call-7');
    expect(flights.settle(lost, NO_ACK, null)).toEqual({ kind: 'current', depart: null });
    expect(flights.settle(abandoned, REFUSED, null)).toEqual({ kind: 'abandoned', depart: 'call:leave' });
  });
});
