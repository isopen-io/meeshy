import { INK, R, stroke, spline, line, blobD, heartPts, circ } from '../fait-main/kit.mjs';
const bd = (cx, cy, rx, ry, rnd, wob = 0.18, n = 9) => blobD(cx, cy, rx, ry, rnd, MODE.s === 'pinceau' ? wob : wob * 0.2, n);
const cc = (cx, cy, r, rnd, o = {}) => circ(cx, cy, r, rnd, MODE.s === 'pinceau' ? o : { ...o, wob: (o.wob ?? 0.07) * 0.2 });

/** Mee et Meo, redessinés au pinceau : un haricot dodu, un bec-aiguille, des ailes floues de colibri. */
export const PAL = {
  mee: { body: '#5fe3c0', shade: '#17b79f', belly: '#eafff8', crest: '#f43f5e', crest2: '#fb7185', tail: '#0f766e', heart: '#fb5a7a', cheek: '#ff8fab', wing: '#b9f6e2' },
  meo: { body: '#55d98f', shade: '#0e9b68', belly: '#ecfdf3', crest: '#7c3aed', crest2: '#a78bfa', tail: '#f59e0b', heart: '#8b5cf6', cheek: '#ff9fb5', wing: '#bff3d2' },
};
export const BEAK0 = '#b9530f';
const P = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
/** Le rendu courant : 'pinceau' (trait à pression), 'cartoon' (trait net uniforme, aplats, ombre franche), 'synthese' (modelé, reflets, plumes). */
export const MODE = { s: 'pinceau', n: 0, flat: false };
export const mode = (m) => { MODE.s = globalThis.FORCE_MODE ?? m; return []; };
const clean = (pts, o) => {
  const w = o.w ?? 5; const dense = o.raw ? pts : spline(pts, o.seg ?? 8, !!o.closed);
  const d = line(dense) + (o.closed ? 'Z' : '');
  const colored = o.c && o.c !== INK && o.c !== '#fff';
  const path = (c, sw, extra = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${+sw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
  if (MODE.s === 'cartoon' || MODE.s === 'net') { const k = MODE.s === 'net' ? 0.82 : 1.05; const ex = MODE.s === 'net' ? 2.8 : 3.6; return colored ? path(INK, w + ex) + path(o.c, w) : path(o.c ?? INK, o.c === '#fff' ? w * 0.7 : Math.max(MODE.s === 'net' ? 2.4 : 3.2, w * k)); }
  if (false) return colored ? path(INK, w + 3.6) + path(o.c, w) : path(o.c ?? INK, o.c === '#fff' ? w * 0.7 : Math.max(3.2, w * 1.05));
  return colored ? path(o.c, w) + path('#fff', Math.max(0.8, w * 0.18), 'opacity=".45"') : path(o.c === '#fff' ? '#fff' : '#241d3d', o.c === '#fff' ? w * 0.6 : Math.max(1.2, w * 0.36), o.c === '#fff' ? '' : 'opacity=".78"');
};
export const B = (pts, o = {}) => MODE.s === 'pinceau' ? stroke(pts, { w: 5, ...o }) : clean(pts, { w: 5, ...o });
export const RAWB = (pts, o = {}) => MODE.s === 'pinceau' ? stroke(pts, { raw: true, w: 5, a: 0.5, b: 0.45, ...o }) : clean(pts, { raw: true, w: 5, ...o });
const g = (inner, at = '', cls = '', style = '') => `<g${at ? ` transform="${at}"` : ''}>${cls || style ? `<g${cls ? ` class="${cls}"` : ''}${style ? ` style="${style}"` : ''}>${inner}</g>` : inner}</g>`;
export { g, P };
export const heart = (cx, cy, s, c, rnd, o = {}) => P(blobHeart(cx, cy, s), c, o.op ? `opacity="${o.op}"` : '') + (o.line === false ? '' : B(heartPts(cx, cy, s, { n: 20, to: 0.97 }), { w: o.w ?? 3.2 }));
const blobHeart = (cx, cy, s) => line(heartPts(cx, cy, s, { n: 26 })) + 'Z';

/* ---------- les yeux ---------- */
const EYE = [[10, -20], [34, -16]];
function eyeOne(kind, x, y, k, rnd, o) {
  const r = o.eyeR ?? 11;
  switch (kind) {
    case 'dot': return P(bd(x, y, 5.6, 6.8, rnd, 0.12, 7), INK) + `<circle cx="${x + 1.6}" cy="${y - 2}" r="1.5" fill="#fff"/>`;
    case 'open': return MODE.s === 'synthese' ? `<ellipse cx="${x}" cy="${y}" rx="${r * 0.85}" ry="${r}" fill="#fff" stroke="#241d3d" stroke-width="1.4"/><circle cx="${x + 2 + (o.look ?? 0)}" cy="${y + 1}" r="${r * 0.62}" fill="#3b2a1a"/><circle cx="${x + 2 + (o.look ?? 0)}" cy="${y + 1}" r="${r * 0.36}" fill="#0c0a14"/><circle cx="${x + 4.5 + (o.look ?? 0)}" cy="${y - 2.5}" r="2.6" fill="#fff"/><circle cx="${x}" cy="${y + 4}" r="1.1" fill="#fff" opacity=".8"/>` : P(bd(x, y, r * 0.85, r, rnd, 0.08, 8), '#fff') + B(cc(x, y, r * 0.9, rnd, { wob: 0.06, n: 10, turn: 1.05 }), { w: 2.6 }) + P(bd(x + 2 + (o.look ?? 0), y + 1, 5.4, 6.4, rnd, 0.1, 7), INK) + `<circle cx="${x + 4 + (o.look ?? 0)}" cy="${y - 1.6}" r="2" fill="#fff"/>`;
    case 'wide': return P(bd(x, y, r * 1.15, r * 1.3, rnd, 0.06, 9), '#fff') + B(cc(x, y, r * 1.2, rnd, { wob: 0.05, n: 11, turn: 1.05 }), { w: 2.8 }) + `<circle cx="${x + 1}" cy="${y}" r="2.6" fill="${INK}"/>`;
    case 'happy': return B([[x - 7, y + 3], [x, y - 5], [x + 7, y + 3]], { w: 4.6 });
    case 'closed': return B([[x - 7, y - 1], [x, y + 4], [x + 7, y - 1]], { w: 4 });
    case 'half': return P(bd(x, y + 2, r * 0.85, r * 0.7, rnd, 0.06, 8), '#fff') + `<circle cx="${x + 2}" cy="${y + 4}" r="3.6" fill="${INK}"/>` + B([[x - 9, y - 1], [x, y - 2.5], [x + 9, y - 1]], { w: 4.4 }) + B([[x - 8, y + 9], [x + 8, y + 9]], { w: 1.8, c: '#6b5fa8' });
    case 'x': return RAWB([[x - 6, y - 6], [x + 6, y + 6]], { w: 4.2 }) + RAWB([[x + 6, y - 6], [x - 6, y + 6]], { w: 4.2 });
    case 'spiral': return B(Array.from({ length: 16 }, (_, i) => { const a = i * 0.75, rr = 1 + i * 0.55; return [x + Math.cos(a) * rr, y + Math.sin(a) * rr]; }), { w: 2.6, raw: true, a: 0.6, b: 0.6 });
    case 'heart': return heart(x, y + 1, 0.55 * (o.eyeS ?? 1), '#ef2b55', rnd, { w: 2.4 });
    case 'teary': return eyeOne('open', x, y, k, rnd, { ...o, eyeR: r * 1.08 }) + P(bd(x, y + 9, 8, 3.2, rnd, 0.1, 7), '#7dd3fc', 'opacity=".9"');
    case 'angry': return P(bd(x, y + 2, 5, 5.4, rnd, 0.1, 7), INK) + RAWB(k === 0 ? [[x - 8, y - 11], [x + 7, y - 4]] : [[x - 7, y - 4], [x + 8, y - 11]], { w: 4.4 });
    case 'sad': return P(bd(x, y + 2, 4.6, 5.4, rnd, 0.1, 7), INK) + `<circle cx="${x + 1.5}" cy="${y}" r="1.4" fill="#fff"/>` + RAWB(k === 0 ? [[x - 7, y - 6], [x + 7, y - 11]] : [[x - 7, y - 11], [x + 7, y - 6]], { w: 3.4 });
    case 'side': return P(bd(x, y, r * 0.85, r * 0.9, rnd, 0.08, 8), '#fff') + B(cc(x, y, r * 0.88, rnd, { wob: 0.06, n: 10 }), { w: 2.4 }) + `<circle cx="${x + 5}" cy="${y + 1}" r="3.6" fill="${INK}"/>` + B([[x - 9, y - 4], [x + 9, y - 4]], { w: 4 });
    case 'star': return P(line([0, 2, 4, 1, 3, 0].map((m) => [x + Math.cos(-Math.PI / 2 + (m * 2 * Math.PI) / 5) * 8, y + Math.sin(-Math.PI / 2 + (m * 2 * Math.PI) / 5) * 8])) + 'Z', '#fbbf24', `stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"`);
    case 'bruise': return P(bd(x + 1, y + 1, 13, 12.5, rnd, 0.2, 9), '#6d3fb8', 'opacity=".78"') + P(bd(x + 1, y + 2, 9, 8.5, rnd, 0.2, 8), '#3b1d7a', 'opacity=".55"') + B([[x - 7, y + 1], [x, y + 4], [x + 7, y + 1]], { w: 3.6, c: '#fff' }) + B([[x - 7, y], [x, y + 3], [x + 7, y]], { w: 2.6 });
    case 'shades': return '';
    default: return '';
  }
}
function eyes(o, rnd) {
  const L = o.eyes ?? 'open', Rr = o.eye2 ?? L;
  let s = eyeOne(L, EYE[0][0], EYE[0][1], 0, rnd, o) + eyeOne(Rr, EYE[1][0], EYE[1][1], 1, rnd, o);
  if (L === 'shades') s = P('M0 -26 Q22 -30 46 -24 L44 -14 Q38 -6 30 -12 L24 -17 L18 -12 Q8 -6 2 -14 Z', INK) + B([[4, -23], [12, -24]], { w: 2, c: '#fff' });
  if (o.lashes && ['open', 'wide', 'teary', 'sad', 'half'].includes(L)) s += RAWB([[EYE[0][0] - 8, EYE[0][1] - 6], [EYE[0][0] - 13, EYE[0][1] - 10]], { w: 2.4 }) + RAWB([[EYE[1][0] + 7, EYE[1][1] - 7], [EYE[1][0] + 11, EYE[1][1] - 12]], { w: 2.4 });
  if (o.bags) s += B([[EYE[0][0] - 7, EYE[0][1] + 11], [EYE[0][0], EYE[0][1] + 14], [EYE[0][0] + 7, EYE[0][1] + 11]], { w: 2, c: '#7c5fb8' }) + B([[EYE[1][0] - 7, EYE[1][1] + 11], [EYE[1][0], EYE[1][1] + 14], [EYE[1][0] + 7, EYE[1][1] + 11]], { w: 2, c: '#7c5fb8' });
  return s;
}

/* ---------- le bec-aiguille : l'expression passe par lui ---------- */
function beak(o) {
  const BEAK = MODE.s === 'synthese' ? '#231b18' : BEAK0;
  const L = o.beakL ?? 44, x0 = 44, y0 = -6;
  const tip = (dy) => [x0 + L, y0 + dy];
  switch (o.beak ?? 'calm') {
    case 'calm': return B([[x0 - 2, y0 - 2], [x0 + L * 0.5, y0 + 1], tip(4)], { w: 6.5, c: BEAK, a: 1, b: 0.1 }) + B([[x0 - 1, y0 + 3], [x0 + 10, y0 + 4]], { w: 1.6 });
    case 'smile': return B([[x0 - 2, y0 - 2], [x0 + L * 0.5, y0 - 1], tip(-6)], { w: 6.5, c: BEAK, a: 1, b: 0.1 }) + B([[x0 - 6, y0 + 4], [x0 + 2, y0 + 6], [x0 + 10, y0 + 2]], { w: 2.4 });
    case 'droop': return B([[x0 - 2, y0 - 2], [x0 + L * 0.45, y0 + 4], [x0 + L * 0.8, y0 + 20]], { w: 6.5, c: BEAK, a: 1, b: 0.1 });
    case 'open': return B([[x0 - 2, y0 - 4], [x0 + L * 0.5, y0 - 10], [x0 + L * 0.95, y0 - 16]], { w: 6, c: BEAK, a: 1, b: 0.1 }) + B([[x0 - 2, y0 + 3], [x0 + L * 0.45, y0 + 10], [x0 + L * 0.85, y0 + 17]], { w: 5, c: BEAK, a: 1, b: 0.1 }) + P(`M${x0} ${y0 - 2} L${x0 + 18} ${y0 - 6} L${x0 + 16} ${y0 + 6} Z`, '#c81e4a', 'opacity=".85"');
    case 'shout': return B([[x0 - 2, y0 - 6], [x0 + L * 0.5, y0 - 18], [x0 + L * 0.9, y0 - 30]], { w: 6, c: BEAK, a: 1, b: 0.1 }) + B([[x0 - 2, y0 + 4], [x0 + L * 0.5, y0 + 16], [x0 + L * 0.85, y0 + 26]], { w: 5, c: BEAK, a: 1, b: 0.1 }) + P(`M${x0} ${y0 - 4} L${x0 + 22} ${y0 - 14} L${x0 + 20} ${y0 + 12} Z`, '#c81e4a', 'opacity=".9"') + P(`M${x0 + 8} ${y0 + 2} q8 6 12 0 q-6 -3 -12 0z`, '#fb7185');
    case 'zig': return B([[x0 - 2, y0], [x0 + 10, y0 - 3], [x0 + 18, y0 + 4], [x0 + 26, y0 - 3], [x0 + 34, y0 + 4], tip(0)], { w: 5.5, c: BEAK, a: 1, b: 0.1, seg: 3 });
    case 'kiss': return B([[x0 - 2, y0 - 2], [x0 + L * 0.5, y0], tip(2)], { w: 6.5, c: BEAK, a: 1, b: 0.1 });
    case 'kink': return B([[x0 - 2, y0 - 2], [x0 + 18, y0], [x0 + 22, y0 - 10], [x0 + 38, y0 - 14]], { w: 6, c: BEAK, a: 1, b: 0.1, seg: 4 }) + B([[x0 + 20, y0 - 2], [x0 + 26, y0 - 4]], { w: 5, c: '#fde68a' });
    case 'straw': return B([[x0 - 2, y0 - 2], [x0 + L * 0.5, y0 + 6], tip(18)], { w: 6.5, c: BEAK, a: 1, b: 0.1 });
    case 'chew': return B([[x0 - 2, y0 - 3], [x0 + 20, y0 - 6], [x0 + 32, y0 - 4]], { w: 6.5, c: BEAK, a: 1, b: 0.1 }) + B([[x0 - 2, y0 + 4], [x0 + 18, y0 + 6], [x0 + 28, y0 + 4]], { w: 5.5, c: BEAK, a: 1, b: 0.1 });
    case 'up': return B([[x0 - 2, y0 - 3], [x0 + L * 0.5, y0 - 18], [x0 + L * 0.8, y0 - 38]], { w: 6.5, c: BEAK, a: 1, b: 0.1 });
    default: return '';
  }
}

/* ---------- le corps : un haricot dodu, tête et ventre d'un seul trait ---------- */
/** La lisière de l'ombre « net », celle que la découpe `clip-path` posait : deux quadratiques, en points. */
const quad = (a, b, c, n = 12) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [0, 1].map((k) => (1 - t) * (1 - t) * a[k] + 2 * (1 - t) * t * b[k] + t * t * c[k]); });
const NET_SHADE = [...quad([-60, 0], [-30, 30], [10, 34]), ...quad([10, 34], [40, 34], [60, 18]).slice(1)];
const under = (curve, x) => { const k = curve.findIndex(([cx]) => cx >= x); if (k <= 0) return curve[Math.max(0, k)][1]; const [x0, y0] = curve[k - 1]; const [x1, y1] = curve[k]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); };
/**
 * La part d'un contour fermé SOUS une lisière (une courbe de x croissants) : l'intersection que `clip-path` rendait,
 * calculée en géométrie (`MODE.flat`), pour qu'un film Lottie la joue — le format ouvert n'a pas de découpe.
 */
export function below(poly, curve) {
  const inside = ([x, y]) => y >= under(curve, x);
  const cross = (a, b) => { let lo = 0; let hi = 1; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; const p = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m]; if (inside(p) === inside(a)) lo = m; else hi = m; } return [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi]; };
  const start = poly.findIndex(inside);
  if (start < 0) return [];
  const ring = [...poly.slice(start), ...poly.slice(0, start)];
  const out = [ring[0]];
  let exit = null;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const last = i === ring.length - 1;
    if (inside(a) && inside(b)) { if (!last) out.push(b); }
    else if (inside(a)) { exit = cross(a, b); out.push(exit); }
    else if (inside(b)) {
      const entry = cross(a, b);
      out.push(...curve.filter(([x]) => (x - exit[0]) * (x - entry[0]) < 0).sort((p, q) => (exit[0] < entry[0] ? p[0] - q[0] : q[0] - p[0])));
      out.push(entry);
      if (!last) out.push(b);
    }
  });
  return out;
}

const BODY = [[-40, 12], [-40, -18], [-24, -44], [6, -52], [34, -42], [48, -14], [42, 18], [24, 42], [-4, 50], [-28, 40]];

function wingShape(kind, c, rnd, o) {
  const fan = (ang, len, wd) => { const a = (ang * Math.PI) / 180; const tip = [-24 + Math.cos(a) * len, -16 + Math.sin(a) * len]; const side = [Math.cos(a + 1.57) * wd, Math.sin(a + 1.57) * wd]; return [[-26, -12], [-24 + side[0] + Math.cos(a) * len * 0.5, -16 + side[1] + Math.sin(a) * len * 0.5], tip, [-24 - side[0] * 0.4 + Math.cos(a) * len * 0.55, -16 - side[1] * 0.4 + Math.sin(a) * len * 0.55], [-20, -4]]; };
  const one = (ang, len = 52, wd = 15, op = 1) => { const p = fan(ang, len, wd); return P(line(spline(p, 6, true)) + 'Z', c.wing, `opacity="${op}"`) + B(p.slice(0, 3), { w: 3.4, a: 0.6, b: 0.2 }) + B([[(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2], [p[0][0] * 0.15 + p[2][0] * 0.85, p[0][1] * 0.15 + p[2][1] * 0.85]], { w: 1.8, c: c.shade }); };
  switch (kind) {
    case 'blur': return `<g class="flapA">${one(-140, 66, 18, 0.85)}${P(line(spline(fan(-112, 68, 18), 6, true)) + 'Z', c.belly, 'opacity=".35"')}</g><g class="flapB">${one(-195, 62, 18, 0.85)}${P(line(spline(fan(-225, 58, 16), 6, true)) + 'Z', c.belly, 'opacity=".35"')}</g>` + RAWB([[-50, -50], [-62, -60]], { w: 2, c: c.shade, a: 0.8, b: 0.8 }) + RAWB([[-56, -36], [-70, -40]], { w: 2, c: c.shade, a: 0.8, b: 0.8 });
    case 'up': return one(-125, 62, 17);
    case 'back': return one(-170, 58, 16);
    case 'down': return one(120, 40, 12);
    case 'fold': return one(160, 40, 12);
    case 'wave': return `<g class="wave" style="transform-origin:-10px -2px">${one(-70, 50, 14)}</g>`;
    default: return '';
  }
}
/** L'aile de devant : `fold` repliée, `cross` croisée sur le ventre, `point` tendue, `hold` qui porte (`o.holdAt`), `face` sur le visage, `hip` poing sur la hanche, `flex` biceps. */
function frontWing(kind, c, rnd, o) {
  const fill = (pts) => P(line(spline(pts, 6, true)) + 'Z', c.wing) + B(pts.concat([pts[0]]), { w: 3.4, closed: false, a: 0.6, b: 0.3 });
  switch (kind) {
    case 'fold': return fill([[-34, -2], [-10, 2], [2, 18], [-12, 30], [-32, 20]]);
    case 'cross': return fill([[-20, 8], [10, 10], [36, 18], [30, 28], [0, 28], [-18, 22]]);
    case 'point': return fill([[-6, 6], [30, 2], [66, -6], [62, 4], [30, 16], [-4, 20]]);
    case 'hold': { const [hx, hy] = o.holdAt ?? [54, 4]; return fill([[-6, 6], [hx * 0.5, hy * 0.5 - 4], [hx + 4, hy - 4], [hx + 6, hy + 6], [hx * 0.5, hy * 0.5 + 10], [-6, 20]]); }
    case 'face': return fill([[-12, 12], [8, -4], [30, -26], [44, -22], [26, 4], [0, 24]]);
    case 'hip': return fill([[-12, 10], [16, 18], [8, 32], [-10, 26]]) ;
    case 'flex': return fill([[-8, 10], [30, 12], [58, 8], [62, -22], [74, -24], [74, 6], [50, 26], [0, 26]]) + P(bd(40, 8, 13, 10, rnd, 0.1, 7), c.wing) + B(cc(40, 6, 12, rnd, { turn: 0.55, start: -2.9 }), { w: 2.8 });
    case 'wave': return `<g class="wave" style="transform-origin:-20px 8px">${fill([[-28, 6], [-40, -26], [-50, -66], [-38, -70], [-26, -32], [-10, 12]])}</g>`;
    case 'up2': return fill([[-28, 6], [-40, -26], [-50, -66], [-38, -70], [-26, -32], [-10, 12]]);
    default: return '';
  }
}

/**
 * UN OISEAU. `who` = 'mee' | 'meo'. Coordonnées locales : corps centré sur (0,0), regard à droite.
 * Options : eyes, eye2, beak, beakL, brows, wing (arrière), front (aile avant), legs, crest ('up'|'flat'|'fire'|'none'),
 * sx/sy (déformation du corps), fat, cheeks, extra (dessin libre au-dessus), under (sous le corps), bags, lashes.
 */
export function bird(who, o = {}, seed = 1) {
  const c = PAL[who]; const rnd = R(seed * 31 + (who === 'mee' ? 7 : 13));
  const sx = o.sx ?? 1, sy = o.sy ?? 1, fat = o.fat ?? 0;
  const body = BODY.map(([x, y]) => [x * sx * (1 + (y > 0 ? fat : 0)), y * sy]);
  const lashes = o.lashes ?? who === 'mee';
  const tail = who === 'mee'
    ? P('M-34 26 Q-58 40 -72 62 Q-56 58 -48 50 Q-50 66 -40 76 Q-34 56 -22 40 Z', c.tail) + B([[-34, 26], [-58, 42], [-72, 62]], { w: 3.2 }) + B([[-28, 36], [-44, 56], [-40, 76]], { w: 3.2 })
    : P('M-34 24 Q-62 34 -78 54 Q-62 52 -54 46 Q-62 62 -56 74 Q-40 58 -22 40 Z', c.tail) + B([[-34, 24], [-62, 36], [-78, 54]], { w: 3.4 }) + B([[-26, 36], [-48, 54], [-56, 74]], { w: 3.4 }) + B([[-40, 40], [-62, 52]], { w: 2, c: '#b45309' });
  const crestUp = who === 'mee'
    ? B([[2, -50], [-4, -68], [8, -84], [24, -80], [22, -66], [12, -70]], { w: 9, c: c.crest, a: 0.8, b: 0.3 }) + B([[2, -50], [-4, -68], [8, -84], [24, -80]], { w: 2.2 })
    : [[-4, -48, -26, -78], [4, -51, -6, -86], [12, -50, 14, -84]].map(([x0, y0, x1, y1], k) => P(line(spline([[x0 - 4, y0], [(x0 + x1) / 2 - 7, (y0 + y1) / 2], [x1, y1], [(x0 + x1) / 2 + 6, (y0 + y1) / 2], [x0 + 5, y0]], 6, true)) + 'Z', k === 1 ? c.crest : c.crest2) + B([[x0, y0], [(x0 + x1) / 2 - 1, (y0 + y1) / 2], [x1, y1]], { w: 2.4 })).join('');
  const crestFlat = who === 'mee'
    ? B([[2, -50], [-14, -58], [-30, -54], [-36, -44]], { w: 8, c: c.crest, a: 0.8, b: 0.3 }) + B([[2, -50], [-14, -58], [-30, -54]], { w: 2 })
    : [[-30, -52], [-36, -44], [-26, -40]].map(([x1, y1], k) => B([[6, -50], [(6 + x1) / 2, -56 + k * 3], [x1, y1]], { w: 6, c: k === 1 ? c.crest : c.crest2, a: 0.8, b: 0.2 })).join('');
  const crestFire = `<g class="fire">${P('M-10 -46 Q-20 -76 -2 -98 Q0 -80 10 -82 Q8 -96 22 -110 Q30 -84 26 -66 Q36 -74 38 -88 Q50 -66 30 -46 Z', '#fb923c')}${P('M-2 -48 Q-6 -66 6 -78 Q10 -66 18 -70 Q22 -58 20 -48 Z', '#fde047')}</g>`;
  const crest = { up: crestUp, flat: crestFlat, fire: crestFire, none: '' }[o.crest ?? 'up'];
  const legs = o.legs === 'stand' ? B([[-6, 46], [-8, 62]], { w: 3.2 }) + B([[-16, 64], [-8, 62], [0, 65]], { w: 2.8 }) + B([[12, 44], [14, 62]], { w: 3.2 }) + B([[6, 64], [14, 62], [22, 65]], { w: 2.8 })
    : o.legs === 'dangle' ? B([[-4, 46], [-8, 58], [-4, 66]], { w: 3 }) + B([[12, 44], [12, 58], [18, 64]], { w: 3 })
    : o.legs === 'up' ? B([[-4, 44], [-18, 54], [-24, 50]], { w: 3 }) + B([[10, 44], [22, 54], [28, 48]], { w: 3 }) : '';
  const brows = o.brows === 'angry' ? RAWB([[4, -34], [20, -27]], { w: 5 }) + RAWB([[26, -27], [42, -34]], { w: 5 })
    : o.brows === 'worried' ? RAWB([[4, -28], [19, -35]], { w: 4 }) + RAWB([[28, -35], [42, -27]], { w: 4 })
    : o.brows === 'up' ? B([[4, -36], [12, -40], [20, -36]], { w: 3.6 }) + B([[26, -34], [34, -38], [42, -34]], { w: 3.6 }) : '';
  const cheeks = o.cheeks === false ? '' : P(bd(o.blush ? 20 : 26, 2, o.blush ? 13 : 7, o.blush ? 6 : 4, rnd, 0.15, 7), c.cheek, `opacity="${o.blush ? 0.95 : 0.8}"`) + (o.blush ? P(bd(46, 0, 6, 4, rnd, 0.15, 7), c.cheek, 'opacity=".9"') + RAWB([[14, 0], [18, 4]], { w: 1.6, c: '#e11d48' }) + RAWB([[20, 0], [24, 4]], { w: 1.6, c: '#e11d48' }) : '');
  const heartBelly = o.heart === false ? '' : heart(8, 24, 0.5, c.heart, rnd, { w: 2.2 });
  const bodyD = line(spline(body, 6, true)) + 'Z';
  const id = 'b' + (++MODE.n);
  const bellyD = bd(6 + fat * 10, 20, 26 * sx * (1 + fat), 22 * sy, rnd, MODE.s === 'pinceau' ? 0.14 : 0.04, 8);
  const bodyFill = MODE.s === 'net'
    ? MODE.flat
      ? `<defs><linearGradient id="${id}n" x1=".2" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${o.tint ?? c.body}"/><stop offset="1" stop-color="${c.shade}"/></linearGradient></defs>${P(bodyD, `url(#${id}n)`)}${P(line(below(spline(body, 6, true), NET_SHADE)) + 'Z', c.shade, 'opacity=".35"')}${P(bellyD, c.belly)}<path d="M-28 -32 Q-20 -42 -8 -45" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".85"/><ellipse cx="-4" cy="-40" rx="3" ry="2" fill="#fff" opacity=".85"/>`
      : `<defs><linearGradient id="${id}n" x1=".2" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${o.tint ?? c.body}"/><stop offset="1" stop-color="${c.shade}"/></linearGradient><clipPath id="${id}c"><path d="${bodyD}"/></clipPath></defs>${P(bodyD, `url(#${id}n)`)}<g clip-path="url(#${id}c)"><path d="M-60 0 Q-30 30 10 34 Q40 34 60 18 L60 80 L-60 80 Z" fill="${c.shade}" opacity=".35"/>${P(bellyD, c.belly)}</g><path d="M-28 -32 Q-20 -42 -8 -45" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".85"/><ellipse cx="-4" cy="-40" rx="3" ry="2" fill="#fff" opacity=".85"/>`
    : MODE.s === 'cartoon'
    ? `<clipPath id="${id}c"><path d="${bodyD}"/></clipPath>${P(bodyD, o.tint ?? c.body)}<g clip-path="url(#${id}c)">${P(line(spline(body.map(([x, y]) => [x - 14, y + 12]), 6, true)) + 'Z', c.shade, 'opacity=".0"')}<path d="M-60 -6 Q-30 26 10 30 Q40 30 60 14 L60 80 L-60 80 Z" fill="${c.shade}" opacity=".8"/>${P(bellyD, c.belly)}</g><path d="M-26 -36 Q-18 -44 -8 -46" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".9"/>`
    : MODE.s === 'synthese'
    ? `<defs><radialGradient id="${id}g" cx=".62" cy=".28" r=".85"><stop offset="0" stop-color="#ffffff" stop-opacity=".9"/><stop offset=".12" stop-color="${o.tint ?? c.body}"/><stop offset=".7" stop-color="${c.shade}"/><stop offset="1" stop-color="#0b3d36"/></radialGradient><linearGradient id="${id}i" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee" stop-opacity=".45"/><stop offset=".5" stop-color="${c.body}" stop-opacity="0"/><stop offset="1" stop-color="${c.crest}" stop-opacity=".35"/></linearGradient><radialGradient id="${id}v" cx=".45" cy=".35" r=".7"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${c.belly}" stop-opacity=".0"/></radialGradient><clipPath id="${id}c"><path d="${bodyD}"/></clipPath><filter id="${id}s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs><ellipse cx="4" cy="62" rx="40" ry="7" fill="#1c1941" opacity=".18" filter="url(#${id}s)"/>${P(bodyD, `url(#${id}g)`)}<g clip-path="url(#${id}c)">${P(bodyD, `url(#${id}i)`)}${Array.from({ length: 22 }, (_, k) => { const x = -36 + (k % 6) * 13 + (Math.floor(k / 6) % 2) * 6, y = -30 + Math.floor(k / 6) * 13; return `<path d="M${x - 6} ${y} q6 7 12 0" fill="none" stroke="${c.shade}" stroke-width="1.4" opacity=".4"/>`; }).join('')}${P(bellyD, `url(#${id}v)`, 'opacity=".95"')}<ellipse cx="-30" cy="20" rx="26" ry="40" fill="#0b3d36" opacity=".25" filter="url(#${id}s)"/></g><ellipse cx="14" cy="-36" rx="16" ry="8" transform="rotate(-18 14 -36)" fill="#fff" opacity=".55" filter="url(#${id}s)"/><ellipse cx="18" cy="-38" rx="6" ry="3" transform="rotate(-18 18 -38)" fill="#fff" opacity=".9"/>`
    : `${P(line(spline(body.map(([x, y]) => [x + 2, y + 2]), 6, true)) + 'Z', c.shade)}${P(line(spline(body.map(([x, y]) => [x * 0.97 - 1, y * 0.97 - 1]), 6, true)) + 'Z', o.tint ?? c.body)}${P(bellyD, c.belly, 'opacity=".95"')}${P(bd(-14, -30, 12, 7, rnd, 0.2, 7), '#fff', 'opacity=".35"')}`;
  const syn = MODE.s === 'synthese';
  const cw = syn ? { ...c, wing: `url(#${id}w)` } : c;
  const synDefs = syn ? `<defs><linearGradient id="${id}w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".95"/><stop offset=".55" stop-color="${c.wing}" stop-opacity=".85"/><stop offset="1" stop-color="${c.shade}" stop-opacity=".9"/></linearGradient><radialGradient id="${id}t" cx=".4" cy=".4" r=".7"><stop offset="0" stop-color="${c.crest2}"/><stop offset=".6" stop-color="${c.crest}" stop-opacity=".85"/><stop offset="1" stop-color="${c.crest}" stop-opacity="0"/></radialGradient></defs>` : '';
  const gorget = syn ? `<ellipse cx="34" cy="4" rx="13" ry="8" fill="url(#${id}t)" opacity=".7"/>` : '';
  const outline = B(body, { closed: true, w: 5.4, a: 0.35, b: 0.3, seg: 6 });
  return `${o.under ?? ''}${synDefs}<g class="wingBack">${wingShape(o.wing ?? 'up', cw, rnd, o)}</g>${tail}${legs}${crest}${bodyFill}${outline}${gorget}${heartBelly}${cheeks}<g class="eyes">${eyes({ ...o, lashes }, rnd)}</g>${brows}${beak(o)}${frontWing(o.front ?? 'fold', cw, rnd, o)}${o.extra ?? ''}`;
}

/** Place un oiseau : position, échelle, retournement (il regarde à gauche), inclinaison ; `cls` anime un groupe intérieur. */
export const put = (svg, { x = 120, y = 128, s = 1, flip = false, rot = 0, cls = '', style = '' } = {}) =>
  `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${flip ? -s : s} ${s})">${cls || style ? `<g class="${cls}" style="${style}">${svg}</g>` : svg}</g>`;
