import { describe, expect, test } from 'bun:test';

import { createMediaCoordinator } from './media-coordinator';

/**
 * **CE QU'ON ÉCOUTAIT SE TAIT PENDANT LA VOIX D'UN TALKIE, PUIS REPREND** (#18822,
 * jumelle web de `TalkieListeningHold`, #18820) — `interrupt()` met en pause le
 * média actif et rend la main qui le fera reprendre. Ce que l'utilisateur lance
 * entre-temps gagne : rien ne reprend par-dessus.
 */

function player(coordinator: ReturnType<typeof createMediaCoordinator>, id: string) {
  const calls = { pause: 0, resume: 0 };
  const claim = (): void =>
    coordinator.claim(
      id,
      () => void (calls.pause += 1),
      () => {
        calls.resume += 1;
        claim();
      },
    );
  return { calls, claim };
}

describe('createMediaCoordinator().interrupt', () => {
  test('la voix commence : le média actif se met en pause ; elle finit : il reprend et reprend l’exclusivité', () => {
    const coordinator = createMediaCoordinator();
    const voice = player(coordinator, 'vocal');
    voice.claim();
    const end = coordinator.interrupt();
    expect(voice.calls).toEqual({ pause: 1, resume: 0 });
    expect(coordinator.active()).toBeNull();
    end();
    expect(voice.calls).toEqual({ pause: 1, resume: 1 });
    expect(coordinator.active()).toBe('vocal');
  });

  test('un média lancé pendant la voix gagne : celui d’avant ne reprend pas par-dessus', () => {
    const coordinator = createMediaCoordinator();
    const before = player(coordinator, 'vocal');
    const after = player(coordinator, 'video');
    before.claim();
    const end = coordinator.interrupt();
    after.claim();
    end();
    expect(before.calls.resume).toBe(0);
    expect(coordinator.active()).toBe('video');
  });

  test('rien ne jouait : rien ne reprend', () => {
    const coordinator = createMediaCoordinator();
    const end = coordinator.interrupt();
    end();
    expect(coordinator.active()).toBeNull();
  });

  test('un média sans reprise déclarée se met en pause et reste en pause', () => {
    const coordinator = createMediaCoordinator();
    let paused = 0;
    coordinator.claim('ancien', () => void (paused += 1));
    coordinator.interrupt()();
    expect(paused).toBe(1);
    expect(coordinator.active()).toBeNull();
  });

  test('deux voix qui se chevauchent : la reprise attend la fin de la dernière, et un relâcher répété ne compte qu’une fois', () => {
    const coordinator = createMediaCoordinator();
    const voice = player(coordinator, 'vocal');
    voice.claim();
    const first = coordinator.interrupt();
    const second = coordinator.interrupt();
    first();
    first();
    expect(voice.calls.resume).toBe(0);
    expect(coordinator.interrupted()).toBe(true);
    second();
    expect(voice.calls.resume).toBe(1);
    expect(coordinator.interrupted()).toBe(false);
  });

  test('les abonnés à l’interruption sont prévenus à son début et à sa fin seulement', () => {
    const coordinator = createMediaCoordinator();
    const seen: boolean[] = [];
    const unsubscribe = coordinator.subscribeInterruption(() => void seen.push(coordinator.interrupted()));
    const first = coordinator.interrupt();
    const second = coordinator.interrupt();
    second();
    first();
    unsubscribe();
    coordinator.interrupt()();
    expect(seen).toEqual([true, false]);
  });
});
