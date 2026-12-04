/**
 * La file des sorties à rejouer au retour de Redis (#21097) : bornée en tentatives et en durée, jamais vidée par
 * un rejeu qui échoue, et chaque passe n'est jouée que quand Redis répond.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import { BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import { extendBatteryExitReplay, noteBatteryExitToReplay, pendingBatteryExits, replayBatteryExits, stopBatteryExitReplay } from '../../../../services/battery/batteryExitReplay';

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

  it('une sortie restée en file au-delà de la durée de vie n\'est plus rejouée, même si Redis n\'a jamais répondu', async () => {
    const t0 = Date.parse('2026-12-04T13:00:00.000Z');
    let rejouee = false;
    noteBatteryExitToReplay(sortie('a', { replay: async () => void (rejouee = true) }), t0);

    await replayBatteryExits(() => t0 + BATTERY_CONFIG.stateTtlSeconds * 1000 + 1);

    expect(rejouee).toBe(false);
    expect(pendingBatteryExits()).toEqual([]);
  });

  it('deux passes concurrentes ne rejouent la même sortie qu\'une fois', async () => {
    let rejeux = 0;
    noteBatteryExitToReplay(sortie('a', { replay: async () => new Promise<void>((resolve) => setTimeout(() => resolve(void (rejeux += 1)), 20)) }));

    await Promise.all([replayBatteryExits(), replayBatteryExits()]);

    expect(rejeux).toBe(1);
  });

  it('une étape ajoutée part APRÈS ce qui attendait déjà pour ce compte', async () => {
    const ordre: string[] = [];
    noteBatteryExitToReplay(sortie('a', { replay: async () => void ordre.push('réconcilier') }));
    noteBatteryExitToReplay(sortie('b'));
    extendBatteryExitReplay(sortie('a', { replay: async () => void ordre.push('oublier') }));

    await replayBatteryExits();

    expect(ordre).toEqual(['réconcilier', 'oublier']);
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
