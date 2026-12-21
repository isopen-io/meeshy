/**
 * **UN STICKER CONSTRUIT À PARTIR D'UNE RÉPONSE** (#22982, décision porteur
 * du 2026-12-08) — quelle que soit la réponse à un sticker (texte, emoji,
 * sticker, image, quelques secondes de vidéo), l'appareil compose un nouveau
 * sticker des deux. Rien ne passe par un serveur : cette loi dit seulement
 * OÙ chaque calque se pose dans le carré, COMBIEN de temps dure un sticker
 * tiré d'une vidéo, et ce que le sticker construit VEUT DIRE. Chaque client
 * peint avec ses propres outils ; les vecteurs partagés
 * (`fixtures/sticker-composition/`) tiennent les trois rendus ensemble.
 *
 * Les positions sont des fractions du côté : `cx`, `cy` le centre du calque,
 * `size` son côté, `rotation` en degrés. Les calques se peignent dans l'ordre
 * du tableau, le premier dessous.
 */
import { STICKER_CATALOGUE_LANGUAGES, type StickerCatalogueLanguage } from '../types/sticker-catalogue.js';
import { STICKER_SEMANTICS_LIMITS, parseStickerSemantics, type StickerReplyKind, type StickerSemantics } from '../types/sticker-copy.js';

export const STICKER_COMPOSITION_SIDE = 512;
export const STICKER_COMPOSITION_FPS = 10;
export const STICKER_VIDEO_WINDOW = { minSeconds: 2, maxSeconds: 3 } as const;

export type StickerCompositionLayer = {
  readonly role: 'origin' | 'reply';
  readonly cx: number;
  readonly cy: number;
  readonly size: number;
  readonly rotation: number;
  /** Rayon des coins, en fraction du côté du calque : une image ou une vidéo se pose dans un cadre arrondi. */
  readonly cornerRadius: number;
};

/** La bande de texte d'une réponse écrite : un rectangle, deux lignes au plus. */
export type StickerCompositionCaption = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly maxLines: number;
};

export type StickerCompositionPlan = {
  readonly side: number;
  readonly layers: readonly StickerCompositionLayer[];
  readonly caption: StickerCompositionCaption | null;
};

const layer = (role: StickerCompositionLayer['role'], cx: number, cy: number, size: number, rotation = 0, cornerRadius = 0): StickerCompositionLayer => ({
  role,
  cx,
  cy,
  size,
  rotation,
  cornerRadius,
});

const PLANS: Readonly<Record<StickerReplyKind, Omit<StickerCompositionPlan, 'side'>>> = {
  text: {
    layers: [layer('origin', 0.5, 0.4, 0.72)],
    caption: { x: 0.06, y: 0.76, width: 0.88, height: 0.2, maxLines: 2 },
  },
  emoji: {
    layers: [layer('origin', 0.5, 0.5, 0.86), layer('reply', 0.76, 0.76, 0.36, 12)],
    caption: null,
  },
  sticker: {
    layers: [layer('origin', 0.36, 0.56, 0.64, -6), layer('reply', 0.66, 0.44, 0.64, 6)],
    caption: null,
  },
  image: {
    layers: [layer('reply', 0.5, 0.5, 0.9, 0, 0.12), layer('origin', 0.3, 0.72, 0.5)],
    caption: null,
  },
  video: {
    layers: [layer('reply', 0.5, 0.5, 0.9, 0, 0.12), layer('origin', 0.3, 0.72, 0.5)],
    caption: null,
  },
};

/** Où se posent le sticker d'origine et la réponse, dans le carré de 512. */
export function stickerCompositionPlan(replyKind: StickerReplyKind): StickerCompositionPlan {
  return { side: STICKER_COMPOSITION_SIDE, ...PLANS[replyKind] };
}

export type StickerVideoWindow = { readonly start: number; readonly end: number };

/**
 * La fenêtre de vidéo retenue, en secondes : entre 2 et 3 s, entièrement dans
 * la vidéo. Une vidéo plus courte que 2 s est prise entière. Une demande hors
 * de la vidéo glisse jusqu'à y tenir, sans changer de longueur.
 */
export function stickerVideoWindow(input: { readonly start: number; readonly length: number; readonly mediaDuration: number }): StickerVideoWindow {
  const media = Number.isFinite(input.mediaDuration) && input.mediaDuration > 0 ? input.mediaDuration : 0;
  if (media <= STICKER_VIDEO_WINDOW.minSeconds) return { start: 0, end: media };
  const wanted = Number.isFinite(input.length) ? input.length : STICKER_VIDEO_WINDOW.maxSeconds;
  const length = Math.min(media, Math.max(STICKER_VIDEO_WINDOW.minSeconds, Math.min(STICKER_VIDEO_WINDOW.maxSeconds, wanted)));
  const requested = Number.isFinite(input.start) ? input.start : 0;
  const start = Math.min(media - length, Math.max(0, requested));
  return { start: round(start), end: round(start + length) };
}

const round = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/** Le nombre d'images d'un sticker tiré d'une fenêtre de vidéo ; une fenêtre vide n'en a aucune. */
export function stickerVideoFrameCount(window: StickerVideoWindow): number {
  return window.end > window.start ? Math.max(1, Math.round((window.end - window.start) * STICKER_COMPOSITION_FPS)) : 0;
}

type PerLanguageKeywords = Partial<Readonly<Record<StickerCatalogueLanguage, readonly string[]>>>;

/**
 * Ce que le sticker construit VEUT DIRE : l'humeur et la catégorie de
 * l'origine, ses mots-clés suivis de ceux de la réponse dans chaque langue,
 * le genre de la réponse et le gabarit d'origine. Le résultat repasse par
 * `parseStickerSemantics` : il tient les mêmes bornes qu'une sémantique copiée.
 */
export function composedStickerSemantics(input: {
  readonly origin: StickerSemantics | null;
  readonly replyKind: StickerReplyKind;
  readonly replyKeywords?: PerLanguageKeywords;
}): StickerSemantics {
  const origin = input.origin ?? {};
  const keywords = Object.fromEntries(
    STICKER_CATALOGUE_LANGUAGES.flatMap((language) => {
      const merged = [...new Set([...(origin.keywords?.[language] ?? []), ...(input.replyKeywords?.[language] ?? [])])].slice(0, STICKER_SEMANTICS_LIMITS.maxKeywordsPerLanguage);
      return merged.length === 0 ? [] : [[language, merged] as const];
    }),
  );
  const draft = {
    ...(origin.mood === undefined ? {} : { mood: origin.mood }),
    ...(origin.category === undefined ? {} : { category: origin.category }),
    ...(Object.keys(keywords).length === 0 ? {} : { keywords }),
    composition: { replyKind: input.replyKind, ...(origin.templateId === undefined ? {} : { originTemplateId: origin.templateId }) },
  };
  return parseStickerSemantics(draft) ?? { composition: { replyKind: input.replyKind } };
}
