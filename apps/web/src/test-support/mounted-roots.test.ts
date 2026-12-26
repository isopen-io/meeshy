import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { act, createElement, useEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';

/**
 * UN ÉCRAN OUBLIÉ NE SURVIT PAS À SA PAGE (#22047).
 *
 * Un témoin qui ne démonte pas son écran le laisse abonné aux magasins de
 * module (session, frappe, présence…). La page retirée, le fichier suivant qui
 * écrit dans le magasin réveille cet écran, et React lit `window.event` sur un
 * `window` qui n'existe plus : c'est l'innocent qui rougit.
 */

const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;

describe('un écran oublié ne survit pas à sa page', () => {
  const store = createStore<{ readonly count: number }>(() => ({ count: 0 }));
  const seen: string[] = [];

  const Forgotten = (): null => {
    const { count } = useSyncExternalStore(store.subscribe, store.getState);
    useEffect(() => {
      seen.push(`monté ${count}`);
      return () => void seen.push(`démonté ${count}`);
    }, [count]);
    return null;
  };

  beforeAll(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    ensureHappyDomRegistered();
  });
  afterAll(async () => {
    await releaseHappyDomIfRegistered();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });

  test('la fermeture de la page démonte l’écran, attaché au document ou non, et le magasin n’a plus personne à réveiller', async () => {
    const attached = document.createElement('div');
    document.body.append(attached);
    act(() => createRoot(attached).render(createElement(Forgotten)));
    act(() => createRoot(document.createElement('div')).render(createElement(Forgotten)));
    expect(seen).toEqual(['monté 0', 'monté 0']);

    await releaseHappyDomIfRegistered();

    expect(typeof globalThis.window).toBe('undefined');
    expect(seen).toEqual(['monté 0', 'monté 0', 'démonté 0', 'démonté 0']);
    expect(() => store.setState({ count: 1 })).not.toThrow();
  });
});
