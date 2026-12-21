import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { BatteryAskAnsweredEventData, BatteryReaderState } from '@meeshy/shared/types/battery';

import { receiveBatteryAnswer } from './battery-ask-live';
import { ANSWERED_LEVEL_TTL_MS, batteryStateOf, batteryStatesOf, receiveBatteryState, reconcileBatterySnapshot } from './battery-live';

/**
 * LE NIVEAU REÇU EN RÉPONSE À « TU AS LA CHARGE ? » TIENT SUR L'AVATAR (spec 2026-12-06 § 2) — il n'est pas un
 * épisode : le rattrapage d'une socket reconnectée, qui ne sert que les épisodes en cours, ne l'efface pas. Il reste
 * jusqu'à ce qu'un état PLUS FRAIS de la même personne arrive, ou trente minutes après son relevé.
 */

const ADA = 'b'.repeat(24);
const MEASURED = '2026-12-06T10:00:00.000Z';
const T0 = Date.parse(MEASURED);
const MINUTE = 60_000;

const answered = (overrides: Partial<BatteryAskAnsweredEventData['battery']> = {}): BatteryAskAnsweredEventData => ({
  askId: 'f'.repeat(32),
  userId: ADA,
  answer: 'yes',
  battery: { level: 64, charging: false, measuredAt: MEASURED, ...overrides },
  answeredAt: MEASURED,
});

const served = (overrides: Partial<BatteryReaderState> = {}): BatteryReaderState => ({
  userId: ADA,
  phase: 'low',
  level: 22,
  charging: false,
  lowPower: false,
  measuredAt: MEASURED,
  ...overrides,
});

const at = (minutes: number): number => T0 + minutes * MINUTE;

const answeredClient = (): QueryClient => {
  const client = new QueryClient();
  receiveBatteryAnswer(client, answered(), at(0));
  return client;
};

describe('le niveau d’une réponse sur l’avatar', () => {
  test('la fenêtre est de trente minutes', () => {
    expect(ANSWERED_LEVEL_TTL_MS).toBe(30 * MINUTE);
  });

  test('un rattrapage qui ne sert aucun épisode ne l’efface pas', () => {
    const client = answeredClient();
    reconcileBatterySnapshot(client, [], at(2), at(3));
    expect(batteryStateOf(client, ADA, at(3))?.level).toBe(64);
  });

  test('il tient jusqu’à trente minutes après son relevé, puis ne se sert plus', () => {
    const client = answeredClient();
    expect(batteryStateOf(client, ADA, at(29))?.level).toBe(64);
    expect(batteryStateOf(client, ADA, at(31))).toBeNull();
    expect(batteryStatesOf(client, at(31))).toEqual({});
  });

  test('un rattrapage après les trente minutes range le niveau périmé', () => {
    const client = answeredClient();
    reconcileBatterySnapshot(client, [], at(40), at(40));
    expect(client.getQueryData<Record<string, unknown>>(['relations', 'battery'])).toEqual({});
  });

  test('un état plus frais de la même personne le remplace, avec sa propre durée', () => {
    const client = answeredClient();
    receiveBatteryState(client, served({ level: 18, measuredAt: new Date(at(5)).toISOString() }), at(5));
    expect(batteryStateOf(client, ADA, at(5))?.level).toBe(18);
    expect(batteryStateOf(client, ADA, at(60))?.level).toBe(18);
  });

  test('un épisode servi par le rattrapage mais plus ANCIEN que la réponse ne l’écrase pas', () => {
    const client = answeredClient();
    reconcileBatterySnapshot(client, [served({ level: 22, measuredAt: new Date(at(-10)).toISOString() })], at(2), at(3));
    expect(batteryStateOf(client, ADA, at(3))?.level).toBe(64);
  });

  test('remplacé par un épisode, il redevient effaçable par le rattrapage suivant', () => {
    const client = answeredClient();
    receiveBatteryState(client, served({ measuredAt: new Date(at(5)).toISOString() }), at(5));
    reconcileBatterySnapshot(client, [], at(6), at(7));
    expect(batteryStateOf(client, ADA, at(7))).toBeNull();
  });
});
