import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_WINDOWS,
  isNeutralDay,
  neutralDaysIn,
  overlapsNeutralWindow,
  restedDay,
} from '../utils/neutral-days';

describe('la coupure de production du 22 au 30 novembre 2026 (#21187)', () => {
  it('est déclarée une seule fois, en instants UTC', () => {
    expect(NEUTRAL_WINDOWS).toEqual([{ start: '2026-11-22T19:55:00.000Z', end: '2026-11-30T10:29:00.000Z' }]);
  });

  it('rend neutres, en UTC, tous les jours qu’elle touche, le 22 et le 30 compris', () => {
    expect(neutralDaysIn('UTC')).toEqual([{ from: '2026-11-22', until: '2026-11-30' }]);
    expect(neutralDaysIn(null)).toEqual([{ from: '2026-11-22', until: '2026-11-30' }]);
  });

  it('lit les jours dans le fuseau du compte : à Tokyo, la coupure commence le 23 au matin', () => {
    expect(neutralDaysIn('Asia/Tokyo')).toEqual([{ from: '2026-11-23', until: '2026-11-30' }]);
    expect(isNeutralDay('2026-11-22', 'Asia/Tokyo')).toBe(false);
    expect(isNeutralDay('2026-11-23', 'Asia/Tokyo')).toBe(true);
  });

  it('à Honolulu, la reprise tombe le 30 à 0 h 29 : le 30 reste neutre ; à Pago Pago, elle tombe le 29', () => {
    expect(neutralDaysIn('Pacific/Honolulu')).toEqual([{ from: '2026-11-22', until: '2026-11-30' }]);
    expect(neutralDaysIn('Pacific/Pago_Pago')).toEqual([{ from: '2026-11-22', until: '2026-11-29' }]);
  });

  it('retombe sur UTC devant un fuseau illisible', () => {
    expect(neutralDaysIn('Pas/Un_Fuseau')).toEqual([{ from: '2026-11-22', until: '2026-11-30' }]);
  });

  it('dit si un intervalle d’instants touche la coupure', () => {
    expect(overlapsNeutralWindow(new Date('2026-11-16T00:00:00Z'), new Date('2026-11-23T00:00:00Z'))).toBe(true);
    expect(overlapsNeutralWindow(new Date('2026-11-30T00:00:00Z'), new Date('2026-12-07T00:00:00Z'))).toBe(true);
    expect(overlapsNeutralWindow(new Date('2026-11-09T00:00:00Z'), new Date('2026-11-16T00:00:00Z'))).toBe(false);
    expect(overlapsNeutralWindow(new Date('2026-12-07T00:00:00Z'), new Date('2026-12-14T00:00:00Z'))).toBe(false);
  });
});

describe('restedDay — un jour neutre n’est ni gagné ni manqué', () => {
  const outage = [{ from: '2026-11-22', until: '2026-11-30' }];

  it('avance le dernier jour des jours neutres qui le suivent, jusqu’à `through`', () => {
    expect(restedDay({ day: '2026-11-22', through: '2026-11-29', ranges: outage })).toBe('2026-11-29');
    expect(restedDay({ day: '2026-11-22', through: '2026-12-01', ranges: outage })).toBe('2026-11-30');
    expect(restedDay({ day: '2026-11-21', through: '2026-11-29', ranges: outage })).toBe('2026-11-29');
  });

  it('ne compte qu’une fois un jour couvert par deux plages', () => {
    const ranges = [...outage, { from: '2026-11-28', until: '2026-12-03' }];
    expect(restedDay({ day: '2026-11-21', through: '2026-12-05', ranges })).toBe('2026-12-03');
  });

  it('ne touche ni à un jour absent, ni à un jour postérieur aux plages', () => {
    expect(restedDay({ day: null, through: '2026-12-01', ranges: outage })).toBeNull();
    expect(restedDay({ day: '2026-11-30', through: '2026-12-02', ranges: outage })).toBe('2026-11-30');
    expect(restedDay({ day: '2026-11-20', through: '2026-11-20', ranges: outage })).toBe('2026-11-20');
  });
});
