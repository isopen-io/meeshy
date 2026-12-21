import { describe, expect, test } from 'bun:test';

import { stickerCompositionPlan } from '@meeshy/shared/utils/sticker-composition';

import { captionLines, paintStickerComposition, type StickerLayerSource } from './compose-sticker-paint';

/** La peinture d'un sticker construit (#22985) : chaque genre de réponse se pose à la place que la loi partagée lui donne. */

const recorder = () => {
  const calls: string[] = [];
  const ctx = new Proxy({ measureText: (text: string) => ({ width: text.length * 30 }) } as Record<string, unknown>, {
    get: (target, key: string) =>
      key in target
        ? target[key]
        : (...args: unknown[]) => {
            calls.push(`${key}(${args.map((arg) => (typeof arg === 'number' ? Math.round(arg) : typeof arg === 'string' ? arg : (arg as { id?: string })?.id ?? '?')).join(',')})`);
          },
    set: () => true,
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
};

const source = (id: string, width: number, height: number): StickerLayerSource => ({ image: { id } as unknown as CanvasImageSource, width, height });

describe('la peinture du sticker construit', () => {
  test('sticker + sticker : les deux posés entiers, tournés comme la loi le dit', () => {
    const { ctx, calls } = recorder();
    paintStickerComposition(ctx, { plan: stickerCompositionPlan('sticker'), origin: source('origine', 400, 400), reply: { kind: 'sticker', source: source('réponse', 400, 200) } });
    expect(calls.filter((call) => call.startsWith('drawImage'))).toEqual(['drawImage(origine,20,123,328,328)', 'drawImage(réponse,174,143,328,164)']);
    expect(calls.filter((call) => call.startsWith('rotate'))).toHaveLength(2);
  });

  test('une image remplit son cadre arrondi, découpée au carré en son centre', () => {
    const { ctx, calls } = recorder();
    paintStickerComposition(ctx, { plan: stickerCompositionPlan('image'), origin: source('origine', 100, 100), reply: { kind: 'image', source: source('photo', 1600, 900) } });
    expect(calls).toContain('roundRect(26,26,461,461,55)');
    expect(calls).toContain('drawImage(photo,350,0,900,900,26,26,461,461)');
  });

  test('des emoji s’écrivent dans le calque de la réponse', () => {
    const { ctx, calls } = recorder();
    paintStickerComposition(ctx, { plan: stickerCompositionPlan('emoji'), origin: source('origine', 100, 100), reply: { kind: 'emoji', text: '😂' } });
    expect(calls).toContain('fillText(😂,389,389,184)');
  });

  test('un texte se pose dans la bande de légende, contouré', () => {
    const { ctx, calls } = recorder();
    paintStickerComposition(ctx, { plan: stickerCompositionPlan('text'), origin: source('origine', 100, 100), reply: { kind: 'text', text: 'trop bien' } });
    expect(calls.some((call) => call.startsWith('strokeText(trop bien'))).toBe(true);
    expect(calls.some((call) => call.startsWith('fillText(trop bien'))).toBe(true);
  });

  test('une légende tient en deux lignes, la seconde tronquée d’une ellipse', () => {
    const fits = (line: string) => line.length <= 10;
    expect(captionLines('trop bien', 2, fits)).toEqual(['trop bien']);
    expect(captionLines('un deux trois quatre cinq six', 2, fits)).toEqual(['un deux', 'trois…']);
  });
});
