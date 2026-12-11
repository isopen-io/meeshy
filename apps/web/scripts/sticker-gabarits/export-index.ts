/**
 * LE CONTRAT ENTRE L'EXPORT iOS ET LE TOURNAGE DES GABARITS (#23144, lot C3).
 *
 * `StickerTemplateExport` (MeeshyUITests) écrit, à côté de ses PDF, un
 * `index.json` : par gabarit, sa page en points, le PDF de chaque variante
 * (`*` pour un dessin sans texte, une par langue pour un gabarit à légende) et,
 * pour les gabarits à emplacements, ses ZONES — la boîte de texte que le dessin
 * réserve, mesurée dans la page. Ce module le lit (Zod : c'est une frontière
 * entre deux outils et deux langages) et pose les zones sur le carré de 512 du
 * sticker gardé, avec le même cadrage que le film (`cairo-svg.ts`).
 *
 * Deux cents gabarits, tous ou rien : un index incomplet arrête le tournage.
 */
import { z } from 'zod';

import { STICKER_PACK_LIMITS, STICKER_TEXT_ALIGNS, STICKER_TEXT_WEIGHTS, fitStickerText, longestStickerText, type StickerTextZone } from '@meeshy/shared/types/sticker-pack';

import { GABARIT_CANVAS } from './cairo-svg';

export const GABARIT_COUNT = 200;
export const GABARIT_LANGUAGES = ['fr', 'en', 'de', 'es', 'it', 'pt-BR', 'ar'] as const;
export const GABARIT_ANY_LANGUAGE = '*';

const finite = z.number().check(z.refine(Number.isFinite));
const positive = finite.check(z.positive());

const zoneSchema = z.strictObject({
  slot: z.string().check(z.regex(/^[a-z][a-zA-Z0-9]*$/)),
  label: z.string().check(z.minLength(1), z.maxLength(40)),
  box: z.strictObject({ x: finite, y: finite, width: positive, height: positive }),
  fontSize: positive,
  maxLines: z.int().check(z.gte(1), z.lte(STICKER_PACK_LIMITS.maxLines)),
  maxLength: z.int().check(z.gte(1), z.lte(STICKER_PACK_LIMITS.maxTextLength)),
  defaultText: z.string().check(z.minLength(1)),
  color: z.string().check(z.regex(/^#[0-9A-F]{6}$/)),
  weight: z.enum(STICKER_TEXT_WEIGHTS),
  align: z.enum(STICKER_TEXT_ALIGNS),
});

const variantKeys = [GABARIT_ANY_LANGUAGE, ...GABARIT_LANGUAGES] as const;

const gabaritSchema = z
  .strictObject({
    id: z.string().check(z.regex(/^[a-z]+\.[a-zA-Z0-9]+$/)),
    family: z.string().check(z.regex(/^[a-z]+$/)),
    emoji: z.string().check(z.minLength(1)),
    page: z.strictObject({ width: positive, height: positive }),
    variants: z.partialRecord(z.enum(variantKeys), z.string().check(z.regex(/^[\w.-]+\.pdf$/))),
    zones: z.array(zoneSchema).check(z.maxLength(STICKER_PACK_LIMITS.maxZones)),
  })
  .check(
    z.refine((g) => g.id.startsWith(`${g.family}.`), { message: 'l’identifiant ne commence pas par sa famille' }),
    z.refine((g) => Object.keys(g.variants).length > 0, { message: 'aucune variante' }),
    z.refine((g) => g.variants[GABARIT_ANY_LANGUAGE] === undefined || Object.keys(g.variants).length === 1, { message: 'une variante « * » est seule' }),
    z.refine((g) => g.variants[GABARIT_ANY_LANGUAGE] !== undefined || GABARIT_LANGUAGES.every((lang) => g.variants[lang] !== undefined), { message: 'un gabarit à légende a ses sept langues' }),
  );

const indexSchema = z.strictObject({ schema: z.literal(1), gabarits: z.array(gabaritSchema) });

export type ExportedGabarit = z.infer<typeof gabaritSchema>;
export type ExportedZone = z.infer<typeof zoneSchema>;

/** L'index de l'export iOS, refusé s'il ne porte pas exactement deux cents gabarits uniques. */
export function parseGabaritExportIndex(input: unknown, expected: number | 'partiel' = GABARIT_COUNT): readonly ExportedGabarit[] {
  const { gabarits } = indexSchema.parse(input);
  const ids = new Set(gabarits.map((g) => g.id));
  if (ids.size !== gabarits.length || (expected !== 'partiel' && gabarits.length !== expected)) throw new Error(`l'index de l'export porte ${gabarits.length} gabarits (${ids.size} uniques), attendu ${expected}`);
  return gabarits;
}

/** La clé d'item d'un gabarit dans le pack : `location.pill` ⇒ `location-pill`, `text.speechBubble` ⇒ `text-speech-bubble`. */
export const gabaritItemKey = (id: string): string => id.replace('.', '-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

type Frame = { readonly scale: number; readonly dx: number; readonly dy: number };

/** Le cadrage de `normalizeCairoSvg` : la page mise à l'échelle et centrée dans le carré de 512. */
export const gabaritFrame = (page: ExportedGabarit['page']): Frame => {
  const scale = GABARIT_CANVAS / Math.max(page.width, page.height);
  return { scale, dx: (GABARIT_CANVAS - page.width * scale) / 2, dy: (GABARIT_CANVAS - page.height * scale) / 2 };
};

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Une zone mesurée dans la page, posée sur le carré de 512 ; la boîte ne sort jamais de la toile. */
export function zoneOnCanvas(zone: ExportedZone, frame: Frame): StickerTextZone {
  const x = clamp(Math.floor(frame.dx + zone.box.x * frame.scale), 0, GABARIT_CANVAS);
  const y = clamp(Math.floor(frame.dy + zone.box.y * frame.scale), 0, GABARIT_CANVAS);
  const width = Math.min(GABARIT_CANVAS - x, Math.ceil(zone.box.width * frame.scale));
  const height = Math.min(GABARIT_CANVAS - y, Math.ceil(zone.box.height * frame.scale));
  const maxFontSize = clamp(Math.round(zone.fontSize * frame.scale), STICKER_PACK_LIMITS.minFontSize, STICKER_PACK_LIMITS.maxFontSize);
  return {
    slot: zone.slot,
    label: zone.label,
    box: { x, y, width, height },
    defaultText: zone.defaultText,
    maxLength: zone.maxLength,
    maxLines: zone.maxLines,
    minFontSize: STICKER_PACK_LIMITS.minFontSize,
    maxFontSize,
    color: zone.color,
    weight: zone.weight,
    align: zone.align,
  };
}

/** Les problèmes d'une zone posée : un texte par défaut ou le plus long texte admis qui ne logent pas. */
export function zoneFitProblems(zone: StickerTextZone): readonly string[] {
  return [
    ...(fitStickerText(zone.defaultText, zone) === null ? [`${zone.slot} : le texte par défaut ne loge pas`] : []),
    ...(fitStickerText(longestStickerText(zone), zone) === null ? [`${zone.slot} : ${zone.maxLength} caractères ne logent pas`] : []),
  ];
}
