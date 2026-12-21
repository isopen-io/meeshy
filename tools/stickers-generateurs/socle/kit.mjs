// LE KIT DU SOCLE (#24016) : ce que partagent les familles qui dessinent le socle de chaque pack — le texte en tracés,
// la découpe d'autocollant, les pictogrammes. Le STYLE, lui, appartient à chaque famille (`familles/*.mjs`).
//
// Le texte est vectorisé avec les polices du catalogue (`apps/web/public/stickers/catalogue/fonts`, la liste fermée
// des zones, #23530) : le relevé des Instants (`apps/web/scripts/catalogue-instants.ts`) relit chaque ligne et en
// tire la zone que le client réécrit, dans la même police. Chaque contour commence par un segment nul (`Mx yLx y`) :
// c'est la signature à laquelle le relevé reconnaît un tracé de texte (`isTextPath`).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
export const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
const req = createRequire(join(REPO, 'apps/web/package.json'));
const fontkit = req('fontkit');

export const INK = '#1c1941';
export const r1 = (n) => Math.round(n * 10) / 10;
export const r2 = (n) => Math.round(n * 100) / 100;

/** Les polices du catalogue : l'identifiant de zone → son fichier et sa graisse (variable : une instance). */
const FONT_FILES = {
  'quicksand-700': ['quicksand.ttf', 700], 'quicksand-600': ['quicksand.ttf', 600], 'baloo2-800': ['baloo2.ttf', 800],
  'fredoka-700': ['fredoka.ttf', 700], 'orbitron-800': ['orbitron.ttf', 800], 'caveat-700': ['caveat.ttf', 700],
  anton: ['anton.ttf'], bangers: ['bangers.ttf'], 'bebas-neue': ['bebas-neue.ttf'], bungee: ['bungee.ttf'],
  'cabin-sketch-700': ['cabin-sketch-700.ttf'], 'caveat-brush': ['caveat-brush.ttf'], 'courier-prime-700': ['courier-prime-700.ttf'],
  'covered-by-your-grace': ['covered-by-your-grace.ttf'], 'finger-paint': ['finger-paint.ttf'], 'gloria-hallelujah': ['gloria-hallelujah.ttf'],
  'gochi-hand': ['gochi-hand.ttf'], knewave: ['knewave.ttf'], 'londrina-sketch': ['londrina-sketch.ttf'], 'luckiest-guy': ['luckiest-guy.ttf'],
  neonderthaw: ['neonderthaw.ttf'], parisienne: ['parisienne.ttf'], 'patrick-hand': ['patrick-hand.ttf'], 'permanent-marker': ['permanent-marker.ttf'],
  'pinyon-script': ['pinyon-script.ttf'], 'rock-salt': ['rock-salt.ttf'], 'rubik-wet-paint': ['rubik-wet-paint.ttf'], rye: ['rye.ttf'],
  'share-tech-mono': ['share-tech-mono.ttf'], 'space-mono-700': ['space-mono-700.ttf'], 'special-elite': ['special-elite.ttf'],
  'tilt-neon': ['tilt-neon.ttf'], allura: ['allura.ttf'],
};
const opened = new Map();
export function font(id) {
  if (!opened.has(id)) {
    const entry = FONT_FILES[id];
    if (entry === undefined) throw new Error(`police hors du catalogue : ${id}`);
    const base = fontkit.openSync(join(CATALOGUE, 'fonts', entry[0]));
    opened.set(id, entry[1] === undefined ? base : base.getVariation({ wght: entry[1] }));
  }
  return opened.get(id);
}
/**
 * La mise en ligne SANS substitution contextuelle (ligatures, alternances) : chaque caractère garde le glyphe que
 * sa table de caractères désigne, le seul que le relevé et les clients connaissent.
 */
const PLAIN = { liga: false, clig: false, calt: false, dlig: false, rlig: false, salt: false, swsh: false };
const layout = (f, str) => f.layout(str, PLAIN);
const capHeight = (f) => (f['OS/2']?.capHeight || f.capHeight || 0.7 * f.unitsPerEm) / f.unitsPerEm;

/** La largeur d'une ligne à la taille `size`. */
export function measure(str, fontId, size, ls = 0) {
  const f = font(fontId);
  const run = layout(f, str);
  const k = size / f.unitsPerEm;
  return run.positions.reduce((sum, p) => sum + p.xAdvance * k, 0) + ls * size * Math.max(0, run.glyphs.length - 1);
}

/**
 * Les chasses COMPTÉES de chaque police de zone, lues dans la table que les clients lisent
 * (`packages/shared/types/sticker-zone-fonts.ts`, générée) : la largeur qu'une zone réserve à son texte vient
 * d'elles, pas des glyphes dessinés — et un contenant qui ne tient que le dessin laisse sa zone déborder.
 */
const ZONE_ADVANCES = Object.fromEntries(
  [...readFileSync(join(REPO, 'packages/shared/types/sticker-zone-fonts.ts'), 'utf8').matchAll(/'([a-z0-9-]+)': \{ file: [^{]*advances: \{ ([^}]*) \} \}/g)].map(([, id, list]) => [
    id,
    Object.fromEntries(list.split(', ').map((pair) => [pair.split(': ')[0], Number(pair.split(': ')[1])])),
  ]),
);
const NARROW = new Set([...`il.,:;|!'’ı`]);
const WIDE = new Set([...'MWmw@%&Ææß']);
const spans = (code, list) => list.some(([from, to]) => code >= from && code <= to);
/** La classe d'un glyphe, dans l'ordre de `stickerZoneGlyphClass` (`packages/shared/types/sticker-pack.ts`). */
const glyphClass = (char) => {
  const code = char.codePointAt(0) ?? 0;
  if (char === ' ') return 'space';
  if (NARROW.has(char)) return 'narrow';
  if (WIDE.has(char)) return 'wide';
  if (spans(code, [[0x41, 0x5a], [0xc0, 0xd6], [0xd8, 0xde]])) return 'capital';
  if (spans(code, [[0x30, 0x39], [0x61, 0x7a], [0xdf, 0xf6], [0xf8, 0xff]])) return 'small';
  return spans(code, [[0x21, 0x2f], [0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e]]) ? 'symbol' : null;
};

/**
 * La largeur qu'une zone COMPTE pour `str` à la taille `size` dans la police `fontId` (`stickerTextWidth`) : celle
 * que le relevé réserve à la ligne réécrite. Une police hors de la table, ou un glyphe hors de ses classes, rend
 * `null` — le contenant se mesure alors sur le dessin seul.
 */
export function countedWidth(str, fontId, size) {
  const advances = ZONE_ADVANCES[fontId];
  if (advances === undefined) return null;
  const classes = [...str].map(glyphClass);
  return classes.includes(null) ? null : classes.reduce((sum, c) => sum + advances[c], 0) * size;
}

/**
 * Une ligne de texte en tracé. `cy` centre la hauteur de capitale (sinon `y` est la ligne de base) ; `maxW` réduit la
 * taille jusqu'à ce que la ligne tienne. Rend `{ d, w, size, x0, base }`.
 */
export function line(str, fontId, size0, o = {}) {
  const f = font(fontId);
  const ls = o.ls ?? 0;
  const w0 = measure(str, fontId, size0, ls);
  const size = o.maxW !== undefined && w0 > o.maxW ? (size0 * o.maxW) / w0 : size0;
  const w = measure(str, fontId, size, ls);
  const x = o.x ?? 120;
  const x0 = o.anchor === 'start' ? x : o.anchor === 'end' ? x - w : x - w / 2;
  const base = o.cy !== undefined ? o.cy + (capHeight(f) * size) / 2 : o.y ?? 120;
  const k = size / f.unitsPerEm;
  const run = layout(f, str);
  let pen = x0;
  let d = '';
  run.glyphs.forEach((glyph, i) => {
    const P = (args, j) => `${r2(pen + args[j] * k)} ${r2(base - args[j + 1] * k)}`;
    for (const c of glyph.path.commands) {
      if (c.command === 'moveTo') d += `M${P(c.args, 0)}L${P(c.args, 0)}`;
      else if (c.command === 'lineTo') d += `L${P(c.args, 0)}`;
      else if (c.command === 'quadraticCurveTo') d += `Q${P(c.args, 0)} ${P(c.args, 2)}`;
      else if (c.command === 'bezierCurveTo') d += `C${P(c.args, 0)} ${P(c.args, 2)} ${P(c.args, 4)}`;
      else if (c.command === 'closePath') d += 'Z';
    }
    pen += run.positions[i].xAdvance * k + ls * size;
  });
  return { d, w, size, x0, base };
}

/** Une ligne de texte posée, marquée `data-t` (son rang dans le dessin) : ce que le relevé lit. */
export const textPath = (t, str, fontId, size, o = {}, attrs = '') => {
  const l = line(str, fontId, size, o);
  return `<path data-t="${t}" d="${l.d}" fill="${o.fill ?? INK}"${attrs ? ` ${attrs}` : ''}/>`;
};

/** La découpe d'autocollant des Instants nets : ombre nette, liseré blanc, puis le dessin. Aucun filtre. */
export const dieCut = (sil, art, rot = 0) => {
  const R = (s) => (rot ? `<g transform="rotate(${rot} 120 120)">${s}</g>` : s);
  return `<g transform="translate(0 5)" opacity=".15">${R(`<g fill="${INK}" stroke="${INK}" stroke-width="13" stroke-linejoin="round" stroke-linecap="round">${sil}</g>`)}</g>${R(`<g fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round" stroke-linecap="round">${sil}</g>${art}`)}`;
};

/** Un pictogramme Phosphor (licence MIT, #22812), recoloré. */
const PHOSPHOR = join(REPO, 'node_modules/@phosphor-icons/core/assets');
const icons = new Map();
export function icon(name, cx, cy, size, color, weight = 'fill') {
  const key = `${name}|${weight}`;
  if (!icons.has(key)) {
    const file = join(PHOSPHOR, weight, `${name}${weight === 'regular' ? '' : `-${weight}`}.svg`);
    icons.set(key, readFileSync(file, 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect width="256" height="256" fill="none"\/>/g, ''));
  }
  return `<g transform="translate(${r2(cx - size / 2)} ${r2(cy - size / 2)}) scale(${r2(size / 256)})" fill="${color}">${icons.get(key)}</g>`;
}

/** Un dessin complet du catalogue : sa boîte de vue, son mouvement, ses dégradés, son corps. */
export const svgDoc = ({ viewBox = '0 0 240 240', css, defs = '', body }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><style>${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;

export const linear = (id, a, b, vertical = false) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 1}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

/** Un générateur pseudo-aléatoire stable : le même pack dessine toujours le même socle. */
export function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
export const hash = (str) => [...String(str)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
