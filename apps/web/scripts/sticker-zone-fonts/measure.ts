/**
 * LES CHASSES DES POLICES DE ZONE (#23530) — mesure les polices servies sous
 * `public/stickers/catalogue/fonts/` et écrit la table que la mise en page
 * d'une zone lit (`packages/shared/types/sticker-zone-fonts.ts`), son miroir
 * Swift (`MeeshySDK/Stickers/Reference/StickerZoneFonts.swift`), son miroir
 * Kotlin (`apps/android/core/model/…/sticker/ref/StickerZoneFonts.kt`, #23225), et que les
 * miroirs comparent (`constants.zoneFonts` des vecteurs de
 * `packages/shared/fixtures/sticker-text-layout/`).
 *
 * La chasse d'une classe est la plus grande des chasses de ses glyphes, à la
 * graisse de la police, arrondie au millième SUPÉRIEUR. Un glyphe que la police
 * ne dessine pas est écrit par la police de repli : il compte sa chasse de
 * classe de la loi.
 *
 *   bun scripts/sticker-zone-fonts/run.ts           # écrit
 *   bun scripts/sticker-zone-fonts/run.ts --check   # refuse un écart
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { stickerGlyphAdvance, stickerZoneGlyphClass, type StickerZoneGlyphClass } from '@meeshy/shared/types/sticker-pack';
import type { StickerZoneFont } from '@meeshy/shared/types/sticker-zone-fonts';

import { CATALOGUE_FONTS, CATALOGUE_FONTS_DIR } from '../catalogue-instants/fonts';

type FontkitGlyph = { readonly id: number; readonly advanceWidth: number };
type FontkitFont = {
  readonly unitsPerEm: number;
  getVariation(settings: Record<string, number>): FontkitFont;
  hasGlyphForCodePoint(codePoint: number): boolean;
  glyphForCodePoint(codePoint: number): FontkitGlyph | null;
};
const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(path: string): FontkitFont };

export const ZONE_FONTS_MODULE = fileURLToPath(new URL('../../../../packages/shared/types/sticker-zone-fonts.ts', import.meta.url));
export const SWIFT_ZONE_FONTS = fileURLToPath(
  new URL('../../../../packages/MeeshySDK/Sources/MeeshySDK/Stickers/Reference/StickerZoneFonts.swift', import.meta.url),
);
export const KOTLIN_ZONE_FONTS = fileURLToPath(
  new URL('../../../../apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/sticker/ref/StickerZoneFonts.kt', import.meta.url),
);
export const LAYOUT_VECTORS = fileURLToPath(
  new URL('../../../../packages/shared/fixtures/sticker-text-layout/sticker-text-layout.vectors.json', import.meta.url),
);

const CLASSES: readonly StickerZoneGlyphClass[] = ['space', 'narrow', 'wide', 'capital', 'small', 'symbol'];
const LAST_MEASURED = 0x2e7f;

/** Les glyphes qu'une police de zone mesure, par classe : ceux à qui `stickerZoneGlyphClass` en donne une. */
export const measuredGlyphs = (kind: StickerZoneGlyphClass): readonly string[] =>
  Array.from({ length: LAST_MEASURED + 1 }, (_, code) => String.fromCodePoint(code)).filter((glyph) => stickerZoneGlyphClass(glyph) === kind);

const thousandthAbove = (value: number): number => Math.ceil(Math.round(value * 1e6) / 1e3) / 1e3;

type Measured = { readonly id: string; readonly font: StickerZoneFont };

export function measureZoneFonts(): readonly Measured[] {
  const glyphs = new Map(CLASSES.map((kind) => [kind, measuredGlyphs(kind)] as const));
  const widest = (kind: StickerZoneGlyphClass, advanceOf: (glyph: string) => number): number =>
    thousandthAbove(Math.max(...(glyphs.get(kind) ?? []).map(advanceOf)));
  return [...CATALOGUE_FONTS]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, file, weight }) => {
      const opened = fontkit.openSync(`${CATALOGUE_FONTS_DIR}/${file}`);
      const instance = weight === null ? opened : opened.getVariation({ wght: weight });
      const advanceOf = (glyph: string): number => {
        const code = glyph.codePointAt(0) as number;
        const drawn = instance.hasGlyphForCodePoint(code) ? instance.glyphForCodePoint(code) : null;
        return drawn === null || drawn.id === 0 ? stickerGlyphAdvance(glyph) : drawn.advanceWidth / instance.unitsPerEm;
      };
      const advances: StickerZoneFont['advances'] = {
        space: widest('space', advanceOf),
        narrow: widest('narrow', advanceOf),
        wide: widest('wide', advanceOf),
        capital: widest('capital', advanceOf),
        small: widest('small', advanceOf),
        symbol: widest('symbol', advanceOf),
      };
      return { id, font: { file: `fonts/${file}`, weight, advances } };
    });
}

const entryLine = ({ id, font }: Measured): string => {
  const a = font.advances;
  return `  '${id}': { file: '${font.file}', weight: ${font.weight}, advances: { space: ${a.space}, narrow: ${a.narrow}, wide: ${a.wide}, capital: ${a.capital}, small: ${a.small}, symbol: ${a.symbol} } },`;
};

export function zoneFontsModule(fonts: readonly Measured[]): string {
  const current = readFileSync(ZONE_FONTS_MODULE, 'utf8');
  const head = current.slice(0, current.indexOf('export const STICKER_ZONE_FONTS'));
  return `${head}export const STICKER_ZONE_FONTS: Readonly<Record<string, StickerZoneFont>> = {\n${fonts.map(entryLine).join('\n')}\n};\n`;
}

const swiftNumber = (value: number | null): string => (value === null ? 'nil' : Number.isInteger(value) ? `${value}.0` : `${value}`);

const swiftEntry = ({ id, font }: Measured): string => {
  const a = font.advances;
  const advances = `.init(space: ${swiftNumber(a.space)}, narrow: ${swiftNumber(a.narrow)}, wide: ${swiftNumber(a.wide)}, capital: ${swiftNumber(a.capital)}, small: ${swiftNumber(a.small)}, symbol: ${swiftNumber(a.symbol)})`;
  return `        "${id}": StickerZoneFont(file: "${font.file}", weight: ${swiftNumber(font.weight)},\n                                 advances: ${advances}),`;
};

export function swiftZoneFonts(fonts: readonly Measured[]): string {
  return `// Écrit par apps/web/scripts/sticker-zone-fonts/run.ts (#23530) depuis les polices servies : ne se modifie pas à la main.

/// Les chasses d'une police de zone par classe de glyphe (\`StickerTextMetrics.zoneGlyphClass\`), en fraction de la taille.
public struct StickerZoneFontAdvances: Hashable, Sendable {
    public let space, narrow, wide, capital, small, symbol: Double
}

/// Une police de zone, servie sous \`/stickers/catalogue/<file>\`, à sa graisse (\`wght\`) si elle est variable.
public struct StickerZoneFont: Hashable, Sendable {
    public let file: String
    public let weight: Double?
    public let advances: StickerZoneFontAdvances
}

/// La liste fermée des polices qu'une zone peut déclarer : la table de \`packages/shared/types/sticker-zone-fonts.ts\`.
public enum StickerZoneFonts {
    public static let table: [String: StickerZoneFont] = [
${fonts.map(swiftEntry).join('\n')}
    ]
}
`;
}

const kotlinNumber = (value: number | null): string => (value === null ? 'null' : Number.isInteger(value) ? `${value}.0` : `${value}`);

const kotlinEntry = ({ id, font }: Measured): string => {
  const a = font.advances;
  const advances = `StickerZoneFontAdvances(${[a.space, a.narrow, a.wide, a.capital, a.small, a.symbol].map(kotlinNumber).join(', ')})`;
  return `        "${id}" to StickerZoneFont("${font.file}", ${kotlinNumber(font.weight)}, ${advances}),`;
};

export function kotlinZoneFonts(fonts: readonly Measured[]): string {
  return `// Écrit par apps/web/scripts/sticker-zone-fonts/run.ts (#23530, #23225) depuis les polices servies : ne se modifie pas à la main.
package me.meeshy.sdk.model.sticker.ref

/** Les chasses d'une police de zone par classe de glyphe (\`StickerTextMetrics.zoneGlyphClass\`), en fraction de la taille. */
data class StickerZoneFontAdvances(
    val space: Double,
    val narrow: Double,
    val wide: Double,
    val capital: Double,
    val small: Double,
    val symbol: Double,
) {
    fun advance(glyphClass: StickerZoneGlyphClass): Double = when (glyphClass) {
        StickerZoneGlyphClass.SPACE -> space
        StickerZoneGlyphClass.NARROW -> narrow
        StickerZoneGlyphClass.WIDE -> wide
        StickerZoneGlyphClass.CAPITAL -> capital
        StickerZoneGlyphClass.SMALL -> small
        StickerZoneGlyphClass.SYMBOL -> symbol
    }
}

/** Une police de zone, servie sous \`/stickers/catalogue/<file>\`, à sa graisse (\`wght\`) si elle est variable. */
data class StickerZoneFont(val file: String, val weight: Double?, val advances: StickerZoneFontAdvances)

/** La liste fermée des polices qu'une zone peut déclarer : la table de \`packages/shared/types/sticker-zone-fonts.ts\`. */
object StickerZoneFonts {
    val TABLE: Map<String, StickerZoneFont> = mapOf(
${fonts.map(kotlinEntry).join('\n')}
    )
}
`;
}

const ZONE_FONTS_KEY = '"zoneFonts": ';

export function layoutVectors(fonts: readonly Measured[]): string {
  const current = readFileSync(LAYOUT_VECTORS, 'utf8');
  const table = JSON.stringify(Object.fromEntries(fonts.map(({ id, font }) => [id, font]))).replaceAll('":', '": ').replaceAll(',"', ', "');
  const start = current.indexOf(ZONE_FONTS_KEY);
  if (start < 0) throw new Error(`${LAYOUT_VECTORS} : les constantes n'ont pas de « zoneFonts »`);
  const open = start + ZONE_FONTS_KEY.length;
  return `${current.slice(0, open)}${table}${current.slice(closingBrace(current, open) + 1)}`;
}

/** L'accolade qui ferme l'objet ouvert à `open` : la table ne porte aucune chaîne qui contienne une accolade. */
const closingBrace = (text: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
    if (depth === 0) return i;
  }
  throw new Error(`${LAYOUT_VECTORS} : « zoneFonts » ne se ferme pas`);
};

/** Les quatre fichiers que la mesure écrit, et leur texte attendu. */
export const zoneFontOutputs = (fonts: readonly Measured[]): readonly (readonly [path: string, text: string])[] => [
  [ZONE_FONTS_MODULE, zoneFontsModule(fonts)],
  [LAYOUT_VECTORS, layoutVectors(fonts)],
  [SWIFT_ZONE_FONTS, swiftZoneFonts(fonts)],
  [KOTLIN_ZONE_FONTS, kotlinZoneFonts(fonts)],
];
