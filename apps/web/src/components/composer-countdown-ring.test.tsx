import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { VOICE_RECORDING_MAX_MS } from '@meeshy/shared/types/capture-limits';

import { captureFraction } from '@/lib/view/capture-countdown';
import { VOICE_RING_DIAMETER, type VoiceMark } from '@/lib/send/composer-voice-band';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ComposerTray from './composer-tray';
import { MEESHY_PROGRESS_RING, meeshyProgressRingStroke } from './kit/meeshy-progress-ring-recipe';

/**
 * LE TEMPS QUI RESTE D'UN VOCAL SE LIT EN ROND (#26781) — jumeau de `ComposerCountdownRing` (iOS). Mains libres,
 * l'anneau entoure le ■ ; micro tenu, un cercle plus grand entoure le point rouge qui clignote.
 */
beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const band = (mark: VoiceMark, durationMs: number, limitMs?: number): Document => {
  const markup = renderToStaticMarkup(
    <ComposerTray
      variant="voice-band"
      recorderState={{ status: 'recording', durationMs, levels: [] }}
      mark={mark}
      onStop={() => {}}
      {...(limitMs === undefined ? {} : { limitMs })}
    />,
  );
  return new DOMParser().parseFromString(markup, 'text/html');
};

const ringOf = (doc: Document) => doc.querySelector<HTMLElement>('[data-kit-progress-ring]');
const arcShare = (doc: Document) => Number(doc.querySelector('[data-kit-progress-ring-arc]')?.getAttribute('stroke-dasharray')?.split(' ')[0]);

describe('la part du plafond déjà prise', () => {
  test('elle se borne de 0 à 1', () => {
    expect(captureFraction(37_500, 75_000)).toBe(0.5);
    expect(captureFraction(0, 75_000)).toBe(0);
    expect(captureFraction(90_000, 75_000)).toBe(1);
    expect(captureFraction(-1, 75_000)).toBe(0);
  });

  test('sans plafond, il n’y a rien à dessiner', () => {
    expect(captureFraction(30_000, null)).toBeNull();
    expect(captureFraction(30_000, undefined)).toBeNull();
    expect(captureFraction(30_000, 0)).toBeNull();
  });
});

describe('l’anneau entoure la marque de la bande vocale', () => {
  test('mains libres : autour du ■, dans sa cible, à la part prise', () => {
    const doc = band('stop', 37_500, VOICE_RECORDING_MAX_MS);
    expect(doc.querySelector('[data-composer-voice-stop] [data-kit-progress-ring]')).not.toBeNull();
    expect(arcShare(doc)).toBe(50);
    expect(ringOf(doc)?.style.width).toBe(`${VOICE_RING_DIAMETER.stop}px`);
  });

  test('micro tenu : un cercle plus grand, autour du point rouge', () => {
    const doc = band('dot', 37_500, VOICE_RECORDING_MAX_MS);
    const mark = doc.querySelector('[data-composer-voice-dot]');
    expect(mark?.querySelector('[data-kit-progress-ring]')).not.toBeNull();
    expect(mark?.querySelector('.animate-pulse')).not.toBeNull();
    expect(ringOf(doc)?.style.width).toBe(`${VOICE_RING_DIAMETER.dot}px`);
    expect(VOICE_RING_DIAMETER.dot).toBeGreaterThan(VOICE_RING_DIAMETER.stop);
    expect(VOICE_RING_DIAMETER.dot).toBeLessThanOrEqual(MEESHY_PROGRESS_RING.defaultDiameter);
  });

  test('le trait passe autour du ■, jamais dessus', () => {
    const inner = VOICE_RING_DIAMETER.stop - 2 * meeshyProgressRingStroke(VOICE_RING_DIAMETER.stop);
    expect(inner).toBeGreaterThan(28);
  });

  test('les dix dernières secondes : l’anneau passe à l’orange, « encore N s » reste dit', () => {
    const near = band('stop', 67_000, VOICE_RECORDING_MAX_MS);
    expect(near.querySelector('[data-kit-progress-ring-arc]')?.getAttribute('style')).toContain('--color-warning');
    expect(near.querySelector('[role="timer"]')?.textContent).toContain('encore 8 s');
    const early = band('stop', 30_000, VOICE_RECORDING_MAX_MS);
    expect(early.querySelector('[data-kit-progress-ring-arc]')?.getAttribute('style')).toContain('--recording-ink');
  });

  test('l’anneau se tait : le minuteur dit déjà le temps', () => {
    expect(ringOf(band('stop', 37_500, VOICE_RECORDING_MAX_MS))?.getAttribute('aria-hidden')).toBe('true');
  });

  test('sans plafond, aucun anneau, et la marque reste', () => {
    expect(ringOf(band('stop', 30_000))).toBeNull();
    expect(band('stop', 30_000).querySelector('[data-composer-voice-stop]')).not.toBeNull();
    expect(ringOf(band('dot', 30_000))).toBeNull();
    expect(band('dot', 30_000).querySelector('[data-composer-voice-dot]')).not.toBeNull();
  });
});
