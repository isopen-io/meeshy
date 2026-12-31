import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { CallFeedbackIssue, CallFeedbackRating } from '@/lib/calls/call-feedback';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { callStore } from '@/lib/calls/call-store';

import { CallFeedbackCard } from './call-feedback-card';
import CallFeedbackLayer from './call-feedback-layer';

/**
 * LA CARTE DE NOTE D'APRÈS-APPEL (#8072) — un geste pour la note nominale :
 * 4 ou 5 étoiles partent d'un toucher ; en dessous, la carte demande ce qui a
 * gêné avant d'envoyer. « Plus tard » ferme sans rien envoyer.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

const feedbackBefore = callStore.getState().feedback;
afterAll(() => callStore.setState({ feedback: feedbackBefore }));
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const mount = (media: 'audio' | 'video' = 'audio') => {
  const rated: [CallFeedbackRating, readonly CallFeedbackIssue[]][] = [];
  let skipped = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <CallFeedbackCard
        prompt={{ callId: 'call-1', title: 'Amina', media }}
        language="fr"
        onRate={(rating, issues) => rated.push([rating, issues])}
        onSkip={() => (skipped += 1)}
      />,
    );
  });
  return { rated, skipped: () => skipped };
};

const button = (label: string): HTMLButtonElement => {
  const found = Array.from(container.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
  if (found === undefined) throw new Error(`bouton introuvable : ${label}`);
  return found;
};

describe('CallFeedbackCard', () => {
  test('nomme l’appel et propose cinq étoiles', () => {
    mount();
    expect(container.textContent).toContain('Comment était l’appel avec Amina ?');
    expect(container.querySelectorAll('[data-call-feedback-star]').length).toBe(5);
  });

  test('une bonne note part d’un seul toucher', () => {
    const { rated } = mount();
    act(() => button('5 sur 5').click());
    expect(rated).toEqual([[5, []]]);
  });

  test('une note basse demande ce qui a gêné, puis part avec les motifs choisis', () => {
    const { rated } = mount();
    act(() => button('2 sur 5').click());
    expect(rated).toEqual([]);
    expect(container.textContent).toContain('Qu’est-ce qui a gêné ?');
    expect(container.textContent).not.toContain('Image de mauvaise qualité');
    act(() => button('Écho').click());
    expect(button('Écho').getAttribute('aria-pressed')).toBe('true');
    act(() => button('Envoyer').click());
    expect(rated).toEqual([[2, ['echo']]]);
  });

  test('après un appel vidéo, la qualité d’image fait partie des motifs', () => {
    mount('video');
    act(() => button('1 sur 5').click());
    expect(container.textContent).toContain('Image de mauvaise qualité');
  });

  test('« Plus tard » ferme sans rien envoyer', () => {
    const { rated, skipped } = mount();
    act(() => button('Plus tard').click());
    expect(rated).toEqual([]);
    expect(skipped()).toBe(1);
  });
});

describe('la note répond au doigt (#21935)', () => {
  test('choisir une étoile vibre légèrement, l’étoile allumée rebondit, et les gênes arrivent en fondu', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const played: Keyframe[][] = [];
    const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: Keyframe[]) => (played.push(frames), { finished: new Promise(() => undefined), cancel: () => undefined }) });
    mount();
    act(() => container.querySelector<HTMLButtonElement>('[data-call-feedback-star="2"]')?.click());
    expect(cues).toEqual(['light']);
    expect(container.querySelectorAll('[data-call-feedback-star] .kit-toggle-pop')).toHaveLength(2);
    expect(played.some((frames) => frames[0]?.opacity === 0)).toBe(true);
    if (saved === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    else Object.defineProperty(HTMLElement.prototype, 'animate', saved);
    installHapticsDriver(null);
  });

  test('les puces de gêne et Envoyer s’enfoncent', () => {
    mount();
    act(() => container.querySelector<HTMLButtonElement>('[data-call-feedback-star="1"]')?.click());
    const chips = [...container.querySelectorAll<HTMLButtonElement>('[data-call-feedback-issue]')];
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.every((chip) => chip.className.split(' ').includes('call-press'))).toBe(true);
    expect(button('Envoyer').className.split(' ')).toContain('call-press');
  });
});

describe('la couche de note entre et repart en glissement depuis le bas, avec fondu (#18314)', () => {
  const mountLayer = async (callId: string) => {
    await loadInterfaceCatalog('fr');
    callStore.setState({ feedback: { callId, title: 'Amina', media: 'audio' } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const layerRoot = createRoot(host);
    await act(async () => layerRoot.render(<CallFeedbackLayer />));
    return {
      host,
      done: async () => {
        await act(async () => layerRoot.unmount());
        host.remove();
        callStore.setState({ feedback: null });
      },
    };
  };

  test('la carte entre depuis le bas, et reste montée le temps de repartir', async () => {
    const { host, done } = await mountLayer('call-feedback-entry-18314');
    const card = () => host.querySelector<HTMLElement>('[data-call-feedback]');
    expect(card()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(card()?.style.getPropertyValue('--layer-shift')).toBe('0 24px');
    await act(async () => callStore.setState({ feedback: null }));
    expect(card()?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(card() === null).toBe(true);
    await done();
  });
});
