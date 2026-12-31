import { describe, expect, test } from 'bun:test';

import { createAccountHolds } from './account-hold';

function rig(first: string | null) {
  let identity = first;
  const listeners = new Set<() => void>();
  const left: (string | null)[] = [];
  const hold = createAccountHolds({ read: () => identity, subscribe: (listener) => void listeners.add(listener), onLeft: (gone) => left.push(gone) });
  const become = (next: string | null, notify = true): void => {
    identity = next;
    if (notify) listeners.forEach((listener) => listener());
  };
  return { hold, become, left };
}

describe('la prise du compte au moment du geste (#8682)', () => {
  test('le compte change : la prise tombe, son signal annule, et la suivante est celle du nouveau compte', () => {
    const { hold, become, left } = rig('u:a');
    const mine = hold();
    expect(mine.held()).toBe(true);
    become('u:b');
    expect(mine.held()).toBe(false);
    expect(mine.signal.aborted).toBe(true);
    expect(hold().identity).toBe('u:b');
    expect(hold().held()).toBe(true);
    expect(left).toEqual(['u:a']);
  });

  test('A → B → A : l’envoi ouvert avant le départ ne reprend pas', () => {
    const { hold, become } = rig('u:a');
    const mine = hold();
    become('u:b');
    become('u:a');
    expect(mine.held()).toBe(false);
    expect(hold().held()).toBe(true);
  });

  test('un jeton renouvelé pour le même compte ne lâche rien', () => {
    const { hold, become } = rig('u:a');
    const mine = hold();
    become('u:a');
    expect(mine.held()).toBe(true);
    expect(hold()).toBe(mine);
  });

  test('lue avant que l’abonnement ait été prévenu, la prise est déjà celle du compte qui arrive', () => {
    const { hold, become } = rig('u:a');
    const mine = hold();
    become('u:b', false);
    expect(mine.held()).toBe(false);
    expect(hold().identity).toBe('u:b');
  });
});
