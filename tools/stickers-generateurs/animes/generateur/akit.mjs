// Stickers animés par morceaux : chaque morceau est une couche SVG, le mouvement est du CSS embarqué.
import { inkLayer, INK, G, arcPts } from './draw.mjs';
import { text } from './kit.mjs';
export const f1 = (n) => Math.round(n * 10) / 10;
export const at = (parts, tx, ty, k = 1, o = {}) => G(parts, { k, dx: tx - 100, dy: ty - 100, ...o });
export const ink = (parts, o) => inkLayer(parts, o);
// texte tracé : liseré blanc, contour encre, couleur (deux tracés : paint-order pose le contour sous la couleur)
export function txt(str, font, size, o = {}) {
  const x = o.x ?? 120, cy = o.cy ?? 120; const t = text(str, font, size, { x, cy, maxW: o.maxW ?? 196, ls: o.ls, anchor: o.anchor });
  const inkW = o.ink ?? 6, white = o.white ?? 10; const tr = o.rot ? ` transform="rotate(${o.rot} ${x} ${cy})"` : ''; const col = o.inkCol || INK;
  const d = o.sh ? Math.hypot(o.sh[0], o.sh[1]) : 0;
  const wh = white ? `<path d="${t.d}" fill="#fff" stroke="#fff" stroke-width="${f1(inkW + white + d)}"${o.sh ? ` transform="translate(${o.sh[0] / 2} ${o.sh[1] / 2})"` : ''}/>` : '';
  const sh = o.sh ? `<path d="${t.d}" fill="${o.shCol || col}" stroke="${o.shCol || col}" stroke-width="${inkW}" transform="translate(${o.sh[0]} ${o.sh[1]})"/>` : '';
  return `<g${tr} stroke-linejoin="round">` + wh + sh + `<path d="${t.d}" fill="${o.fill || '#fff'}" stroke="${col}" stroke-width="${inkW}" paint-order="stroke"/></g>`;
}
// étiquette en pastille (durée, distance, lieu)
export function pill(str, cx, cy, o = {}) {
  const t = text(str, o.font || 'fredoka', o.size || 20, { x: cx, cy, maxW: o.maxW || 168 }); const w = t.w + (o.padX ?? 24), h = t.s * 0.7 + (o.padY ?? 18);
  return inkLayer([[o.bg || '#ffffff', { p: [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]], c: true, r: h / 2 }]], { white: o.white ?? 10 }) + `<path d="${t.d}" fill="${o.col || INK}"/>`;
}
export const raw = (d, stroke, w, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${more ? ' ' + more : ''}/>`;
export const K = (name, frames) => `@keyframes $${name}{${frames}}`;
export const A = (cls, anim, origin, more = '') => `.$${cls}{animation:${anim};${origin ? `transform-origin:${origin[0]}px ${origin[1]}px;` : ''}${more}}`;
// images clés le long d'un tracé (le point d'une carte, un cœur qui voyage, un avion)
export function along(name, pts, o = {}) {
  const { from = 0, to = 100, rot = false, head = '', tail = '' } = o; const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const tot = L[L.length - 1];
  const ang = (i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; return f1((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI); };
  return K(name, head + pts.map((p, i) => `${f1(from + ((to - from) * L[i]) / tot)}%{transform:translate(${f1(p[0] - pts[0][0])}px,${f1(p[1] - pts[0][1])}px)${rot ? ` rotate(${ang(i) - (o.rot0 || 0)}deg)` : ''}}`).join('') + tail);
}
// fenêtre de visibilité : délai négatif, donc pas de phase d'attente
export const win = (cls, kf, period, start, origin, more = '') => A(cls, `$${kf} ${period}s linear ${f1(start - period)}s infinite`, origin, more);
export const RB = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#8b5cf6'];
export const arcD = (cx, cy, r) => `M${f1(cx - r)} ${cy}A${r} ${r} 0 0 1 ${f1(cx + r)} ${cy}`;
// arc-en-ciel en traits : sous-couche blanche, liseré encre, six bandes ; cls anime chaque trait (tracé au fil du temps)
export function rainbow(cx, cy, R, w, cls = '', stagger = 0.1) {
  const mid = R - 2.5 * w; const c = cls ? ` class="$${cls}" pathLength="100"` : '';
  const late = cls && stagger ? ` style="animation-delay:${f1(5 * stagger * 10 + 0.4) / 10}s"` : '';
  return `<path${c}${late} d="${arcD(cx, cy, mid)}" fill="none" stroke="#fff" stroke-width="${f1(6 * w + 15)}"/><path${c}${late} d="${arcD(cx, cy, mid)}" fill="none" stroke="${INK}" stroke-width="${f1(6 * w + 5)}"/>` + RB.map((col, i) => `<path${c} d="${arcD(cx, cy, R - i * w)}" fill="none" stroke="${col}" stroke-width="${f1(w + 0.6)}"${cls && stagger ? ` style="animation-delay:${f1(i * stagger * 10) / 10}s"` : ''}/>`).join('');
}
export const pinShape = (cx, tip, r) => ({ p: [...arcPts(cx, tip - 1.95 * r, r, r, 150, 390, 12), [cx, tip]], c: true, r: 3 });
export const STICKERS = [];
export function add(id, title, cat, mood, kw, layers, css, o = {}) { STICKERS.push({ id, title, cat, mood, kw, layers, css, ...o }); }
export const bodyOf = (layers) => layers.map((l) => (typeof l === 'string' ? l : `<g class="${l[0].split(' ').map((c) => '$' + c).join(' ')}">${l[1]}</g>`)).join('');
const body = (st) => st.layers.map((l) => (typeof l === 'string' ? l : `<g class="${l[0].split(' ').map((c) => '$' + c).join(' ')}">${l[1]}</g>`)).join('');
export const inline = (st, pre, size = 240) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="${size}" height="${size}" role="img" aria-label="${st.title.replace(/"/g, '&quot;')}" style="display:block;overflow:visible">${body(st).split('$').join(pre)}</svg>`, css: st.css.split('$').join(pre) });
function dedupe(svg, pre) {
  const count = {}; svg.replace(/<path d="([^"]{140,})"/g, (m, d) => { count[d] = (count[d] || 0) + 1; return m; });
  const ids = {}; let n = 0, defs = '';
  const out = svg.replace(/<path d="([^"]{140,})"/g, (m, d) => { if (count[d] < 2) return m; if (!ids[d]) { ids[d] = pre + 'p' + (n++).toString(36); defs += `<path id="${ids[d]}" d="${d}"/>`; } return `<use href="#${ids[d]}"`; });
  return defs ? out.replace('</style>', `</style><defs>${defs}</defs>`) : out;
}
export const file = (st, pre = 'm') => dedupe(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><title>${st.title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title><style>${st.css.split('$').join(pre)}</style>${body(st).split('$').join(pre)}</svg>`, pre);
