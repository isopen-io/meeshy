import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STICKER_REPLY_KINDS, parseStickerSemantics, type StickerReplyKind } from '../types/sticker-copy';
import {
  STICKER_COMPOSITION_SIDE,
  composedStickerSemantics,
  stickerCompositionPlan,
  stickerVideoFrameCount,
  stickerVideoWindow,
  type StickerCompositionPlan,
} from '../utils/sticker-composition';

/**
 * UN STICKER CONSTRUIT À PARTIR D'UNE RÉPONSE (#22982) — la loi partagée :
 * où se posent les calques, quelle fenêtre de vidéo est retenue, ce que le
 * sticker construit veut dire. Les vecteurs sont rejoués par Swift.
 */

type Vectors = {
  readonly plans: readonly { readonly _label: string; readonly replyKind: StickerReplyKind; readonly expected: StickerCompositionPlan }[];
  readonly windows: readonly {
    readonly _label: string;
    readonly input: { readonly start: number; readonly length: number; readonly mediaDuration: number | null };
    readonly expected: { readonly start: number; readonly end: number; readonly frames: number };
  }[];
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'sticker-composition', 'sticker-composition.vectors.json'), 'utf8'),
) as Vectors;

describe('les vecteurs partagés (fixtures/sticker-composition), que Swift rejoue', () => {
  it('couvrent chaque genre de réponse', () => {
    expect(VECTORS.plans.map((plan) => plan.replyKind)).toEqual([...STICKER_REPLY_KINDS]);
  });

  it.each(VECTORS.plans.map((v) => [v._label, v] as const))('plan : %s', (_label, vector) => {
    expect(stickerCompositionPlan(vector.replyKind)).toEqual(vector.expected);
  });

  it.each(VECTORS.windows.map((v) => [v._label, v] as const))('fenêtre : %s', (_label, vector) => {
    const window = stickerVideoWindow({ ...vector.input, mediaDuration: vector.input.mediaDuration ?? Number.NaN });
    expect({ ...window, frames: stickerVideoFrameCount(window) }).toEqual(vector.expected);
  });
});

describe('le plan de composition', () => {
  it('garde chaque calque dans le carré, le sticker d’origine toujours présent', () => {
    for (const kind of STICKER_REPLY_KINDS) {
      const plan = stickerCompositionPlan(kind);
      expect(plan.side).toBe(STICKER_COMPOSITION_SIDE);
      expect(plan.layers.some((layer) => layer.role === 'origin')).toBe(true);
      for (const layer of plan.layers) {
        expect(layer.cx - layer.size / 2).toBeGreaterThanOrEqual(-0.05);
        expect(layer.cx + layer.size / 2).toBeLessThanOrEqual(1.05);
        expect(layer.cy - layer.size / 2).toBeGreaterThanOrEqual(-0.05);
        expect(layer.cy + layer.size / 2).toBeLessThanOrEqual(1.05);
      }
    }
  });

  it('une réponse écrite devient une légende, une image ou une vidéo passe dessous, le sticker posé dessus', () => {
    expect(stickerCompositionPlan('text').caption).not.toBeNull();
    expect(stickerCompositionPlan('text').layers.map((l) => l.role)).toEqual(['origin']);
    expect(stickerCompositionPlan('video').layers.map((l) => l.role)).toEqual(['reply', 'origin']);
    expect(stickerCompositionPlan('emoji').caption).toBeNull();
  });
});

describe('ce que le sticker construit veut dire', () => {
  it('garde l’humeur et la catégorie de l’origine, ajoute les mots de la réponse, et dit comment il a été construit', () => {
    const semantics = composedStickerSemantics({
      origin: { templateId: 'cat.animes.calin', mood: 'amour', category: 'tendresse', keywords: { fr: ['câlin', 'tendresse'], en: ['hug'] } },
      replyKind: 'video',
      replyKeywords: { fr: ['plage', 'câlin'] },
    });
    expect(semantics).toEqual({
      mood: 'amour',
      category: 'tendresse',
      keywords: { fr: ['câlin', 'tendresse', 'plage'], en: ['hug'] },
      composition: { replyKind: 'video', originTemplateId: 'cat.animes.calin' },
    });
  });

  it('sans sémantique d’origine, il dit au moins le genre de la réponse', () => {
    expect(composedStickerSemantics({ origin: null, replyKind: 'emoji' })).toEqual({ composition: { replyKind: 'emoji' } });
  });

  it('une composition malformée venue d’ailleurs est omise, le reste est gardé', () => {
    expect(parseStickerSemantics({ mood: 'amour', composition: { replyKind: 'hologram' } })).toEqual({ mood: 'amour' });
    expect(parseStickerSemantics({ composition: { replyKind: 'text', originTemplateId: 'pas un id !' } })).toEqual({ composition: { replyKind: 'text' } });
  });
});
