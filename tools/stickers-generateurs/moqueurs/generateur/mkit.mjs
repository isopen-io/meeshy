// Kit des stickers moqueurs : polices fait main tracées, texte sur une ou deux lignes, peintures, gestes.
import ot from 'opentype.js';
import fs from 'fs';
import { F, lines } from './kit.mjs';
import { prng, hash } from './draw.mjs';
import { spline, brushD, nibD } from './fkit.mjs';
export { prng, hash, spline, brushD, nibD };
const dir = new URL('.', import.meta.url).pathname;
const load = (n) => { const b = fs.readFileSync(dir + 'fonts/' + n); return ot.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
Object.assign(F, {
  marker: load('PermanentMarker-Regular.ttf'), salt: load('RockSalt-Regular.ttf'), sedg: load('SedgwickAveDisplay-Regular.ttf'),
  knew: load('Knewave-Regular.ttf'), kaushan: load('KaushanScript-Regular.ttf'), cbrush: load('CaveatBrush-Regular.ttf'), bangers: load('Bangers-Regular.ttf'),
  frij: load('Frijole-Regular.ttf'), gochi: load('GochiHand-Regular.ttf'), shrik: load('Shrikhand-Regular.ttf'), lacq: load('Lacquer-Regular.ttf'),
  griffy: load('Griffy-Regular.ttf'), elite: load('SpecialElite-Regular.ttf'), barrie: load('Barriecito-Regular.ttf'), monoton: load('Monoton-Regular.ttf'),
});
export const f1 = (n) => Math.round(n * 10) / 10;
export function boxOf(d) {
  const n = (d.match(/-?\d+(\.\d+)?/g) || []).map(Number); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i + 1 < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
// texte tracé sur une ou deux lignes, avec sa boîte ; up = majuscules
export function T(str, font, size, o = {}) {
  const s = o.up ? str.toLocaleUpperCase('fr') : str;
  const t = lines(s, font, size, { x: o.x ?? 120, cy: o.cy ?? 120, maxW: o.maxW ?? 186, min: o.min ?? 0.74, two: o.two ?? 0.78, lh: o.lh ?? 1.02, ls: o.ls });
  return { ...t, box: boxOf(t.d) };
}
// peinture d'un tracé : liseré blanc, contour, ombre portée, lueur, remplissage
export function paint(d, o = {}) {
  const inkW = o.inkW ?? 6, white = o.white ?? 10, ink = o.ink ?? '#1c1941'; let s = '<g stroke-linejoin="round" stroke-linecap="round">';
  if (white) s += `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="${f1(inkW + white + (o.sh ? 3 : 0))}"${o.sh ? ` transform="translate(${o.sh[0] / 2} ${o.sh[1] / 2})"` : ''}/>`;
  if (o.sh) s += `<path d="${d}" fill="${o.shCol || ink}" stroke="${o.shCol || ink}" stroke-width="${inkW}" transform="translate(${o.sh[0]} ${o.sh[1]})"/>`;
  if (o.glow) s += `<path d="${d}" fill="none" stroke="${o.glow}" stroke-width="${inkW + 8}" opacity=".28"/><path d="${d}" fill="none" stroke="${o.glow}" stroke-width="${inkW + 3}" opacity=".45"/>`;
  if (inkW) s += `<path d="${d}" fill="${o.fill || '#fff'}" stroke="${ink}" stroke-width="${inkW}" paint-order="stroke"/>`;
  else s += `<path d="${d}" fill="${o.fill || '#fff'}"/>`;
  if (o.hi) s += `<path d="${d}" fill="none" stroke="${o.hi}" stroke-width="1.6" opacity=".9"/>`;
  return s + '</g>';
}
// un trait fait main (pinceau ou plume) avec son liseré blanc
export function brush(pts, o = {}) {
  const dense = o.raw ? pts : spline(pts, o.seg ?? 8, !!o.closed); const d = o.nib ? nibD(dense, o) : brushD(dense, o); const c = o.c ?? '#1c1941';
  const wh = o.white === 0 ? '' : `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="${o.white ?? 7}" stroke-linejoin="round"/>`;
  return wh + `<path d="${d}" fill="${c}" stroke="${c}" stroke-width="1" stroke-linejoin="round"/>`;
}
// un trait qui se dessine (pathLength 100) ; la classe porte l'animation stroke-dashoffset
export function drawn(pts, cls, o = {}) {
  const dense = o.raw ? pts : spline(pts, o.seg ?? 8, !!o.closed); const d = 'M' + dense.map((p) => f1(p[0]) + ' ' + f1(p[1])).join('L');
  const w = o.w ?? 6, c = o.c ?? '#1c1941'; const k = cls ? ` class="$${cls}" pathLength="100" stroke-dasharray="100 100"` : '';
  return `<path${k} d="${d}" fill="none" stroke="#fff" stroke-width="${w + (o.white ?? 7)}" stroke-linecap="round" stroke-linejoin="round"/><path${k} d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
export const grad = (id, stops, vertical = true) => `<defs><linearGradient id="$${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${stops.map((c, i) => `<stop offset="${f1((i / (stops.length - 1)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient></defs>`;
