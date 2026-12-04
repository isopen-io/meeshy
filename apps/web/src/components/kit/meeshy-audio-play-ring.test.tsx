import { describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';

import { AudioWaveCounter, MeeshyAudioPlayRing, meeshyAudioPlayRingRecipe } from './meeshy-audio-play-ring';

const { mount, render, act } = kitMount();

const clock = (currentTime: number, duration: number) => ({ currentTime, duration });
const arc = (container: HTMLElement): SVGCircleElement => container.querySelector('[data-kit-play-ring-arc]') as SVGCircleElement;
const percent = (container: HTMLElement): HTMLElement => container.querySelector('[data-kit-play-ring-percent]') as HTMLElement;
const bar = (container: HTMLElement): HTMLElement => container.querySelector('[role="progressbar"]') as HTMLElement;
const common = { toggleLabel: 'Lire l’audio', progressLabel: 'Position de lecture', isPlaying: false, progress: 0 } as const;

describe('MeeshyAudioPlayRing — la recette', () => {
  test('l’anneau entoure le disque, à chaque taille, et le bouton garde 44 px de cible', () => {
    for (const size of ['compact', 'row', 'large'] as const) {
      const recipe = meeshyAudioPlayRingRecipe({ size });
      expect(recipe.ring).toBeGreaterThan(recipe.disc);
      expect(recipe.radius * 2 + recipe.stroke).toBe(recipe.ring);
      expect(recipe.target).toBeGreaterThanOrEqual(44);
    }
  });

  test('0 % laisse l’arc vide, 100 % le referme, et la valeur dite avance au pas reçu', () => {
    expect(meeshyAudioPlayRingRecipe({ fraction: 0 }).dashOffset).toBe(100);
    expect(meeshyAudioPlayRingRecipe({ fraction: 1 }).dashOffset).toBe(0);
    expect(meeshyAudioPlayRingRecipe({ fraction: 0.42 }).dashOffset).toBeCloseTo(58, 5);
    expect(meeshyAudioPlayRingRecipe({ fraction: 0.42 }).percent).toBe(42);
    expect(meeshyAudioPlayRingRecipe({ fraction: Number.NaN }).percent).toBe(0);
    expect(meeshyAudioPlayRingRecipe({ fraction: 7 }).percent).toBe(100);
  });
});

describe('MeeshyAudioPlayRing — ce qu’on voit et ce qu’on atteint', () => {
  test('l’arc part de 12 h dans le sens horaire et dit la position du média', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(21, 50)} progress={0.42} onToggle={() => undefined} />);
    expect(arc(container).getAttribute('pathLength')).toBe('100');
    expect(arc(container).closest('svg')?.getAttribute('data-kit-play-ring-start')).toBe('12h');
    expect(Number(arc(container).style.strokeDashoffset)).toBeCloseTo(58, 5);
    expect(percent(container).textContent).toContain('42');
  });

  test('le pourcentage se lit au-dessus du bouton', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(0, 50)} onToggle={() => undefined} />);
    const toggle = container.querySelector('[data-kit-play-ring-toggle]') as HTMLElement;
    expect(percent(container).compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(percent(container).textContent).toContain('0');
  });

  test('toucher le pourcentage ouvre le plein écran : un bouton nommé, avec sa valeur', () => {
    const opened: number[] = [];
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(21, 50)} progress={0.42} onToggle={() => undefined} onExpand={() => opened.push(1)} expandLabel="Ouvrir en plein écran" />);
    const button = percent(container);
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-label')).toContain('Ouvrir en plein écran');
    expect(button.getAttribute('aria-label')).toContain('42');
    act(() => button.click());
    expect(opened).toEqual([1]);
  });

  test('sans plein écran, le pourcentage est un texte, pas un bouton', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(0, 50)} onToggle={() => undefined} />);
    expect(percent(container).tagName).toBe('SPAN');
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });

  test('la barre de progression est dite : rôle, bornes, valeur, attente', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(21, 50)} progress={0.42} onToggle={() => undefined} phase="buffering" />);
    expect(bar(container).getAttribute('aria-label')).toBe('Position de lecture');
    expect(bar(container).getAttribute('aria-valuemin')).toBe('0');
    expect(bar(container).getAttribute('aria-valuemax')).toBe('100');
    expect(bar(container).getAttribute('aria-valuenow')).toBe('42');
    expect(bar(container).getAttribute('aria-busy')).toBe('true');
    expect(bar(container).querySelector('button')).toBeNull();
  });

  test('le bouton lecture porte son nom, part une fois, et change de glyphe', () => {
    const toggled: number[] = [];
    const container = mount(<MeeshyAudioPlayRing {...common} media={null} onToggle={() => toggled.push(1)} />);
    const toggle = container.querySelector('[data-kit-play-ring-toggle]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-label')).toBe('Lire l’audio');
    expect(toggle.querySelector('[data-kit-play-ring-glyph]')?.getAttribute('data-kit-play-ring-glyph')).toBe('play');
    act(() => toggle.click());
    expect(toggled).toEqual([1]);
    render(<MeeshyAudioPlayRing {...common} toggleLabel="Mettre en pause" isPlaying media={null} onToggle={() => toggled.push(1)} />);
    const glyph = container.querySelector('[data-kit-play-ring-glyph]') as HTMLElement;
    expect(glyph.getAttribute('data-kit-play-ring-glyph')).toBe('pause');
    expect(glyph.hasAttribute('data-morphs')).toBe(true);
  });

  test('en décor (aucun onToggle), il ne pose aucun bouton : l’hôte reste le seul contrôle', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={null} />);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelector('[data-kit-play-ring-toggle]')).not.toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  test('au repos, l’arc dit ce qui a déjà été écouté, atténué', () => {
    const container = mount(<MeeshyAudioPlayRing {...common} media={clock(0, 50)} restingFraction={0.6} onToggle={() => undefined} />);
    expect(Number(arc(container).style.strokeDashoffset)).toBeCloseTo(40, 5);
    expect(percent(container).textContent).toContain('60');
    expect(bar(container).getAttribute('aria-valuenow')).toBe('60');
    expect(arc(container).hasAttribute('data-resting')).toBe(true);
  });

  test('les attributs de l’hôte arrivent sur le bouton lecture et sur le pourcentage', () => {
    const container = mount(
      <MeeshyAudioPlayRing {...common} media={null} onToggle={() => undefined} onExpand={() => undefined} expandLabel="Ouvrir" toggleData={{ 'data-voice-play': '' }} percentData={{ 'data-voice-expand': '' }} />,
    );
    expect(container.querySelector('button[data-voice-play]')).not.toBeNull();
    expect(container.querySelector('button[data-voice-expand]')).not.toBeNull();
  });
});

describe('AudioWaveCounter — le temps écoulé, à contour, sur l’onde', () => {
  test('au repos il dit la durée ; dès que le média a avancé, le temps écoulé', () => {
    const container = mount(<AudioWaveCounter media={clock(0, 75)} isPlaying={false} restingSeconds={75} data={{ 'data-voice-time': '' }} />);
    const counter = container.querySelector('[data-voice-time]') as HTMLElement;
    expect(counter.textContent).toBe('1:15');
    expect(counter.getAttribute('aria-hidden')).toBe('true');
    expect(counter.className).toContain('kit-wave-counter');
    render(<AudioWaveCounter media={clock(12, 75)} isPlaying={false} restingSeconds={75} data={{ 'data-voice-time': '' }} />);
    expect((container.querySelector('[data-voice-time]') as HTMLElement).textContent).toBe('0:12');
  });

  test('sans média, il dit la position reçue', () => {
    const container = mount(<AudioWaveCounter media={null} isPlaying restingSeconds={75} seconds={31} />);
    expect((container.querySelector('[data-kit-wave-counter]') as HTMLElement).textContent).toBe('0:31');
  });

  test('sur un fond que l’hôte connaît, le contour prend la couleur de ce fond', () => {
    const container = mount(<AudioWaveCounter media={null} isPlaying={false} restingSeconds={75} stroke="var(--color-media-backdrop)" />);
    const counter = container.querySelector('[data-kit-wave-counter]') as HTMLElement;
    expect(counter.style.getPropertyValue('--kit-wave-counter-stroke')).toBe('var(--color-media-backdrop)');
    render(<AudioWaveCounter media={null} isPlaying={false} restingSeconds={75} />);
    expect((container.querySelector('[data-kit-wave-counter]') as HTMLElement).style.getPropertyValue('--kit-wave-counter-stroke')).toBe('');
  });
});
