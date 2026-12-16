// LA MANIÈRE DE L'ATELIER V6 (#24038) : ce que partagent les neuf packs de l'atelier (`calendrier`, `meteo-fetes`,
// `lieux`, `monuments`, `duos`, `kawaii`, `droles`, `culture`, `geek`), relu dans leurs SVG — le générateur de
// l'atelier vit hors du dépôt (#23804). Chaque pièce y est une forme en aplat cernée d'encre (`#1c1941`, trait de
// 4,8 posé SOUS l'aplat, `paint-order="stroke"`), découpée d'un liseré blanc de 14,8 qui la détache de ce qui est
// derrière ; les visages ont des yeux d'encre à reflet blanc, une bouche, et des joues roses à 55 %.
//
// Les PERSONNAGES ne sont pas redessinés : ils sont ceux des stickers du pack, lus dans leur fichier et reposés tels
// quels (`cast`) — leurs pièces, leurs mouvements, leurs dégradés. Seul ce que le socle ajoute (le contenant de la
// donnée, l'épingle, les étincelles, la route) est tracé ici, dans la même manière.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CATALOGUE, r1, r2 } from '../kit.mjs';

export const INK = '#1c1941';
export const CUT = 14.8;
export const SW = 4.8;
export const BLUSH = '#fb7185';

/* ------------------------------------------------------------------ les pièces, dans la manière */

/** Le liseré blanc d'autocollant derrière une ou plusieurs formes. */
export const halo = (ds, w = CUT) => `<g fill="#fff" stroke="#fff" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round">${ds.map((d) => `<path d="${d}"/>`).join('')}</g>`;
/** Une forme en aplat cernée d'encre, le trait sous l'aplat. */
export const paint = (d, fill, sw = SW) => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${sw}" paint-order="stroke" stroke-linejoin="round"/>`;
/** Un trait d'encre ouvert (bras, tiges, coutures). */
export const ink = (d, w = 4.5, color = INK) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
/** Une pièce : son liseré, puis ses formes. */
export const piece = (parts) => `${halo(parts.map(([d]) => d))}${parts.map(([d, fill]) => paint(d, fill)).join('')}`;

/** Un rectangle arrondi. */
export const rr = (x, y, w, h, r) => {
  const q = Math.min(r, w / 2, h / 2);
  return `M${r1(x + q)} ${r1(y)}L${r1(x + w - q)} ${r1(y)}Q${r1(x + w)} ${r1(y)} ${r1(x + w)} ${r1(y + q)}L${r1(x + w)} ${r1(y + h - q)}Q${r1(x + w)} ${r1(y + h)} ${r1(x + w - q)} ${r1(y + h)}L${r1(x + q)} ${r1(y + h)}Q${r1(x)} ${r1(y + h)} ${r1(x)} ${r1(y + h - q)}L${r1(x)} ${r1(y + q)}Q${r1(x)} ${r1(y)} ${r1(x + q)} ${r1(y)}Z`;
};
/** Une ellipse. */
export const ell = (cx, cy, rx, ry = rx) => `M${r1(cx - rx)} ${r1(cy)}A${r1(rx)} ${r1(ry)} 0 1 0 ${r1(cx + rx)} ${r1(cy)}A${r1(rx)} ${r1(ry)} 0 1 0 ${r1(cx - rx)} ${r1(cy)}Z`;
/** Un polygone fermé. */
export const poly = (...pts) => `M${pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join('L')}Z`;
/** Une étoile à `n` branches, arrondie par le liseré. */
export const star = (cx, cy, R, r, n = 4, turn = -90) =>
  poly(...Array.from({ length: n * 2 }, (_, i) => {
    const a = ((turn + (i * 180) / n) * Math.PI) / 180;
    const k = i % 2 ? r : R;
    return [cx + Math.cos(a) * k, cy + Math.sin(a) * k];
  }));

/** Un visage de l'atelier : deux yeux d'encre à reflet, la bouche, les joues roses. `s` est l'écart des yeux. */
export function face(cx, cy, s, mood = 'smile') {
  const eye = (x) => `<path d="${ell(x, cy, s * 0.2, s * 0.26)}" fill="${INK}"/><path d="${ell(x + s * 0.06, cy - s * 0.09, s * 0.07)}" fill="#fff"/>`;
  const happy = (x) => ink(`M${r1(x - s * 0.2)} ${r1(cy + s * 0.06)}Q${r1(x)} ${r1(cy - s * 0.26)} ${r1(x + s * 0.2)} ${r1(cy + s * 0.06)}`, s * 0.12);
  const eyes = mood === 'joy' ? happy(cx - s / 2) + happy(cx + s / 2) : eye(cx - s / 2) + eye(cx + s / 2);
  const my = cy + s * 0.34;
  const mouth = mood === 'joy' || mood === 'open'
    ? paint(`M${r1(cx - s * 0.22)} ${r1(my)}Q${r1(cx)} ${r1(my + s * 0.42)} ${r1(cx + s * 0.22)} ${r1(my)}Z`, '#7f1d1d', s * 0.1)
    : ink(`M${r1(cx - s * 0.16)} ${r1(my)}Q${r1(cx)} ${r1(my + s * 0.2)} ${r1(cx + s * 0.16)} ${r1(my)}`, s * 0.1);
  const cheeks = [-1, 1].map((side) => `<path d="${ell(cx + side * s * 0.86, cy + s * 0.26, s * 0.2, s * 0.12)}" fill="${BLUSH}" opacity="0.55"/>`).join('');
  return eyes + mouth + cheeks;
}

/** L'épingle de carte de l'atelier, sa pointe en (`x`, `tip`), son visage dans la pastille blanche. */
export function pin(x, tip, r, fill = '#ef4444') {
  const d = `M${r1(x)} ${r1(tip)}C${r1(x - r * 0.5)} ${r1(tip - r * 0.9)} ${r1(x - r)} ${r1(tip - r * 1.4)} ${r1(x - r)} ${r1(tip - r * 2)}A${r1(r)} ${r1(r)} 0 1 1 ${r1(x + r)} ${r1(tip - r * 2)}C${r1(x + r)} ${r1(tip - r * 1.4)} ${r1(x + r * 0.5)} ${r1(tip - r * 0.9)} ${r1(x)} ${r1(tip)}Z`;
  return `${piece([[d, fill], [ell(x, tip - r * 2, r * 0.58), '#ffffff']])}${face(x, tip - r * 2.06, r * 0.5)}${ink(`M${r1(x - r * 0.5)} ${r1(tip - r * 2.7)}Q${r1(x - r * 0.2)} ${r1(tip - r * 2.95)} ${r1(x + r * 0.2)} ${r1(tip - r * 2.86)}`, 2.6, '#fecaca')}`;
}

/** Une étincelle à quatre branches, jaune par défaut. */
export const sparkle = (x, y, r, fill = '#facc15') => piece([[star(x, y, r, r * 0.42), fill]]);
/** Un cœur. */
export const heart = (x, y, r, fill = '#ef4444') =>
  piece([[`M${r1(x)} ${r1(y + r)}C${r1(x - r * 1.6)} ${r1(y - r * 0.1)} ${r1(x - r * 0.9)} ${r1(y - r * 1.3)} ${r1(x)} ${r1(y - r * 0.45)}C${r1(x + r * 0.9)} ${r1(y - r * 1.3)} ${r1(x + r * 1.6)} ${r1(y - r * 0.1)} ${r1(x)} ${r1(y + r)}Z`, fill]]);
/** Des pointillés (le chemin parcouru, la trace), liseré blanc compris. */
export const dotted = (d, color, w = 4.5) =>
  `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w + 4}" stroke-linecap="round" stroke-dasharray="0.1 10"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="0.1 10"/>`;

/* ------------------------------------------------------------------ les personnages des stickers du pack */

const sources = new Map();
/** Un sticker du catalogue, ouvert en pièces : sa feuille de style, ses définitions, ses éléments de premier rang. */
export function source(name) {
  if (sources.has(name)) return sources.get(name);
  const svg = readFileSync(join(CATALOGUE, 'svg', `${name}.svg`), 'utf8');
  const body = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const els = [];
  const tag = /<(\/?)([a-zA-Z]+)[^>]*?(\/?)>/g;
  let start = 0;
  let depth = 0;
  for (let m = tag.exec(body); m !== null; m = tag.exec(body)) {
    if (depth === 0) start = m.index;
    if (m[1]) depth -= 1;
    else if (!m[3]) depth += 1;
    if (depth === 0) els.push(body.slice(start, tag.lastIndex));
  }
  const of = (name0) => els.find((el) => el.startsWith(`<${name0}`));
  const prefix = /(?:class|id)="(v[a-z0-9]+)-/.exec(body)?.[1] ?? null;
  const read = { name, css: (of('style') ?? '<style></style>').slice(7, -8), defs: (of('defs') ?? '<defs></defs>').slice(6, -7), els, prefix };
  sources.set(name, read);
  return read;
}

/**
 * Les personnages d'un sticker du pack, reposés : ses éléments de premier rang hors `drop` (le contenant de SA donnée
 * et sa ligne, que le socle remplace), déplacés de (`dx`, `dy`) et mis à l'échelle `k`. Le trait garde son épaisseur
 * (divisée par `k`) : une pièce réduite reste cernée comme les autres. Ses noms de classe et d'identifiant prennent le
 * préfixe `to`, pour qu'un sticker ne prête pas ses mouvements à un autre. Rend `{ css, defs, art }`.
 */
export function cast(name, { drop = [], k = 1, dx = 0, dy = 0, to, cls }) {
  const src = source(name);
  const rename = (s) => (src.prefix === null ? s : s.replaceAll(`${src.prefix}-`, `${to}-`));
  const kept = src.els.filter((el, i) => !drop.includes(i) && !/^<(title|style|defs)\b/.test(el)).join('');
  const thick = k === 1 ? kept : kept.replace(/stroke-width="([\d.]+)"/g, (_, w) => `stroke-width="${r2(Number(w) / k)}"`);
  const transform = k === 1 && dx === 0 && dy === 0 ? null : `translate(${r2(dx)} ${r2(dy)})${k === 1 ? '' : ` scale(${r2(k)})`}`;
  const inner = rename(thick);
  const placed = transform === null ? inner : `<g transform="${transform}">${inner}</g>`;
  return { css: rename(src.css), defs: rename(src.defs), art: cls ? `<g class="${cls}">${placed}</g>` : placed };
}
