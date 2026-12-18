import { emojiGlyphFromStickerKey, readStickerRef, type StickerRef } from '@meeshy/shared/types/sticker-ref';

import { isMeeTemplate } from '@/lib/mee/template';
import { catalogueAssetOfTemplate } from '@/lib/stickers/catalogue';

import { STICKER_IMAGE_FALLBACK_EMOJI, stickerGlyph } from './sticker';

/**
 * **CE QUI PEINT UN STICKER POSÉ, DANS L'ORDRE OÙ ON L'ESSAIE** (#22969) — la
 * cascade de la bulle (`message-body-blocks.tsx`, `RenderSource.resolve` de
 * `BubbleSticker.swift`) portée à la scène :
 *
 * 1. le GABARIT vectoriel — un `cat.<id>` par son SVG du catalogue, un
 *    `mee.<id>` par le moteur Mee : net à toute échelle, animé ;
 * 2. l'IMAGE jointe (`postMediaId`/`mediaURL` résolue par le porteur), pour un
 *    gabarit que ce binaire ne dessine pas ou dont le dessin manque ;
 * 3. l'EMOJI de repli que le gabarit déclare ;
 * 4. le repli GÉNÉRIQUE (`STICKER_IMAGE_FALLBACK_EMOJI`).
 *
 * Sans gabarit, l'emoji EST le sticker : il passe avant l'image. Une liste
 * vide REJETTE l'objet (`stickerGlyph` reste la seule loi d'admission). La
 * dernière entrée est toujours un glyphe : la couche n'a jamais rien à peindre
 * de vide.
 */
export type StickerRendition =
  | { readonly kind: 'ref'; readonly ref: Exclude<StickerRef, { readonly kind: 'emoji' }> }
  | { readonly kind: 'catalogue'; readonly asset: string }
  | { readonly kind: 'mee'; readonly templateId: string; readonly slots: Readonly<Record<string, string>> }
  | { readonly kind: 'image'; readonly src: string }
  | { readonly kind: 'glyph'; readonly glyph: string };

const nonEmptyString = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

const textSlots = (value: unknown): Readonly<Record<string, string>> =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : {};

function templateRendition(templateId: string, payload: Record<string, unknown>): StickerRendition | undefined {
  if (isMeeTemplate(templateId)) return { kind: 'mee', templateId, slots: textSlots(payload.slots) };
  const asset = catalogueAssetOfTemplate(templateId);
  return asset === null ? undefined : { kind: 'catalogue', asset };
}

/**
 * LA RÉFÉRENCE D'ABORD (#23218) — `payload.ref` (contrat `canvas-v3`, iOS
 * `StorySticker.ref`) : l'adresse du sticker posé. Une référence emoji est son
 * glyphe ; une autre se dessine par `StickerRefView`, puis la cascade d'avant
 * sert de repli, l'`alt` tenant lieu de glyphe quand rien d'autre n'en donne.
 */
function refRenditions(ref: StickerRef, payload: Record<string, unknown>, imageSrc: string | undefined): readonly StickerRendition[] {
  if (ref.kind === 'emoji') {
    const glyph = emojiGlyphFromStickerKey(ref.key);
    return glyph === null ? legacyRenditions(payload, imageSrc) : [{ kind: 'glyph', glyph }];
  }
  const legacy = stickerGlyph(payload) === null ? [] : legacyRenditions(payload, imageSrc);
  const alt = ref.kind === 'provider' ? ref.title : ref.alt;
  const tail: readonly StickerRendition[] =
    legacy.length > 0 ? legacy : [...(imageSrc === undefined ? [] : [{ kind: 'image' as const, src: imageSrc }]), { kind: 'glyph', glyph: alt === '' ? STICKER_IMAGE_FALLBACK_EMOJI : alt }];
  return [{ kind: 'ref', ref }, ...tail];
}

export function stickerRenditions(payload: Record<string, unknown>, imageSrc: string | undefined): readonly StickerRendition[] {
  const ref = readStickerRef(payload.ref);
  if (ref !== null) return refRenditions(ref, payload, imageSrc);
  if (stickerGlyph(payload) === null) return [];
  return legacyRenditions(payload, imageSrc);
}

function legacyRenditions(payload: Record<string, unknown>, imageSrc: string | undefined): readonly StickerRendition[] {
  const templateId = nonEmptyString(payload.templateId);
  const emoji = nonEmptyString(payload.emoji);
  if (templateId === undefined && emoji !== undefined) return [{ kind: 'glyph', glyph: emoji }];
  const vector = templateId === undefined ? undefined : templateRendition(templateId, payload);
  return [
    ...(vector === undefined ? [] : [vector]),
    ...(imageSrc === undefined ? [] : [{ kind: 'image' as const, src: imageSrc }]),
    { kind: 'glyph', glyph: emoji ?? STICKER_IMAGE_FALLBACK_EMOJI },
  ];
}
