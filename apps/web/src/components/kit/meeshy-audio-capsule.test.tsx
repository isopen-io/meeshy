import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AudioRemainingCounter, MeeshyAudioCapsule } from './meeshy-audio-capsule';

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

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root !== null) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const render = async (node: React.ReactNode): Promise<HTMLDivElement> => {
  container = container ?? document.body.appendChild(document.createElement('div'));
  root = root ?? createRoot(container);
  await act(async () => root?.render(node));
  return container;
};

const clock = (currentTime: number, duration: number) => ({ currentTime, duration });

describe('la capsule d’un son envoyé se remplit avec l’avancement (#21693)', () => {
  test('au repos, elle montre ce qui a déjà été écouté', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />);
    expect(host.querySelector<HTMLElement>('[data-audio-capsule-fill]')?.style.transform).toBe('scaleX(0.25)');
  });

  test('en pause après un déplacement à la moitié, elle est remplie à moitié', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(40, 80)} isPlaying={false} progress={0.5} restingFraction={0} />);
    expect(host.querySelector<HTMLElement>('[data-audio-capsule-fill]')?.style.transform).toBe('scaleX(0.5)');
  });

  test('elle part du début de la ligne, donc de la droite en RTL', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0} />);
    const fill = host.querySelector<HTMLElement>('[data-audio-capsule-fill]');
    expect(fill?.className).toContain('origin-left');
    expect(fill?.className).toContain('rtl:origin-right');
  });

  test('elle est décorative : le curseur de l’hôte porte la valeur', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0} />);
    expect(host.querySelector('[data-audio-capsule]')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('l’horodateur d’un son envoyé diminue', () => {
  const text = (host: HTMLDivElement): string => host.querySelector('[data-audio-remaining]')?.textContent ?? '';

  test('au repos avant toute écoute, il dit la durée totale', async () => {
    expect(text(await render(<AudioRemainingCounter media={clock(0, 83)} isPlaying={false} restingSeconds={83} restingFraction={0} />))).toBe('1:23');
  });

  test('en lecture, il dit le temps restant', async () => {
    expect(text(await render(<AudioRemainingCounter media={clock(20, 83)} isPlaying restingSeconds={83} restingFraction={0} />))).toBe('−1:03');
  });

  test('après une pause, il garde le temps restant', async () => {
    expect(text(await render(<AudioRemainingCounter media={clock(20, 83)} isPlaying={false} restingSeconds={83} restingFraction={0} />))).toBe('−1:03');
  });

  test('à la fin, il dit −0:00', async () => {
    expect(text(await render(<AudioRemainingCounter media={clock(83, 83)} isPlaying={false} restingSeconds={83} restingFraction={1} />))).toBe('−0:00');
  });

  test('un son déjà écouté en partie dit ce qu’il en reste, même avant de reprendre', async () => {
    expect(text(await render(<AudioRemainingCounter media={clock(0, 80)} isPlaying={false} restingSeconds={80} restingFraction={0.5} />))).toBe('−0:40');
  });

  test('sans élément, la durée posée sert d’horloge', async () => {
    expect(text(await render(<AudioRemainingCounter media={null} isPlaying={false} restingSeconds={83} restingFraction={0} />))).toBe('1:23');
  });
});
