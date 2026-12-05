import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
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
  const fill = (host: HTMLElement): HTMLElement | null => host.querySelector<HTMLElement>('[data-audio-capsule-fill]');

  test('au repos, elle montre ce qui a déjà été écouté', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />);
    expect(fill(host)?.style.transform).toBe('translateX(-75%)');
  });

  test('en pause après un déplacement à la moitié, elle est remplie à moitié', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(40, 80)} isPlaying={false} progress={0.5} restingFraction={0} />);
    expect(fill(host)?.style.transform).toBe('translateX(-50%)');
  });

  test('le remplissage glisse sans s’étirer : sa tête reste ronde', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.1} />);
    expect(fill(host)?.style.transform).not.toContain('scale');
    expect(fill(host)?.className).toContain('rounded-full');
    expect(fill(host)?.className).not.toContain('origin-left');
  });

  test('en RTL, elle se remplit depuis la droite', async () => {
    const host = await render(
      <div dir="rtl" style={{ direction: 'rtl' }}>
        <MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />
      </div>,
    );
    expect(fill(host)?.style.transform).toBe('translateX(75%)');
  });

  test('en RTL, un nouvel avancement servi par l’hôte ne la fait jamais repartir de la gauche', async () => {
    const host = await render(
      <div dir="rtl" style={{ direction: 'rtl' }}>
        <MeeshyAudioCapsule media={clock(20, 80)} isPlaying={false} progress={0.25} restingFraction={0} />
      </div>,
    );
    const node = fill(host);
    const seen: string[] = [];
    const observer = new MutationObserver((records) => records.forEach((record) => seen.push(record.oldValue ?? '')));
    if (node !== null) observer.observe(node, { attributes: true, attributeFilter: ['style'], attributeOldValue: true });
    await render(
      <div dir="rtl" style={{ direction: 'rtl' }}>
        <MeeshyAudioCapsule media={clock(40, 80)} isPlaying={false} progress={0.5} restingFraction={0} />
      </div>,
    );
    observer.takeRecords().forEach((record) => seen.push(record.oldValue ?? ''));
    observer.disconnect();
    expect(seen.filter((style) => style.includes('translateX(-'))).toEqual([]);
    expect(node?.style.transform).toBe('translateX(50%)');
  });

  test('elle lit son sens comme le geste de sa piste : sur le style calculé, pas sur l’attribut le plus proche', async () => {
    const host = await render(
      <div dir="ltr" style={{ direction: 'rtl' }}>
        <MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />
      </div>,
    );
    expect(fill(host)?.style.transform).toBe('translateX(75%)');
  });

  test('au repos, la part déjà écoutée se peint pâle ; en lecture, elle prend la teinte pleine', async () => {
    const resting = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />);
    expect(fill(resting)?.style.opacity).toBe('0.4');
    const playing = await render(<MeeshyAudioCapsule media={clock(20, 80)} isPlaying progress={0.25} restingFraction={0.25} />);
    expect(fill(playing)?.style.opacity).toBe('1');
  });

  test('sa teinte suit celle que pose l’hôte, sinon l’accent de la conversation', async () => {
    const host = await render(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0.25} />);
    const tint = fill(host)?.style.backgroundColor ?? '';
    expect(tint.startsWith('var(--audio-capsule-tint')).toBe(true);
    expect(tint).toContain('--accent');
  });

  test('une piste posée sur un média prend la teinte fournie à 35 %', () => {
    const markup = renderToStaticMarkup(<MeeshyAudioCapsule media={clock(0, 80)} isPlaying={false} progress={0} restingFraction={0} trackTint="var(--color-on-media)" />);
    expect(markup).toMatch(/data-audio-capsule=""[^>]*color-mix\(in srgb, var\(--color-on-media\) 35%/);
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

  test('sur un média, il prend la taille que l’hôte lui donne', async () => {
    const host = await render(<AudioRemainingCounter media={clock(0, 83)} isPlaying={false} restingSeconds={83} restingFraction={0} size="text-mini" />);
    const counter = host.querySelector('[data-audio-remaining]');
    expect(counter?.className).toContain('text-mini');
    expect(counter?.className).not.toContain('text-time');
  });

  test('sa place ne bouge pas au premier tap : la largeur réservée est celle du texte le plus long, au repos comme en lecture', async () => {
    const width = (host: HTMLDivElement): string => host.querySelector<HTMLElement>('[data-audio-remaining]')?.style.minWidth ?? '';
    const resting = width(await render(<AudioRemainingCounter media={clock(0, 600)} isPlaying={false} restingSeconds={600} restingFraction={0} />));
    const playing = width(await render(<AudioRemainingCounter media={clock(1, 600)} isPlaying restingSeconds={600} restingFraction={0} />));
    expect(resting).toBe('6ch');
    expect(playing).toBe(resting);
  });

  test('sans élément, la durée posée sert d’horloge', async () => {
    expect(text(await render(<AudioRemainingCounter media={null} isPlaying={false} restingSeconds={83} restingFraction={0} />))).toBe('1:23');
  });
});
