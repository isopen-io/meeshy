/**
 * La file des sorties à rejouer au retour de Redis (#21097) : bornée en tentatives et en durée, jamais vidée par
 * un rejeu qui échoue, et chaque passe n'est jouée que quand Redis répond.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import { BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import { noteBatteryExitToReplay, pendingBatteryExits, replayBatteryExits, stopBatteryExitReplay } from '../../../../services/battery/batteryExitReplay';

const sortie = (userId: string, overrides: { reachable?: () => Promise<boolean>; replay?: () => Promise<void> } = {}) => ({
  userId,
  reachable: overrides.reachable ?? (async () => true),
  replay: overrides.replay ?? (async () => undefined),
});

afterEach(() => stopBatteryExitReplay());

describe('la file des sorties à rejouer (#21097)', () => {
  it('un rejeu qui lève garde la sortie pour la passe suivante', async () => {
    let essais = 0;
    noteBatteryExitToReplay(sortie('a', { replay: async () => (essais++ === 0 ? Promise.reject(new Error('mongo')) : undefined) }));

    await replayBatteryExits();
    expect(pendingBatteryExits()).toEqual(['a']);
    await replayBatteryExits();
    expect(pendingBatteryExits()).toEqual([]);
  });

  it('une sortie qui échoue sans fin est abandonnée après cinq tentatives', async () => {
    const replay = async () => Promise.reject(new Error('mongo'));
    noteBatteryExitToReplay(sortie('a', { replay }));

    for (let passe = 0; passe < 6; passe += 1) await replayBatteryExits();

    expect(pendingBatteryExits()).toEqual([]);
  });

  it('une sortie plus vieille que la durée de vie de l\'état de batterie n\'est plus rejouée : il n\'y a plus rien à effacer', () => {
    const t0 = Date.parse('2026-12-04T13:00:00.000Z');
    noteBatteryExitToReplay(sortie('a', { reachable: async () => false }), t0);
    noteBatteryExitToReplay(sortie('a', { reachable: async () => false }), t0 + BATTERY_CONFIG.stateTtlSeconds * 1000 + 1);

    expect(pendingBatteryExits()).toEqual([]);
  });

  it('une passe ne rejoue rien tant que Redis ne répond pas', async () => {
    let rejouee = false;
    noteBatteryExitToReplay(sortie('a', { reachable: async () => false, replay: async () => void (rejouee = true) }));

    await replayBatteryExits();

    expect(rejouee).toBe(false);
    expect(pendingBatteryExits()).toEqual(['a']);
  });
});
