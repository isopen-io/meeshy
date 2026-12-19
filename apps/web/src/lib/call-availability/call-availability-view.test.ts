import { beforeAll, describe, expect, test } from 'bun:test';

import { callAvailabilityEndsAt, callAvailabilityEveningOffered } from '@meeshy/shared/utils/call-availability';

import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';

import {
  callAvailabilityAnnouncementText,
  callAvailabilityHeadline,
  callAvailabilityOfferedAt,
  eveningOffered,
  liveMyCallAvailability,
  myCallAvailabilityText,
  optimisticCallAvailability,
  untilClockText,
} from './call-availability-view';

/**
 * CE QUE « DISPO POUR UN APPEL » DIT (#18743, TEL-07) — lois pures : « jusqu'à 18:30 » à l'horloge et au format de la
 * LOCALE du lecteur, plus rien après la fin, l'annonce nommée ou non, la pose optimiste (une heure, ou minuit LOCAL sans
 * dépasser 12 h) et le palier qui offre le réglage (Ami et au-dessus).
 */

beforeAll(async () => {
  await Promise.all([loadCallAvailabilityCatalog('fr'), loadCallAvailabilityCatalog('en')]);
});

const PARIS = 'Europe/Paris';
const NOW = Date.parse('2026-12-04T16:10:00.000Z');

describe('« jusqu’à », à l’horloge du lecteur', () => {
  test('l’heure de fin au format de la locale, dans le fuseau du lecteur', () => {
    expect(untilClockText('fr', '2026-12-04T17:30:00.000Z', { timeZone: PARIS })).toBe('18:30');
    expect(untilClockText('en', '2026-12-04T17:30:00.000Z', { timeZone: PARIS })).toBe('06:30 PM');
  });

  test('la ligne d’un Ami et la mienne', () => {
    const state = { userId: 'b'.repeat(24), since: '2026-12-04T16:00:00.000Z', until: '2026-12-04T17:30:00.000Z' };
    expect(callAvailabilityHeadline(state, 'fr', { timeZone: PARIS })).toBe('Dispo pour un appel jusqu’à 18:30');
    expect(myCallAvailabilityText({ since: state.since, until: state.until }, 'fr', { timeZone: PARIS })).toBe('Dispo jusqu’à 18:30');
  });
});

describe('mon statut vivant', () => {
  test('rien sans statut, rien une fois la fin passée', () => {
    const mine = { since: '2026-12-04T16:00:00.000Z', until: '2026-12-04T17:00:00.000Z' };
    expect(liveMyCallAvailability(mine, NOW)).toEqual(mine);
    expect(liveMyCallAvailability(mine, Date.parse(mine.until))).toBeNull();
    expect(liveMyCallAvailability(null, NOW)).toBeNull();
    expect(liveMyCallAvailability(undefined, NOW)).toBeNull();
  });

  test('la pose optimiste : une heure, ou minuit local', () => {
    expect(optimisticCallAvailability({ duration: 'hour', timeZone: PARIS, now: NOW })).toEqual({ since: '2026-12-04T16:10:00.000Z', until: '2026-12-04T17:10:00.000Z' });
    expect(optimisticCallAvailability({ duration: 'evening', timeZone: PARIS, now: NOW })).toEqual({ since: '2026-12-04T16:10:00.000Z', until: '2026-12-04T23:00:00.000Z' });
  });

  test('la pose optimiste rend la MÊME fin que la loi de la passerelle, passages d’heure et fuseaux lointains compris', () => {
    const zones = ['Europe/Paris', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati', 'America/Sao_Paulo', 'Asia/Kolkata', 'UTC'];
    const instants = ['2026-03-29T00:30:00.000Z', '2026-10-25T00:30:00.000Z', '2026-11-01T05:30:00.000Z', '2026-12-04T16:10:00.000Z', '2026-12-04T23:59:00.000Z', '2026-06-15T11:00:00.000Z'].map(Date.parse);
    zones.forEach((timeZone) =>
      instants.forEach((now) =>
        (['hour', 'evening'] as const).forEach((duration) =>
          expect({ timeZone, now, duration, until: optimisticCallAvailability({ duration, timeZone, now }).until }).toEqual({
            timeZone,
            now,
            duration,
            until: new Date(callAvailabilityEndsAt({ duration, timeZone, now })).toISOString(),
          }),
        ),
      ),
    );
  });

  test('la pose optimiste suit la passerelle quand le passage à l’heure d’été saute minuit', () => {
    const cases = [
      ['America/Santiago', '2026-09-06T03:30:00.000Z'],
      ['Atlantic/Azores', '2026-03-29T00:30:00.000Z'],
      ['America/Havana', '2026-03-08T04:30:00.000Z'],
    ] as const;
    cases.forEach(([timeZone, at]) => {
      const now = Date.parse(at);
      expect(optimisticCallAvailability({ duration: 'evening', timeZone, now }).until).toBe(
        new Date(callAvailabilityEndsAt({ duration: 'evening', timeZone, now })).toISOString(),
      );
    });
  });
});

describe('« ce soir » proposé seulement s’il finit à minuit (#21597)', () => {
  test('même verdict que la loi partagée, à toute heure et dans des fuseaux lointains', () => {
    const zones = ['Europe/Paris', 'America/Santiago', 'Asia/Kolkata', 'Pacific/Kiritimati'];
    const start = Date.parse('2026-09-05T00:10:00.000Z');
    zones.forEach((timeZone) =>
      Array.from({ length: 96 }, (_, i) => start + i * 30 * 60_000).forEach((now) =>
        expect({ timeZone, now, offered: eveningOffered({ timeZone, now }) }).toEqual({ timeZone, now, offered: callAvailabilityEveningOffered({ timeZone, now }) }),
      ),
    );
  });
});

describe('l’annonce de la pastille', () => {
  test('nommée quand le nom est connu, sinon neutre', () => {
    expect(callAvailabilityAnnouncementText('fr', { name: 'Awa' })).toBe('Awa est dispo pour un appel');
    expect(callAvailabilityAnnouncementText('fr', { name: null })).toBe('Un Ami est dispo pour un appel');
  });
});

describe('le réglage par personne', () => {
  test('offert dès Ami, et au-dessus seulement', () => {
    expect(['FRIEND', 'CLOSE', 'BLOOD'].map(callAvailabilityOfferedAt)).toEqual([true, true, true]);
    expect(['PUBLIC', 'COMMUNITY', 'ACQUAINTANCE', undefined, null, 'X'].map(callAvailabilityOfferedAt)).toEqual([false, false, false, false, false, false]);
  });
});
