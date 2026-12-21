/**
 * RÉÉCRIRE UNE LIGNE DE DONNÉE DANS UNE POLICE SERVIE (#23596) — une ligne
 * que le relevé ne relit pas ne devient jamais une donnée : son dessin la
 * garde figée. Le plus souvent, sa police est connue mais le convertisseur
 * en a déformé les contours (une autre version de la police, un contour
 * simplifié) ; parfois la police n'existe chez aucune fonderie libre.
 *
 * Dans les deux cas, la ligne est réécrite : le même texte, dans la police
 * servie la plus semblable, posé dans la boîte de l'original — la hauteur de
 * l'encre donne la taille, la largeur donne l'interlettrage. Le tracé émis a
 * la forme du convertisseur (chaque contour s'ouvre sur un segment nul), si
 * bien que le relevé le relit comme les autres.
 *
 * Une ligne sur deux rangées (« dans » au-dessus de « 10 min ») devient deux
 * tracés : une ligne se relit sur UNE ligne de base.
 */
import { createRequire } from 'node:module';

import { pathDigest } from './blank';
import { type Box, pathContours } from './glyph-reader';

type FontkitCommand = { readonly command: string; readonly args: readonly number[] };
type FontkitGlyph = {
  readonly path: { readonly commands: readonly FontkitCommand[] };
  readonly bbox: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
};
type FontkitRun = { readonly glyphs: readonly FontkitGlyph[]; readonly positions: readonly { readonly xAdvance: number; readonly xOffset: number }[] };
type FontkitFont = { readonly unitsPerEm: number; layout(text: string, features: Record<string, boolean>): FontkitRun; getVariation(settings: Record<string, number>): FontkitFont };

const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(path: string): FontkitFont };

export type TypesetFont = { readonly file: string; readonly weight: number | null };

/** Les décimales d'un tracé : la réécriture garde celles de l'original (de zéro à deux), et donc son poids. */
export const decimalsOf = (d: string): number => Math.max(0, ...[...d.matchAll(/\.(\d+)/g)].map((m) => (m[1] as string).length));
export type Typeset = { readonly d: string; readonly size: number };

/** L'interlettrage reste dans ce que la main d'un graphiste admet : de −8 % à +35 % du corps. */
const TIGHTEST = -0.08;
const LOOSEST = 0.35;

/**
 * Sans substitution : le relevé lit les glyphes PAR DÉFAUT de chaque caractère. Une alternative
 * contextuelle (le « n » de Caveat devant un « f ») ou une ligature n'en est pas un.
 */
const PLAIN = { calt: false, liga: false, clig: false, dlig: false, rlig: false, salt: false } as const;

const opened = new Map<string, FontkitFont>();
const openFont = (font: TypesetFont): FontkitFont => {
  const key = `${font.file}@${font.weight ?? ''}`;
  const known = opened.get(key);
  if (known !== undefined) return known;
  const file = fontkit.openSync(font.file);
  const instance = font.weight === null ? file : file.getVariation({ wght: font.weight });
  opened.set(key, instance);
  return instance;
};

type Placed = { readonly glyph: FontkitGlyph; readonly x: number };

const placedGlyphs = (run: FontkitRun): readonly Placed[] =>
  run.glyphs.reduce<{ readonly placed: readonly Placed[]; readonly pen: number }>(
    ({ placed, pen }, glyph, i) => {
      const position = run.positions[i] ?? { xAdvance: 0, xOffset: 0 };
      return { placed: [...placed, { glyph, x: pen + position.xOffset }], pen: pen + position.xAdvance };
    },
    { placed: [], pen: 0 },
  ).placed;

const commandOf = (command: FontkitCommand, at: (x: number, y: number) => string): string => {
  const points = Array.from({ length: command.args.length / 2 }, (_, i) => at(command.args[2 * i] as number, command.args[2 * i + 1] as number));
  if (command.command === 'moveTo') return `M${points[0]}L${points[0]}`;
  if (command.command === 'lineTo') return `L${points[0]}`;
  if (command.command === 'quadraticCurveTo') return `Q${points.join(' ')}`;
  if (command.command === 'bezierCurveTo') return `C${points.join(' ')}`;
  return command.command === 'closePath' ? 'Z' : '';
};

/** Le texte, dans la police donnée, posé dans la boîte d'encre `box` : centré, à la hauteur de la boîte, à sa largeur par l'interlettrage. */
export function typesetLine(font: TypesetFont, text: string, box: Box, decimals = 2): Typeset {
  const round = (n: number): number => Number(n.toFixed(decimals));
  const face = openFont(font);
  const inked = placedGlyphs(face.layout(text, PLAIN)).filter((placed) => placed.glyph.path.commands.length > 0);
  if (inked.length === 0) throw new Error(`« ${text} » n'a aucun glyphe dans ${font.file}`);
  const minX = Math.min(...inked.map((p) => p.x + p.glyph.bbox.minX));
  const maxX = Math.max(...inked.map((p) => p.x + p.glyph.bbox.maxX));
  const minY = Math.min(...inked.map((p) => p.glyph.bbox.minY));
  const maxY = Math.max(...inked.map((p) => p.glyph.bbox.maxY));
  const [left, top, right, bottom] = box;
  const gaps = Math.max(1, inked.length - 1);
  const byHeight = (bottom - top) / (maxY - minY);
  const tight = (right - left - (maxX - minX) * byHeight) / gaps < TIGHTEST * face.unitsPerEm * byHeight;
  const scale = tight ? (right - left) / (maxX - minX + TIGHTEST * face.unitsPerEm * gaps) : byHeight;
  const spacing = Math.min(LOOSEST * face.unitsPerEm * scale, tight ? TIGHTEST * face.unitsPerEm * scale : (right - left - (maxX - minX) * scale) / gaps);
  const inkWidth = (maxX - minX) * scale + spacing * gaps;
  const originX = left + (right - left - inkWidth) / 2 - minX * scale;
  const baseline = top + (bottom - top - (maxY - minY) * scale) / 2 + maxY * scale;
  const d = inked
    .map((placed, i) => {
      const dx = originX + placed.x * scale + i * spacing;
      return placed.glyph.path.commands.map((command) => commandOf(command, (x, y) => `${round(dx + x * scale)} ${round(baseline - y * scale)}`)).join('');
    })
    .join('');
  return { d, size: Number((face.unitsPerEm * scale).toFixed(2)) };
}

/** Les contours d'un tracé, par rangée : la coupure passe dans le plus grand écart vertical entre les centres des contours. */
export function splitRows(d: string, count: number): readonly { readonly d: string; readonly box: Box }[] {
  const parts = d.split(/(?=M)/).filter((part) => part.trim() !== '');
  const contours = pathContours(d);
  const boxOf = (indices: readonly number[]): Box => {
    const boxes = indices.map((i) => (contours[i] as (typeof contours)[number]).box);
    return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  };
  const all = contours.map((_, i) => i);
  if (count === 1) return [{ d, box: boxOf(all) }];
  if (count !== 2) throw new Error(`une ligne se coupe en une ou deux rangées, pas ${count}`);
  const middle = (i: number): number => {
    const box = (contours[i] as (typeof contours)[number]).box;
    return (box[1] + box[3]) / 2;
  };
  const levels = [...new Set(all.map(middle))].sort((a, b) => a - b);
  const cut = levels.slice(1).reduce<{ readonly gap: number; readonly at: number }>(
    (best, level, i) => (level - (levels[i] as number) > best.gap ? { gap: level - (levels[i] as number), at: (level + (levels[i] as number)) / 2 } : best),
    { gap: -1, at: 0 },
  ).at;
  return [all.filter((i) => middle(i) < cut), all.filter((i) => middle(i) >= cut)].map((indices) => ({
    d: indices.map((i) => parts[i]).join(''),
    box: boxOf(indices),
  }));
}

/** Une ligne à réécrire : le tracé d'origine (son empreinte), le texte de chaque rangée, la police servie. */
export type Rewrite = { readonly digest: string; readonly rows: readonly string[]; readonly font: string };

/**
 * Le SVG dont chaque tracé désigné est réécrit, avec ses doublures (même
 * tracé, même empreinte). Une ligne sur deux rangées devient deux éléments
 * aux mêmes attributs. Un tracé absent laisse le SVG tel quel : la réécriture
 * se rejoue sans effet. Les coordonnées gardent les décimales de l'original,
 * sauf si `decimals` en impose d'autres.
 */
export function rewriteSvg(svg: string, rewrites: readonly Rewrite[], fontOf: (id: string) => TypesetFont, decimals?: number): string {
  const byDigest = new Map(rewrites.map((rewrite) => [rewrite.digest, rewrite]));
  return svg.replace(/<path\b[^>]*?\sd="([^"]*)"[^>]*\/>/g, (whole, d: string) => {
    const rewrite = byDigest.get(pathDigest(d));
    if (rewrite === undefined) return whole;
    const font = fontOf(rewrite.font);
    return splitRows(d, rewrite.rows.length)
      .map((row, i) => whole.replace(` d="${d}"`, ` d="${typesetLine(font, rewrite.rows[i] as string, row.box, decimals ?? decimalsOf(d)).d}"`))
      .join('');
  });
}
