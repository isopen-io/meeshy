export const INK = '#1c1941';
export const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const R = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
const f = (n) => +n.toFixed(1);
export const line = (pts) => 'M' + pts.map((p) => f(p[0]) + ' ' + f(p[1])).join('L');

export function spline(pts, seg = 8, closed = false) {
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  const out = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [a, b, c, d] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let j = 0; j < seg; j++) {
      const t = j / seg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * b[k] + (-a[k] + c[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * t3)));
    }
  }
  if (!closed) out.push(P[P.length - 2]);
  return out;
}
const taper = (t, a, b) => Math.min(1, a + (1 - a) * Math.min(1, t / 0.14), b + (1 - b) * Math.min(1, (1 - t) / 0.22));
/** Plume large : l'épaisseur dépend de la direction du trait, comme une vraie plume calligraphique. */
export function nibD(pts, { w = 12, ang = -0.78, a = 0.3, b = 0.25 } = {}) {
  const n = pts.length, nx = Math.cos(ang), ny = Math.sin(ang), L = [], Rr = [];
  pts.forEach((p, i) => { const k = (w / 2) * taper(i / (n - 1), a, b); L.push([p[0] + nx * k, p[1] + ny * k]); Rr.push([p[0] - nx * k, p[1] - ny * k]); });
  return line(L) + 'L' + Rr.reverse().map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
}
/** Pinceau : l'épaisseur suit la pression, fine à l'attaque, pleine au milieu, effilée à la sortie. */
export function brushD(pts, { w = 8, a = 0.25, b = 0.2, wob = 0.22, ph = 0 } = {}) {
  const n = pts.length, L = [], Rr = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(n - 1, i + 1)];
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1]; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    const t = i / (n - 1); const k = (w / 2) * taper(t, a, b) * (1 + wob * Math.sin(t * 11 + ph));
    L.push([pts[i][0] - dy * k, pts[i][1] + dx * k]); Rr.push([pts[i][0] + dy * k, pts[i][1] - dx * k]);
  }
  return line(L) + 'L' + Rr.reverse().map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
}
let UID = 0;
export const uid = () => 'u' + (++UID);
/** Un trait : `pts` = points de contrôle. `nib` plume, sinon pinceau. `draw` = il se trace à l'écran. */
export function stroke(pts, o = {}) {
  const dense = o.raw ? pts : spline(pts, o.seg ?? 8, !!o.closed);
  const c = o.c ?? INK; const d = o.nib ? nibD(dense, o) : brushD(dense, o);
  const body = `<path d="${d}" fill="${c}" stroke="${c}" stroke-width="${o.nib ? Math.max(1.4, (o.w ?? 12) * 0.16) : 1}" stroke-linejoin="round"/>`;
  if (!o.draw) return body;
  const id = uid();
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-300" y="-300" width="900" height="900"><path class="${o.draw === 2 ? 'draw2' : 'draw'}" d="${line(dense)}" pathLength="1" fill="none" stroke="#fff" stroke-width="${(o.w ?? 8) * 2.4 + 6}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1" stroke-dashoffset="1"/></mask><g mask="url(#${id})">${body}</g>`;
}
export const circ = (cx, cy, r, rnd, { turn = 1.08, wob = 0.07, n = 12, start = -2.2, sy = 0.96 } = {}) =>
  Array.from({ length: Math.round(n * turn) + 1 }, (_, i) => { const a = start + (i / n) * Math.PI * 2; const rr = r * (1 + wob * (rnd() - 0.5) * 2) * (1 - 0.012 * i); return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * sy]; });
export const heartPts = (cx, cy, s, { from = 0, to = 1, n = 28 } = {}) =>
  Array.from({ length: n }, (_, i) => { const t = (from + ((to - from) * i) / (n - 1)) * Math.PI * 2 + Math.PI; return [cx + 16 * Math.sin(t) ** 3 * s, cy - (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * s]; });
export const blobD = (cx, cy, rx, ry, rnd, wob = 0.18, n = 9) => {
  const pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2 + rnd() * 0.3; const k = 1 + wob * (rnd() - 0.5) * 2; return [cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]; });
  return line(spline(pts, 6, true)) + 'Z';
};
export const torn = (x, y, w, h, rnd, j = 2.6, step = 8) => {
  const p = [], q = () => (rnd() - 0.5) * j * 2;
  for (let a = x; a < x + w; a += step) p.push([a, y + q()]);
  for (let b = y; b < y + h; b += step) p.push([x + w + q(), b]);
  for (let a = x + w; a > x; a -= step) p.push([a, y + h + q()]);
  for (let b = y + h; b > y; b -= step) p.push([x + q(), b]);
  return line(p) + 'Z';
};
export const dots = (rnd, n, cx, cy, rx, ry, c, o = {}) =>
  Array.from({ length: Math.ceil(n * 0.55) }, () => { const a = rnd() * Math.PI * 2, k = (o.inner ?? 0.75) + rnd() * 0.38; const r = 2 + rnd() * rnd() * (o.max ?? 4.5); return `<circle cx="${f(cx + Math.cos(a) * rx * k)}" cy="${f(cy + Math.sin(a) * ry * k)}" r="${f(r)}" fill="${c}" opacity="${f(0.55 + rnd() * 0.45)}"/>`; }).join('');
export const starPts = (cx, cy, r, rot = -Math.PI / 2) => [0, 2, 4, 1, 3, 0].map((k) => [cx + Math.cos(rot + (k * 2 * Math.PI) / 5) * r, cy + Math.sin(rot + (k * 2 * Math.PI) / 5) * r]);

export function split(t) {
  const w = t.split(' ');
  if (t.length <= 10 || w.length === 1) return [t];
  const target = t.length <= 22 ? 2 : t.length <= 40 ? 3 : 4; const per = t.length / target; const out = []; let cur = '';
  for (const x of w) { if (cur && (cur + ' ' + x).length > per * 1.18 && out.length < target - 1) { out.push(cur); cur = x; } else cur = cur ? cur + ' ' + x : x; }
  out.push(cur); return out;
}
export const MEAS = { map: {}, need: new Set() };
/** Un bloc de texte centré sur (0,0). Rend `{ lines, est, top, bottom, svg(over) }`. */
export function T(text, o) {
  const src = o.upper ? text.toUpperCase() : text; const L = o.lines ?? split(src); const n = L.length; const S = o.size ?? 60; const lh = o.lh ?? 0.98;
  const y = (i) => f((i - (n - 1) / 2) * S * lh + S * 0.34);
  const wOf = (l) => { const key = `${o.font}|${o.weight ?? 400}|${l}`; const m = MEAS.map[key]; if (m === undefined) { MEAS.need.add(key); return l.length * S * (o.adv ?? 0.48); } return (m * S) / 100 + (o.ls ?? 0) * l.length; };
  const est = Math.max(...L.map(wOf));
  const fam = `'${o.font}','Caveat Brush','Kalam',cursive`;
  const svg = (v = {}) => L.map((l, i) => `<text x="${v.dx ?? 0}" y="${y(i) + (v.dy ?? 0)}" text-anchor="middle" font-family="${fam}" font-size="${S}" font-weight="${o.weight ?? 400}" ${o.ls ? `letter-spacing="${o.ls}"` : ''} fill="${Array.isArray(v.fill ?? o.fill) ? (v.fill ?? o.fill)[i % (v.fill ?? o.fill).length] : (v.fill ?? o.fill)}" ${(v.stroke ?? o.stroke) ? `stroke="${v.stroke ?? o.stroke}" stroke-width="${v.sw ?? o.sw ?? 6}" stroke-linejoin="round" paint-order="stroke"` : ''} ${v.extra ?? ''}>${esc(l)}</text>`).join('');
  return { lines: L, n, est, S, top: -((n - 1) / 2) * S * lh - S * 0.55, bottom: ((n - 1) / 2) * S * lh + S * 0.5, svg };
}
/** Le contenu est mis à l'échelle dans `box` après le chargement des polices (script de la page). */
export const BARE = { on: false };
export const fit = (inner, box, rot = 0, cls = '') => BARE.on ? '' : `<g transform="rotate(${f(rot)} 120 120)"><g class="${cls}"><g data-fit="${box.join(',')}">${inner}</g></g></g>`;

export const FILTERS = `<svg width="0" height="0" style="position:absolute"><defs>
${[1, 2, 3].map((k) => `<filter id="b${k}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="${k * 7}"/><feDisplacementMap in="SourceGraphic" scale="3.6" xChannelSelector="R" yChannelSelector="G"/></filter>`).join('')}
${[1, 2, 3].map((k) => `<filter id="s${k}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="${k * 5 + 40}"/><feDisplacementMap in="SourceGraphic" scale="6.5" xChannelSelector="R" yChannelSelector="G"/></filter>`).join('')}
<filter id="rough" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".06" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="4" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="grunge" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="3" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -7 2.75" result="m"/><feComposite in="SourceGraphic" in2="m" operator="out" result="e"/><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="9"/><feDisplacementMap in="e" scale="2.4" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="chalk" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="5" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -5 2.1" result="m"/><feComposite in="SourceGraphic" in2="m" operator="out"/></filter>
<filter id="crayon" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".04 .7" numOctaves="2" seed="8" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -6 2.7" result="m"/><feComposite in="SourceGraphic" in2="m" operator="out"/></filter>
<filter id="blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="9"/></filter>
<filter id="neon" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="g1"/><feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="g2"/><feMerge><feMergeNode in="g1"/><feMergeNode in="g1"/><feMergeNode in="g2"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="cut" filterUnits="userSpaceOnUse" x="-12" y="-12" width="264" height="264"><feMorphology in="SourceAlpha" operator="dilate" radius="4.2" result="g"/><feGaussianBlur in="g" stdDeviation="1.3" result="s"/><feComponentTransfer in="s" result="c"><feFuncA type="linear" slope="6" intercept="-1"/></feComponentTransfer><feFlood flood-color="#fff"/><feComposite in2="c" operator="in" result="p"/><feGaussianBlur in="c" stdDeviation="2.6" result="h"/><feOffset in="h" dy="2.6" result="d"/><feFlood flood-color="${INK}" flood-opacity=".28"/><feComposite in2="d" operator="in" result="sh"/><feMerge><feMergeNode in="sh"/><feMergeNode in="p"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs></svg>`;

/** La boucle dure 2,25 s : 18 images à 8 i/s, six cycles de « tremblé » de trois images. */
export const CSS = `
@keyframes boil{0%{filter:url(#b1)}33.34%{filter:url(#b2)}66.67%{filter:url(#b3)}}
@keyframes boil2{0%{filter:url(#s1)}33.34%{filter:url(#s2)}66.67%{filter:url(#s3)}}
.boil{animation:boil .375s steps(1) infinite}.boil2{animation:boil2 .375s steps(1) infinite}
@keyframes sway{0%,100%{transform:rotate(-3.5deg)}50%{transform:rotate(3.5deg)}}
.sway{animation:sway 2.25s ease-in-out infinite;transform-origin:120px 26px}
@keyframes pop{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
.pop{animation:pop 1.125s ease-in-out infinite;transform-origin:120px 120px}
@keyframes slam{0%{transform:scale(2.3);opacity:0}10%{transform:scale(.9);opacity:1}15%{transform:scale(1.05) rotate(1.5deg)}21%,100%{transform:scale(1);opacity:1}}
.slam{animation:slam 2.25s cubic-bezier(.3,.9,.4,1) infinite;transform-origin:120px 120px}
@keyframes flick{0%,5%,11%,17%,58%,64%,100%{opacity:1}8%{opacity:.35}14%{opacity:.5}61%{opacity:.55}}
.flick{animation:flick 2.25s linear infinite}
@keyframes drip{0%{transform:scaleY(.08)}45%,100%{transform:scaleY(1)}}
.drip{animation:drip 2.25s ease-in infinite;transform-box:fill-box;transform-origin:50% 0%}
@keyframes wr{0%{transform:scaleX(0)}42%,100%{transform:scaleX(1)}}
.wr{animation:wr 2.25s cubic-bezier(.3,.1,.4,1) infinite;transform-box:fill-box;transform-origin:0% 50%}
@keyframes beat{0%,50%,100%{transform:scale(1)}12%{transform:scale(1.14)}24%{transform:scale(1)}36%{transform:scale(1.08)}}
.beat{animation:beat 1.125s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 60%}
@keyframes flt{0%,100%{transform:translateY(3px)}50%{transform:translateY(-4px)}}
.flt{animation:flt 2.25s ease-in-out infinite}
@keyframes draw{0%{stroke-dashoffset:1}48%,100%{stroke-dashoffset:0}}
.draw{animation:draw 2.25s ease-in-out infinite}
@keyframes draw2{0%,30%{stroke-dashoffset:1}70%,100%{stroke-dashoffset:0}}
.draw2{animation:draw2 2.25s ease-in-out infinite}
@keyframes twk{0%,100%{opacity:.25;transform:scale(.6)}50%{opacity:1;transform:scale(1.1)}}
.twk{animation:twk 1.125s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 50%}
@keyframes shk{0%,100%{transform:translate(0,0) rotate(0)}20%{transform:translate(-3px,1px) rotate(-1.5deg)}40%{transform:translate(3px,-1px) rotate(1.5deg)}60%{transform:translate(-2px,-1px)}80%{transform:translate(2px,1px)}}
.shk{animation:shk .75s linear infinite;transform-origin:120px 120px}
@keyframes wob{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
.wob{animation:wob 1.125s ease-in-out infinite;transform-origin:120px 120px}
@keyframes hl{0%{transform:scaleX(0)}32%,100%{transform:scaleX(1)}}
.hl{animation:hl 2.25s ease-out infinite;transform-box:fill-box;transform-origin:0% 50%}
@keyframes spin{to{transform:rotate(360deg)}}
.spin{animation:spin 2.25s linear infinite;transform-origin:120px 120px}
@keyframes grow{0%{transform:scaleX(.04)}55%,100%{transform:scaleX(1)}}
.grow{animation:grow 2.25s ease-out infinite;transform-box:fill-box;transform-origin:0% 50%}
@keyframes rise{0%{transform:scaleY(.1)}55%,100%{transform:scaleY(1)}}
.rise{animation:rise 2.25s ease-out infinite;transform-box:fill-box;transform-origin:50% 100%}
@keyframes fall{0%{transform:translateY(-10px);opacity:0}20%{opacity:1}100%{transform:translateY(22px);opacity:0}}
.fall{animation:fall 1.125s ease-in infinite}
`;
export const tile = (scene, size = 160) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 264 264" width="${size}" height="${size}" style="display:block"><g filter="url(#cut)">${scene}</g></svg>`;
