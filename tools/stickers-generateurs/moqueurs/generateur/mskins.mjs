// Habillages animés : chacun prend N'IMPORTE QUEL texte. Mode « net » (vectoriel lisse) et mode « main » (pinceau, plume, bombe).
// Règle : le dessin au repos ET tout son mouvement tiennent dans 240 × 240 (marge visée : 10 px).
import { ell, rect, poly, line, curve, star, drop, INK } from './draw.mjs';
import { ink, K, A, f1 } from './akit.mjs';
import { T, paint, brush, drawn, grad, prng, hash } from './mkit.mjs';

const W = '#ffffff';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const g = (cls, inner) => [cls, inner];
export const raw2 = (d, c, w) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w + 9}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#1c1941" stroke-width="${w + 3.4}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
export const flakeLayer = (x, y, r, c) => { const arms = [0, 60, 120].map((a) => { const t = (a * Math.PI) / 180; return `M${f1(x - Math.cos(t) * r)} ${f1(y - Math.sin(t) * r)}L${f1(x + Math.cos(t) * r)} ${f1(y + Math.sin(t) * r)}`; }).join(''); return raw2(arms, c, 2.6); };

// ---------- MODE NET ----------
// LASER : le mot en tube lumineux, une ligne laser balaie de haut en bas, le mot s'allume à son passage
export function laser(text, i, o = {}) {
  const C = o.col || ['#ff2bd6', '#22d3ee', '#a3e635', '#ff3b3b', '#facc15'][i % 5];
  const font = o.font || ['bebas', 'orbitron', 'anton', 'monoton'][i % 4];
  const t = T(text, font, o.size || (font === 'orbitron' ? 44 : 70), { up: true, maxW: 176 }); const b = t.box;
  const y0 = clamp(b.y0 - 10, 26, 120), y1 = clamp(b.y1 + 10, 120, 214), span = y1 - y0;
  const word = paint(t.d, { fill: '#fff', ink: '#14102e', inkW: 6, white: 10, glow: C });
  const beam = `<path d="M26 ${y0}H214" stroke="${C}" stroke-width="9" opacity=".3" stroke-linecap="round"/><path d="M26 ${y0}H214" stroke="${C}" stroke-width="4" stroke-linecap="round"/><path d="M26 ${y0}H214" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`;
  const ends = [26, 214].map((x) => `<circle cx="${x}" cy="${y0}" r="6" fill="#fff" stroke="${C}" stroke-width="3"/>`).join('');
  const dots = [[30, 30], [210, 30], [30, 210], [210, 210]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="#fff"/><circle cx="${x}" cy="${y}" r="4.5" fill="${C}" stroke="#14102e" stroke-width="2"/>`).join('');
  const layers = [dots, g('wd', word), g('bm', beam + ends)];
  const css = K('bm', `0%{transform:translateY(0px);opacity:0}6%{opacity:1}46%{transform:translateY(${f1(span)}px);opacity:1}52%{opacity:0;transform:translateY(${f1(span)}px)}100%{opacity:0;transform:translateY(${f1(span)}px)}`) + A('bm', '$bm 2.4s ease-in-out infinite', null)
    + K('wd', '0%,8%{opacity:.35}10%{opacity:1}13%{opacity:.6}16%,62%{opacity:1}64%{opacity:.7}66%,100%{opacity:1}') + A('wd', '$wd 2.4s linear infinite', null);
  return { layers, css };
}
// LASER QUI TRANCHE : un trait laser coupe le mot en diagonale, les deux moitiés glissent puis se recollent
export function laserCut(text, i, o = {}) {
  const C = o.col || ['#ff3b3b', '#22d3ee', '#ff2bd6', '#a3e635'][i % 4];
  const font = o.font || ['anton', 'bebas', 'bangers'][i % 3];
  const t = T(text, font, o.size || 72, { up: true, maxW: 168 }); const b = t.box;
  const word = paint(t.d, { fill: o.fill || '#fde68a', ink: '#14102e', inkW: 6, white: 10, sh: [3, 4] });
  const cut = (side) => `<clipPath id="$c${side}"><path d="${side ? 'M0 0H240V' + f1(b.cy - 34) + 'L0 ' + f1(b.cy + 34) + 'Z' : 'M0 ' + f1(b.cy + 34) + 'L240 ' + f1(b.cy - 34) + 'V240H0Z'}"/></clipPath>`;
  const beamD = `M20 ${f1(b.cy + 40)}L220 ${f1(b.cy - 40)}`; const dash = ' pathLength="100" stroke-dasharray="100 100" stroke-linecap="round"';
  const beam = `<path d="${beamD}" stroke="${C}" stroke-width="10" opacity=".3"${dash}/><path d="${beamD}" stroke="${C}" stroke-width="4"${dash}/><path d="${beamD}" stroke="#fff" stroke-width="1.5"${dash}/>`;
  const layers = [`<defs>${cut(1)}${cut(0)}</defs>`, g('ha', `<g clip-path="url(#$c1)">${word}</g>`), g('hb', `<g clip-path="url(#$c0)">${word}</g>`), g('bm', beam)];
  const css = K('bm', '0%{stroke-dashoffset:100;opacity:1}22%{stroke-dashoffset:0;opacity:1}34%{stroke-dashoffset:0;opacity:0}100%{stroke-dashoffset:0;opacity:0}') + `.$bm path{animation:$bm 2.6s ease-in infinite}`
    + K('ha', '0%,24%{transform:translate(0px,0px)}36%,70%{transform:translate(-5px,-7px)}84%,100%{transform:translate(0px,0px)}') + A('ha', '$ha 2.6s ease-out infinite', null)
    + K('hb', '0%,24%{transform:translate(0px,0px)}36%,70%{transform:translate(5px,7px)}84%,100%{transform:translate(0px,0px)}') + A('hb', '$hb 2.6s ease-out infinite', null);
  return { layers, css };
}
// CHALEUR : mot en fusion, vagues de chaleur qui montent, gouttes de sueur, coulures qui s'allongent
export function chaleur(text, i, o = {}) {
  const font = o.font || ['shrik', 'anton', 'knew', 'bangers'][i % 4];
  const t = T(text, font, o.size || 64, { up: font === 'anton' || font === 'bangers', maxW: 170, cy: 130 }); const b = t.box;
  const word = grad('hg', ['#fff7ad', '#fbbf24', '#f97316', '#dc2626']) + paint(t.d, { fill: 'url(#$hg)', ink: '#7f1d1d', inkW: 6, white: 10, sh: [0, 5], shCol: '#7f1d1d' });
  const rnd = prng(hash(text) + i);
  const wy = clamp(b.y0 - 8, 70, 200);
  const waves = [0, 1, 2].map((k) => g('w' + k, raw2(`M${f1(b.cx - 46 + k * 46)} ${f1(wy)}c-7 -7 7 -12 0 -19s7 -12 0 -19`, '#fb923c', 3.4)));
  const dripsX = [0.2, 0.47, 0.78].map((p) => f1(b.x0 + b.w * (p + (rnd() - 0.5) * 0.08)));
  const dy = Math.min(b.y1 - 6, 190);
  const drips = dripsX.map((x, k) => g('d' + k, `<path d="M${f1(x - 5)} ${f1(dy)}h10v${12 + k * 5}a5 5 0 0 1 -10 0z" fill="#dc2626" stroke="#fff" stroke-width="8" stroke-linejoin="round"/><path d="M${f1(x - 5)} ${f1(dy)}h10v${12 + k * 5}a5 5 0 0 1 -10 0z" fill="#dc2626" stroke="#7f1d1d" stroke-width="3" stroke-linejoin="round"/>`));
  const sweat = [[b.x0 - 2, b.y0 + 12], [b.x1 + 2, b.y0 + 6]].map(([x, y], k) => g('s' + k, ink([['#7dd3fc', drop(clamp(x, 26, 214), clamp(y, 40, 170), 7)]], { white: 5, sw: 2 })));
  const layers = [...waves, ...drips, g('tx', word), ...sweat];
  const css = K('wv', '0%{transform:translateY(8px);opacity:0}30%{opacity:1}100%{transform:translateY(-10px);opacity:0}') + waves.map((_, k) => A('w' + k, `$wv 1.8s ease-out ${f1(k * 0.6 - 1.8)}s infinite`, null)).join('')
    + K('dp', '0%,100%{transform:scaleY(.35)}60%{transform:scaleY(1)}') + drips.map((_, k) => A('d' + k, `$dp ${f1(2.2 + k * 0.4)}s ease-in-out infinite`, [dripsX[k], dy])).join('')
    + K('sw', '0%{transform:translateY(-4px);opacity:0}20%{opacity:1}80%{transform:translateY(16px);opacity:1}100%{transform:translateY(20px);opacity:0}') + sweat.map((_, k) => A('s' + k, `$sw 1.6s ease-in ${f1(k * 0.8 - 1.6)}s infinite`, null)).join('')
    + K('tx', '0%,100%{transform:skewX(-2.5deg)}50%{transform:skewX(2.5deg)}') + A('tx', '$tx 1.4s ease-in-out infinite', [120, b.y1]);
  return { layers, css };
}
// GLACE : mot givré, chapeau de neige, stalactites qui poussent, flocons qui tombent, frisson
export function glace(text, i, o = {}) {
  const font = o.font || ['bungee', 'baloo', 'shrik', 'knew'][i % 4];
  const t = T(text, font, o.size || 58, { up: font === 'bungee', maxW: 166, cy: 124 }); const b = t.box;
  const word = grad('ig', ['#ffffff', '#bae6fd', '#38bdf8', '#0369a1']) + paint(t.d, { fill: 'url(#$ig)', ink: '#0c4a6e', inkW: 6, white: 10, hi: '#ffffff' });
  const rnd = prng(hash(text) + i * 7);
  const top = b.y0 - 2, n = 5; const capPts = [];
  for (let k = 0; k <= n; k++) capPts.push([b.x0 + (b.w * k) / n, top - 4 - rnd() * 7]);
  const capD = 'M' + f1(b.x0 - 6) + ' ' + f1(top + 6) + capPts.map((p) => `Q${f1(p[0] - b.w / n / 2)} ${f1(p[1] - 6)} ${f1(p[0])} ${f1(p[1])}`).join('') + `Q${f1(b.x1 + 8)} ${f1(top)} ${f1(b.x1 + 4)} ${f1(top + 7)}Q${f1(b.cx)} ${f1(top + 13)} ${f1(b.x0 - 6)} ${f1(top + 6)}Z`;
  const cap = `<path d="${capD}" fill="#fff" stroke="#fff" stroke-width="14" stroke-linejoin="round"/><path d="${capD}" fill="#ffffff" stroke="#0c4a6e" stroke-width="4" stroke-linejoin="round"/>`;
  const icX = [0.18, 0.36, 0.55, 0.74, 0.88].map((p) => f1(b.x0 + b.w * p)); const iy = Math.min(b.y1 - 4, 196);
  const ics = icX.map((x, k) => { const h = 10 + ((k * 7) % 11); const d = `M${f1(x - 6)} ${f1(iy)}L${f1(x + 6)} ${f1(iy)}L${x} ${f1(iy + h)}Z`; return g('i' + k, `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="8" stroke-linejoin="round"/><path d="${d}" fill="#e0f2fe" stroke="#0c4a6e" stroke-width="3" stroke-linejoin="round"/>`); });
  const fl = [[36, 46, 7], [204, 40, 6], [28, 172, 5], [212, 178, 6]].map(([x, y, r], k) => g('f' + k, flakeLayer(x, y, r, '#e0f2fe')));
  const layers = [...ics, g('tx', word + cap), ...fl];
  const css = K('ic', '0%,100%{transform:scaleY(.4)}55%{transform:scaleY(1)}') + ics.map((_, k) => A('i' + k, `$ic ${f1(2.4 + (k % 3) * 0.5)}s ease-in-out infinite`, [icX[k], iy])).join('')
    + K('fl', '0%{transform:translateY(-8px);opacity:0}20%{opacity:1}80%{opacity:1}100%{transform:translateY(14px);opacity:0}') + fl.map((_, k) => A('f' + k, `$fl 2.4s linear ${f1(k * 0.6 - 2.4)}s infinite`, null)).join('')
    + K('sh', '0%,60%,100%{transform:translate(0px,0px)}64%{transform:translate(-2px,0px)}68%{transform:translate(2px,0px)}72%{transform:translate(-2px,0px)}76%{transform:translate(2px,0px)}80%{transform:translate(0px,0px)}') + A('tx', '$sh 2s linear infinite', null);
  return { layers, css };
}
// le bonhomme de neige, visage selon l'humeur
export function snowman(cx, base, k, face = 'joie', o = {}) {
  const s = (v) => v * k; const hy = base - s(78), by = base - s(30);
  const parts = [[W, ell(cx, by, s(34), s(30))], [W, ell(cx, hy, s(24), s(22))], [o.scarf || '#ef4444', rect(cx - s(26), hy + s(15), s(52), s(10), s(5))], [o.scarf || '#ef4444', rect(cx + s(6), hy + s(18), s(10), s(24), s(4))],
    [INK, ell(cx, by - s(8), s(3))], [INK, ell(cx, by + s(6), s(3))], ['#f97316', poly([cx + s(1), hy - s(3)], [cx + s(20), hy + s(1)], [cx + s(1), hy + s(4)], 1)]];
  if (o.hat !== false) parts.push(['#1e293b', rect(cx - s(17), hy - s(46), s(34), s(26), s(3))], ['#1e293b', rect(cx - s(25), hy - s(22), s(50), s(6), s(3))], [o.scarf || '#ef4444', rect(cx - s(17), hy - s(28), s(34), s(5), s(1))]);
  const ex = [cx - s(9), cx + s(8)], ey = hy - s(8);
  const arcEye = (x) => [INK, curve([x - s(5), ey + s(1)], [x, ey - s(4)], [x + s(5), ey + s(1)]), { w: s(3) }];
  if (face === 'rire') parts.push(arcEye(ex[0]), arcEye(ex[1]), ['#be123c', poly([cx - s(10), hy + s(7)], [cx + s(10), hy + s(7)], [cx + s(6), hy + s(15)], [cx - s(6), hy + s(15)], s(4))], ['#7dd3fc', drop(ex[0] - s(8), ey + s(6), s(3.4))], ['#7dd3fc', drop(ex[1] + s(8), ey + s(6), s(3.4))]);
  else if (face === 'rage') parts.push([INK, ell(ex[0], ey + s(1), s(3))], [INK, ell(ex[1], ey + s(1), s(3))], [INK, line([ex[0] - s(6), ey - s(8)], [ex[0] + s(4), ey - s(4)]), { w: s(3) }], [INK, line([ex[1] + s(6), ey - s(8)], [ex[1] - s(4), ey - s(4)]), { w: s(3) }], [INK, curve([cx - s(8), hy + s(13)], [cx, hy + s(9)], [cx + s(8), hy + s(13)]), { w: s(3) }]);
  else if (face === 'cool') parts.push([INK, rect(ex[0] - s(8), ey - s(5), s(14), s(9), s(4))], [INK, rect(ex[1] - s(6), ey - s(5), s(14), s(9), s(4))], [INK, line([ex[0] + s(6), ey - s(2)], [ex[1] - s(6), ey - s(2)]), { w: s(2.4) }], [INK, curve([cx - s(8), hy + s(9)], [cx, hy + s(13)], [cx + s(9), hy + s(8)]), { w: s(3) }]);
  else if (face === 'triste') parts.push([INK, ell(ex[0], ey, s(3))], [INK, ell(ex[1], ey, s(3))], [INK, curve([cx - s(8), hy + s(13)], [cx, hy + s(9)], [cx + s(8), hy + s(13)]), { w: s(3) }], ['#7dd3fc', drop(ex[0] - s(2), ey + s(9), s(4))]);
  else if (face === 'froid') parts.push([INK, ell(ex[0], ey, s(3))], [INK, ell(ex[1], ey, s(3))], [W, rect(cx - s(10), hy + s(7), s(20), s(7), s(2))], [INK, line([cx - s(3), hy + s(7)], [cx - s(3), hy + s(14)]), { w: s(1.6) }], [INK, line([cx + s(3), hy + s(7)], [cx + s(3), hy + s(14)]), { w: s(1.6) }]);
  else if (face === 'moque') parts.push(arcEye(ex[0]), [INK, ell(ex[1], ey, s(3))], [INK, curve([cx - s(9), hy + s(9)], [cx, hy + s(12)], [cx + s(9), hy + s(8)]), { w: s(3) }], ['#fb7185', ell(cx + s(3), hy + s(14), s(4), s(5))]);
  else if (face === 'chaud') parts.push([INK, curve([ex[0] - s(5), ey - s(1)], [ex[0], ey + s(3)], [ex[0] + s(5), ey - s(1)]), { w: s(3) }], [INK, curve([ex[1] - s(5), ey - s(1)], [ex[1], ey + s(3)], [ex[1] + s(5), ey - s(1)]), { w: s(3) }], ['#be123c', ell(cx, hy + s(12), s(6), s(5))], ['#fb7185', ell(cx, hy + s(17), s(4), s(4))], ['#7dd3fc', drop(cx - s(20), hy - s(10), s(4))]);
  else parts.push([INK, ell(ex[0], ey, s(3))], [INK, ell(ex[1], ey, s(3))], [INK, curve([cx - s(9), hy + s(9)], [cx, hy + s(14)], [cx + s(9), hy + s(9)]), { w: s(3) }]);
  return parts;
}
// BONHOMME DE NEIGE : il tient une pancarte avec le texte et agite le bras
export function bonhomme(text, i, o = {}) {
  const face = o.face || 'joie';
  const font = o.font || ['marker', 'baloo', 'gochi', 'bangers'][i % 4];
  const body = ink(snowman(64, 214, 1, face, { scarf: ['#ef4444', '#2563eb', '#16a34a', '#db2777'][i % 4] }));
  const armR = ink([['#78350f', line([88, 140], [116, 120], [122, 106]), { w: 5 }], ['#78350f', line([116, 120], [128, 120]), { w: 4 }]], { white: 7 });
  const armL = ink([['#78350f', line([40, 146], [24, 136]), { w: 5 }]], { white: 7 });
  const t = T(text, font, o.size || 40, { x: 160, cy: 66, maxW: 100, up: font === 'bangers' }); const b = t.box;
  const sw = Math.max(b.w + 22, 70), sh = b.h + 22;
  const sign = ink([['#fef3c7', rect(160 - sw / 2, 66 - sh / 2, sw, sh, 8)], ['#78350f', line([160, 66 + sh / 2], [160, 66 + sh / 2 + 12]), { w: 5 }]], { white: 8 }) + paint(t.d, { fill: INK, inkW: 0, white: 0 });
  const fl = [[204, 170, 6], [146, 198, 5], [214, 132, 5]].map(([x, y, r], k) => g('f' + k, flakeLayer(x, y, r, '#e0f2fe')));
  const layers = [...fl, g('sg', sign), armL, g('bd', body), g('ar', armR)];
  const css = K('ar', '0%,100%{transform:rotate(0deg)}50%{transform:rotate(-14deg)}') + A('ar', '$ar 1.2s ease-in-out infinite', [90, 140])
    + K('sg', '0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}') + A('sg', '$sg 2.4s ease-in-out infinite', [160, 66 + sh / 2 + 12])
    + K('bd', face === 'rire' ? '0%,100%{transform:translateY(0px) rotate(0deg)}25%{transform:translateY(-3px) rotate(-2deg)}75%{transform:translateY(-3px) rotate(2deg)}' : '0%,100%{transform:scaleY(1)}50%{transform:scaleY(.97)}') + A('bd', `$bd ${face === 'rire' ? '.6s' : '2s'} ease-in-out infinite`, [64, 214])
    + K('fl', '0%{transform:translateY(-10px);opacity:0}20%{opacity:1}80%{opacity:1}100%{transform:translateY(12px);opacity:0}') + fl.map((_, k) => A('f' + k, `$fl 2.4s linear ${f1(k * 0.8 - 2.4)}s infinite`, null)).join('');
  return { layers, css };
}
// BD : explosion de case, mot qui tremble
export function bd(text, i, o = {}) {
  const C = o.col || [['#facc15', '#ef4444'], ['#22d3ee', '#7c3aed'], ['#fb7185', '#facc15'], ['#a3e635', '#db2777']][i % 4];
  const R = 96, r = 72, n = 14; const rnd = prng(hash(text) + i * 3);
  const pts = Array.from({ length: n * 2 }, (_, k) => { const a = (k / (n * 2)) * Math.PI * 2 - Math.PI / 2; const q = k % 2 ? r - rnd() * 6 : R - rnd() * 10; return [120 + Math.cos(a) * q, 120 + Math.sin(a) * q * 0.86]; });
  const burst = ink([[C[0], poly(...pts, 2)]], { white: 9 });
  const t = T(text, o.font || 'bangers', o.size || 66, { up: true, maxW: 146 });
  const word = paint(t.d, { fill: C[1], ink: '#14102e', inkW: 6, white: 9, sh: [3, 4] });
  const layers = [g('bu', burst), g('tx', word)];
  const css = K('bu', '0%,100%{transform:scale(.95)}50%{transform:scale(1.03)}') + A('bu', '$bu .5s ease-in-out infinite', [120, 120])
    + K('tx', '0%,100%{transform:translate(0px,0px) rotate(-3deg)}25%{transform:translate(-3px,2px) rotate(2deg)}50%{transform:translate(3px,-2px) rotate(-2deg)}75%{transform:translate(-2px,-1px) rotate(3deg)}') + A('tx', '$tx .45s linear infinite', [120, 120]);
  return { layers, css };
}
// TAMPON : cadre à double filet, le tampon s'abat puis reste
export function tampon(text, i, o = {}) {
  const C = o.col || ['#dc2626', '#1d4ed8', '#be123c', '#15803d'][i % 4];
  const t = T(text, o.font || ['bebas', 'anton'][i % 2], o.size || 58, { up: true, maxW: 140 }); const b = t.box;
  const w = Math.max(b.w + 34, 120), h = b.h + 30; const x = 120 - w / 2, y = b.cy - h / 2;
  const frame = `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="10" fill="#fff" stroke="#fff" stroke-width="16"/><rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="10" fill="#fff" fill-opacity=".85" stroke="${C}" stroke-width="6"/><rect x="${f1(x + 7)}" y="${f1(y + 7)}" width="${f1(w - 14)}" height="${f1(h - 14)}" rx="6" fill="none" stroke="${C}" stroke-width="2.4"/>`;
  const st = `<g transform="rotate(${i % 2 ? 7 : -8} 120 ${f1(b.cy)})">${frame}${paint(t.d, { fill: C, inkW: 0, white: 0 })}</g>`;
  const layers = [g('st', st)];
  const css = K('st', '0%{transform:scale(1.25);opacity:0}12%{transform:scale(.94);opacity:1}18%{transform:scale(1.02)}24%,90%{transform:scale(1);opacity:1}100%{transform:scale(1);opacity:0}') + A('st', '$st 2.6s cubic-bezier(.3,.9,.4,1) infinite', [120, b.cy]);
  return { layers, css };
}
// GLITCH : le mot se dédouble en cyan et magenta, saute, s'efface comme un fantôme puis revient
export function glitch(text, i, o = {}) {
  const t = T(text, o.font || ['bebas', 'orbitron', 'anton'][i % 3], o.size || 68, { up: true, maxW: 170 });
  const base = paint(t.d, { fill: '#f8fafc', ink: '#14102e', inkW: 6, white: 10 });
  const layers = [g('ca', `<path d="${t.d}" fill="#22d3ee" opacity=".85"/>`), g('cb', `<path d="${t.d}" fill="#ff2bd6" opacity=".85"/>`), g('tx', base)];
  const css = K('ca', '0%,30%,100%{transform:translate(0px,0px)}34%{transform:translate(-6px,2px)}38%{transform:translate(4px,-1px)}42%{transform:translate(0px,0px)}') + A('ca', '$ca 2.4s steps(1) infinite', null)
    + K('cb', '0%,30%,100%{transform:translate(0px,0px)}34%{transform:translate(6px,-2px)}38%{transform:translate(-4px,1px)}42%{transform:translate(0px,0px)}') + A('cb', '$cb 2.4s steps(1) infinite', null)
    + K('tx', '0%,30%{opacity:1;transform:translate(0px,0px)}34%{transform:translate(3px,0px)}38%{transform:translate(-3px,0px)}42%{transform:translate(0px,0px);opacity:1}70%{opacity:.18}86%,100%{opacity:1}') + A('tx', '$tx 2.4s linear infinite', null);
  return { layers, css };
}

// ---------- MODE MAIN ----------
const STREET = [['#fff34d', '#ff2e88'], ['#ff7ac2', '#22d3ee'], ['#5dfdcb', '#7b2ff7'], ['#ffffff', '#ff5a1f'], ['#ffb300', '#2563eb'], ['#c6ff4d', '#111111']];
// TAG : lettrage à la bombe, coulures qui descendent, couronne tracée au marqueur, postillons de peinture
export function tag(text, i, o = {}) {
  const [fill, out] = o.pal || STREET[i % STREET.length]; const font = o.font || ['sedg', 'marker', 'knew'][i % 3];
  const rot = [-6, 4, -3, 6][i % 4];
  const t = T(text, font, o.size || 70, { up: font !== 'sedg', maxW: 170, cy: 126, lh: 1.2, two: 0.7 }); const b = t.box; const rnd = prng(hash(text) + 11 * i);
  const word = `<g transform="rotate(${rot} 120 ${f1(b.cy)})">` + paint(t.d, { fill, ink: out, inkW: 8, white: 10, sh: [4, 5], shCol: '#14102e' }) + '</g>';
  const dr = [0.25, 0.55, 0.8].map((p) => { const x = b.x0 + b.w * p + (rnd() - 0.5) * 8; return { x: f1(x), y: f1(Math.min(b.y1 - 6 + (p - 0.5) * rot * 1.6, 186)), len: 12 + rnd() * 14 }; });
  const drips = dr.map((d, k) => g('d' + k, brush([[d.x, d.y], [d.x + 0.5, d.y + d.len * 0.5], [d.x, d.y + d.len]], { w: 7, c: out, a: 0.9, b: 1, wob: 0.1, white: 5 }) + `<circle cx="${d.x}" cy="${f1(d.y + d.len + 1)}" r="4.6" fill="${out}" stroke="#fff" stroke-width="2"/>`));
  const cx = clamp(b.x1 - 10, 60, 190), cy = clamp(b.y0 - 14, 38, 120);
  const crown = drawn([[cx - 22, cy + 8], [cx - 26, cy - 12], [cx - 11, cy - 2], [cx, cy - 18], [cx + 11, cy - 2], [cx + 26, cy - 12], [cx + 22, cy + 8], [cx - 22, cy + 8]], 'cr', { raw: true, w: 4.5, c: out });
  const splat = Array.from({ length: 7 }, () => { const a = rnd() * Math.PI * 2; const r = 0.62 + rnd() * 0.3; return `<circle cx="${f1(clamp(120 + Math.cos(a) * 100 * r, 22, 218))}" cy="${f1(clamp(b.cy + Math.sin(a) * 74 * r, 24, 216))}" r="${f1(1.6 + rnd() * 3)}" fill="${out}"/>`; }).join('');
  const layers = [g('sp', splat), ...drips, g('tx', word), crown];
  const css = K('dr', '0%{transform:scaleY(.2)}55%,85%{transform:scaleY(1)}100%{transform:scaleY(1)}') + dr.map((d, k) => A('d' + k, `$dr ${f1(2.4 + k * 0.3)}s ease-in infinite`, [d.x, d.y])).join('')
    + K('cr', '0%{stroke-dashoffset:100}40%,90%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}') + `.$cr{animation:$cr 2.4s ease-out infinite}`
    + K('tx', '0%{transform:scale(.6);opacity:0}14%{transform:scale(1.06);opacity:1}22%,100%{transform:scale(1)}') + A('tx', '$tx 4.8s cubic-bezier(.3,.9,.4,1) infinite', [120, b.cy])
    + K('sp', '0%,12%{opacity:0;transform:scale(.6)}20%,100%{opacity:1;transform:scale(1)}') + A('sp', '$sp 4.8s ease-out infinite', [120, b.cy]);
  return { layers, css };
}
// PLUME : calligraphie, un paraphe se trace dessous, deux étincelles
export function calli(text, i, o = {}) {
  const C = o.col || ['#1c1941', '#be123c', '#7c3aed', '#0f766e'][i % 4]; const font = o.font || 'kaushan';
  const t = T(text, font, o.size || 62, { maxW: 180, cy: 110 }); const b = t.box; const rnd = prng(hash(text) + 5 * i);
  const word = paint(t.d, { fill: C, inkW: 0, white: 10 });
  const y = clamp(b.y1 + 14, 140, 204);
  const sw = drawn([[b.x0 + 4, y + 4], [b.x0 + b.w * 0.3, y - 3 + rnd() * 4], [b.x0 + b.w * 0.65, y + 5], [b.x1 - 4, y - 5], [b.x1 - 30, y + 9]], 'sw', { w: 4, c: C });
  const spP = [[clamp(b.x1 + 4, 30, 210), clamp(b.y0 - 2, 30, 210)], [clamp(b.x0 - 2, 30, 210), clamp(b.y0 + 18, 30, 210)]];
  const sp = spP.map(([x, yy], k) => g('k' + k, ink([[o.spark || '#facc15', star(x, yy, 9, 3.2, 4)]], { white: 6, sw: 2 })));
  const layers = [g('tx', word), sw, ...sp];
  const css = K('sw', '0%{stroke-dashoffset:100}45%,90%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}') + `.$sw{animation:$sw 2.6s ease-out infinite}`
    + K('kk', '0%,100%{transform:scale(.5);opacity:.4}50%{transform:scale(1.05);opacity:1}') + spP.map((pt, k) => A('k' + k, `$kk 1.6s ease-in-out ${f1(k * 0.8 - 1.6)}s infinite`, pt)).join('');
  return { layers, css };
}
// FEUTRE ENTOURÉ : le mot au feutre, un cercle griffonné l'entoure, une flèche le désigne
export function griffon(text, i, o = {}) {
  const C = o.col || ['#e11d48', '#2563eb', '#16a34a', '#9333ea'][i % 4]; const font = o.font || ['cbrush', 'gochi', 'marker'][i % 3];
  const t = T(text, font, o.size || 52, { maxW: 140, cy: 128 }); const b = t.box; const rnd = prng(hash(text) + 9 * i);
  const word = paint(t.d, { fill: INK, inkW: 0, white: 10 });
  const rx = clamp(b.w / 2 + 18, 50, 92), ry = clamp(b.h / 2 + 18, 30, 70), cy = b.cy;
  const loop = Array.from({ length: 15 }, (_, k) => { const a = -2.4 + (k / 12) * Math.PI * 2; const q = 1 + (rnd() - 0.5) * 0.12 - 0.01 * k; return [120 + Math.cos(a) * rx * q, cy + Math.sin(a) * ry * q]; });
  const ring = drawn(loop, 'rg', { w: 5, c: C });
  const ax = clamp(120 + rx + 4, 150, 200), ay = clamp(cy - ry - 2, 40, 120);
  const arrow = drawn([[ax + 14, ay - 16], [ax + 4, ay - 4], [ax - 6, ay + 10]], 'ar', { w: 5, c: C }) + drawn([[ax - 6, ay + 10], [ax - 6, ay - 4]], 'ar', { raw: true, w: 5, c: C }) + drawn([[ax - 6, ay + 10], [ax + 8, ay + 8]], 'ar', { raw: true, w: 5, c: C });
  const bx = clamp(120 - rx - 4, 26, 90), by = clamp(cy - ry, 40, 150);
  const bang = g('bg', brush([[bx, by - 12], [bx - 1, by + 2]], { w: 6, c: C, white: 5 }) + `<circle cx="${f1(bx - 1)}" cy="${f1(by + 10)}" r="3.6" fill="${C}" stroke="#fff" stroke-width="2"/>`);
  const layers = [g('tx', word), ring, arrow, bang];
  const css = K('rg', '0%{stroke-dashoffset:100}40%,88%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}') + `.$rg{animation:$rg 2.6s ease-out infinite}`
    + K('ar', '0%,30%{stroke-dashoffset:100}55%,88%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}') + `.$ar{animation:$ar 2.6s ease-out infinite}`
    + K('bg', '0%,50%{transform:scale(.4);opacity:0}60%{transform:scale(1.15);opacity:1}70%,90%{transform:scale(1);opacity:1}100%{opacity:0}') + A('bg', '$bg 2.6s ease-out infinite', [bx, by]);
  return { layers, css };
}
// PAPIER SCOTCHÉ : bout de papier déchiré, mot au marqueur, le papier se balance
export function papier(text, i, o = {}) {
  const P = o.paper || ['#fef08a', '#fbcfe8', '#bae6fd', '#bbf7d0', '#ffffff'][i % 5]; const font = o.font || ['marker', 'gochi', 'cbrush'][i % 3];
  const t = T(text, font, o.size || 50, { maxW: 144, cy: 124 }); const b = t.box; const rnd = prng(hash(text) + 13 * i);
  const w = clamp(b.w + 36, 110, 180), h = clamp(b.h + 40, 76, 146), x = 120 - w / 2, y = b.cy - h / 2;
  const torn = []; for (let a = x; a < x + w; a += 9) torn.push([a, y + (rnd() - 0.5) * 5]); for (let c = y; c < y + h; c += 9) torn.push([x + w + (rnd() - 0.5) * 5, c]); for (let a = x + w; a > x; a -= 9) torn.push([a, y + h + (rnd() - 0.5) * 6]); for (let c = y + h; c > y; c -= 9) torn.push([x + (rnd() - 0.5) * 5, c]);
  const d = 'M' + torn.map((p) => f1(p[0]) + ' ' + f1(p[1])).join('L') + 'Z';
  const paper = `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="14" stroke-linejoin="round"/><path d="${d}" fill="${P}" stroke="#1c1941" stroke-width="3" stroke-linejoin="round"/>`;
  const tape = `<rect x="98" y="${f1(y - 9)}" width="44" height="17" rx="2" fill="#e2e8f0" fill-opacity=".9" stroke="#1c1941" stroke-width="2" transform="rotate(-6 120 ${f1(y)})"/>`;
  const layers = [g('pp', paper + paint(t.d, { fill: INK, inkW: 0, white: 0 }) + tape)];
  const css = K('pp', '0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}') + A('pp', '$pp 2.2s ease-in-out infinite', [120, y]);
  return { layers, css };
}
// ÉCLABOUSSURE : tache de peinture derrière, mot peint qui se balance
export function peinture(text, i, o = {}) {
  const [bg, fg] = o.pal || [['#fb7185', '#ffffff'], ['#facc15', '#1c1941'], ['#22d3ee', '#ffffff'], ['#a78bfa', '#ffffff'], ['#4ade80', '#1c1941']][i % 5];
  const font = o.font || ['barrie', 'knew', 'marker'][i % 3]; const rnd = prng(hash(text) + 17 * i);
  const t = T(text, font, o.size || 58, { maxW: 158, cy: 120, up: font === 'knew' });
  const n = 11; const pts = Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2; const q = 1 + (rnd() - 0.5) * 0.3; return [120 + Math.cos(a) * 90 * q, 120 + Math.sin(a) * 64 * q]; }).map(([x, y]) => [clamp(x, 26, 214), clamp(y, 40, 200)]);
  const blot = ink([[bg, { p: pts, c: true, r: 1e9 }]], { white: 9 });
  const dots = [[34, 56, 6], [208, 190, 7], [204, 46, 4], [36, 192, 4]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r + 3}" fill="#fff"/><circle cx="${x}" cy="${y}" r="${r}" fill="${bg}" stroke="#1c1941" stroke-width="2"/>`).join('');
  const word = paint(t.d, { fill: fg, ink: '#1c1941', inkW: fg === '#ffffff' ? 5 : 0, white: 0 });
  const layers = [g('bl', blot + dots), g('tx', word)];
  const css = K('bl', '0%,100%{transform:scale(.97)}50%{transform:scale(1.03)}') + A('bl', '$bl 1.8s ease-in-out infinite', [120, 120]) + K('tx', '0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}') + A('tx', '$tx 1.8s ease-in-out infinite', [120, 120]);
  return { layers, css };
}
// MAIN NERVEUSE : écriture à la main nerveuse, soulignée en zigzag, qui tremble
export function sel(text, i, o = {}) {
  const C = o.col || ['#1c1941', '#be123c', '#1d4ed8'][i % 3];
  const t = T(text, 'salt', o.size || 40, { maxW: 176, cy: 112 }); const b = t.box;
  const word = paint(t.d, { fill: C, inkW: 0, white: 10 });
  const y = clamp(b.y1 + 14, 130, 204); const zz = []; for (let x = b.x0, k = 0; x <= b.x1; x += 14, k++) zz.push([x, y + (k % 2 ? -5 : 5)]);
  const layers = [g('tx', word), drawn(zz, 'zz', { raw: true, w: 4, c: o.under || '#ef4444' })];
  const css = K('tx', '0%,100%{transform:translate(0px,0px)}25%{transform:translate(-1.5px,1px)}50%{transform:translate(1px,-1px)}75%{transform:translate(1.5px,1px)}') + A('tx', '$tx .3s steps(2) infinite', null)
    + K('zz', '0%{stroke-dashoffset:100}35%,90%{stroke-dashoffset:0;opacity:1}100%{opacity:0;stroke-dashoffset:0}') + `.$zz{animation:$zz 2.2s ease-out infinite}`;
  return { layers, css };
}
// FLAMMES AU PINCEAU : mot au marqueur posé sur des flammes qui dansent
export function flammes(text, i, o = {}) {
  const font = o.font || ['marker', 'knew', 'sedg'][i % 3];
  const t = T(text, font, o.size || 58, { up: font !== 'sedg', maxW: 168, cy: 146 }); const b = t.box; const rnd = prng(hash(text) + 21 * i);
  const fl = Array.from({ length: 6 }, (_, k) => { const x = b.x0 + 8 + ((b.w - 16) * k) / 5; const h = Math.min(34 + rnd() * 24, b.y0 - 30); return { x: f1(x), y: f1(b.y0 + 8), h }; });
  const flames = fl.map((q, k) => g('f' + k, brush([[q.x - 9, q.y], [q.x - 6, q.y - q.h * 0.4], [q.x + 3, q.y - q.h * 0.7], [q.x - 2, q.y - q.h], [q.x + 9, q.y - q.h * 0.55], [q.x + 8, q.y]], { w: 15, c: ['#f97316', '#ef4444', '#facc15'][k % 3], a: 0.55, b: 0.2, wob: 0.18, white: 6 })));
  const word = paint(t.d, { fill: '#fff7ad', ink: '#7f1d1d', inkW: 7, white: 10, sh: [3, 4] });
  const layers = [...flames, g('tx', word)];
  const css = K('fl', '0%,100%{transform:scaleY(.82) skewX(-4deg)}50%{transform:scaleY(1.06) skewX(4deg)}') + fl.map((q, k) => A('f' + k, `$fl ${f1(0.7 + (k % 3) * 0.17)}s ease-in-out ${f1(-k * 0.13)}s infinite`, [q.x, q.y])).join('')
    + K('tx', '0%,100%{transform:translateY(0px)}50%{transform:translateY(-2px)}') + A('tx', '$tx .9s ease-in-out infinite', null);
  return { layers, css };
}
// GIVRE AU CRAYON : mot bleu glacier, stalactites et flocons griffonnés, qui grelotte
export function givre(text, i, o = {}) {
  const font = o.font || ['gochi', 'cbrush', 'marker'][i % 3];
  const t = T(text, font, o.size || 54, { maxW: 166, cy: 116 }); const b = t.box; const rnd = prng(hash(text) + 23 * i);
  const word = paint(t.d, { fill: '#38bdf8', ink: '#0c4a6e', inkW: 5, white: 10 });
  const icX = Array.from({ length: 6 }, (_, k) => f1(b.x0 + 6 + ((b.w - 12) * k) / 5)); const iy = Math.min(b.y1 + 2, 190);
  const ics = icX.map((x, k) => { const h = 12 + rnd() * 14; const d = `M${f1(x - 5)} ${f1(iy)}L${x} ${f1(iy + h)}L${f1(x + 5)} ${f1(iy)}`; return g('i' + k, `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><path d="${d}" fill="#e0f2fe" stroke="#0c4a6e" stroke-width="2.4" stroke-linejoin="round"/>`); });
  const fl = [[38, 48], [204, 44], [208, 196], [32, 194]].map(([x, y], k) => { const r = 9; const arm = (a) => { const c = Math.cos(a), s = Math.sin(a); return brush([[x - c * r, y - s * r], [x + c * r, y + s * r]], { raw: true, w: 3.4, c: '#0ea5e9', white: 5, a: 0.6, b: 0.6, wob: 0.2 }); }; return g('f' + k, arm(0) + arm(1.05) + arm(2.1)); });
  const layers = [...ics, g('tx', word), ...fl];
  const css = K('ic', '0%,100%{transform:scaleY(.5)}50%{transform:scaleY(1)}') + ics.map((_, k) => A('i' + k, `$ic ${f1(2 + (k % 3) * 0.4)}s ease-in-out infinite`, [icX[k], iy])).join('')
    + K('fl', '0%,100%{transform:scale(.7);opacity:.5}50%{transform:scale(1.05);opacity:1}') + fl.map((_, k) => A('f' + k, `$fl 1.6s ease-in-out ${f1(-k * 0.4)}s infinite`, [[38, 48], [204, 44], [208, 196], [32, 194]][k])).join('')
    + K('tx', '0%,100%{transform:translate(0px,0px)}20%{transform:translate(-2px,0px)}40%{transform:translate(2px,0px)}60%{transform:translate(-1px,0px)}80%{transform:translate(1px,0px)}') + A('tx', '$tx .25s linear infinite', null);
  return { layers, css };
}

export const SKINS = { laser, laserCut, chaleur, glace, bonhomme, bd, tampon, glitch, tag, calli, griffon, papier, peinture, sel, flammes, givre };
export const MODE = { laser: 'net', laserCut: 'net', chaleur: 'net', glace: 'net', bonhomme: 'net', bd: 'net', tampon: 'net', glitch: 'net', tag: 'main', calli: 'main', griffon: 'main', papier: 'main', peinture: 'main', sel: 'main', flammes: 'main', givre: 'main' };
export const SKIN_NAMES = { laser: 'Laser', laserCut: 'Laser qui tranche', chaleur: 'Forte chaleur', glace: 'Glace', bonhomme: 'Bonhomme de neige', bd: 'Explosion BD', tampon: 'Tampon', glitch: 'Glitch fantôme', tag: 'Tag à la bombe', calli: 'Plume', griffon: 'Feutre entouré', papier: 'Papier scotché', peinture: 'Éclaboussure', sel: 'Main nerveuse', flammes: 'Flammes au pinceau', givre: 'Givre au crayon' };
