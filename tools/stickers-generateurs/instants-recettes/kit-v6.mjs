// Kit « Instants nets » : tout est vectoriel, sans filtre ni feuille de style.
// Le texte est converti en tracés (opentype.js) pour rester net à toute taille.
import ot from 'opentype.js';
import fs from 'fs';

const dir = new URL('.', import.meta.url).pathname;
const load = (n) => { const b = fs.readFileSync(dir + 'fonts/' + n + '.ttf'); return ot.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
export const F = {
  fredoka: load('fredoka'), baloo: load('baloo'), pacifico: load('pacifico'), caveat: load('caveat'), bebas: load('bebas'),
  orbitron: load('orbitron'), mono: load('mono'), type: load('mono2'), cap: load('cap2'), pop: load('cap3'), anton: load('anton'),
  tilt: load('tilt'), serif: load('serif'), bungee: load('bungee'), lalezar: load('Lalezar'),
};
export const INK = '#1c1941';
export const GREY = '#5b5880';
export const PAL = [
  { a: '#7c3aed', b: '#ec4899', deep: '#4c1d95', soft: '#f3e8ff' },
  { a: '#2563eb', b: '#22d3ee', deep: '#1e3a8a', soft: '#dbeafe' },
  { a: '#f97316', b: '#fbbf24', deep: '#9a3412', soft: '#ffedd5' },
  { a: '#059669', b: '#34d399', deep: '#064e3b', soft: '#d1fae5' },
  { a: '#e11d48', b: '#fb923c', deep: '#881337', soft: '#ffe4e6' },
  { a: '#4338ca', b: '#0ea5e9', deep: '#1e1b4b', soft: '#e0e7ff' },
  { a: '#db2777', b: '#f59e0b', deep: '#831843', soft: '#fce7f3' },
  { a: '#0d9488', b: '#84cc16', deep: '#134e4a', soft: '#ccfbf1' },
];
export const NEON = ['#f0abfc', '#67e8f9', '#fde047', '#86efac', '#fda4af', '#93c5fd', '#fdba74', '#bef264'];
export const SKY = {
  jour: { sky: ['#38bdf8', '#e0f2fe'], hills: ['#86efac', '#4ade80', '#16a34a'], orb: '#fde047', ink: '#fff' },
  aube: { sky: ['#fb7185', '#fde68a'], hills: ['#f9a8d4', '#ec4899', '#9d174d'], orb: '#fff7ed', ink: '#fff' },
  soir: { sky: ['#5b21b6', '#fb923c'], hills: ['#9333ea', '#6b21a8', '#3b0764'], orb: '#fde68a', ink: '#fff' },
  nuit: { sky: ['#0b1026', '#3730a3'], hills: ['#312e81', '#1e1b4b', '#0b1026'], orb: '#fef9c3', ink: '#fff' },
  pluie: { sky: ['#475569', '#cbd5e1'], hills: ['#64748b', '#475569', '#1e293b'], orb: '#e2e8f0', ink: '#fff' },
  neige: { sky: ['#7dd3fc', '#f0f9ff'], hills: ['#e0f2fe', '#f1f5f9', '#ffffff'], orb: '#ffffff', ink: '#fff' },
  mer: { sky: ['#0ea5e9', '#fef3c7'], hills: ['#7dd3fc', '#0ea5e9', '#0369a1'], orb: '#fde047', ink: '#fff' },
  montagne: { sky: ['#60a5fa', '#eff6ff'], hills: ['#94a3b8', '#64748b', '#334155'], orb: '#fde68a', ink: '#fff' },
  foret: { sky: ['#34d399', '#ecfccb'], hills: ['#86efac', '#22c55e', '#166534'], orb: '#fef08a', ink: '#fff' },
  desert: { sky: ['#f97316', '#fef3c7'], hills: ['#fcd34d', '#f59e0b', '#b45309'], orb: '#fff7ed', ink: '#fff' },
};

const r2 = (n) => Math.round(n * 100) / 100;
// Sérialisation maison des tracés de glyphes (celle d'opentype.js rend parfois NaN).
function pd(path, big) {
  const r2 = big ? (n) => Math.round(n * 10) / 10 : (n) => Math.round(n * 100) / 100; let d = '';
  for (const c of path.commands) {
    if (c.type === 'M') d += `M${r2(c.x)} ${r2(c.y)}`; else if (c.type === 'L') d += `L${r2(c.x)} ${r2(c.y)}`;
    else if (c.type === 'Q') d += `Q${r2(c.x1)} ${r2(c.y1)} ${r2(c.x)} ${r2(c.y)}`; else if (c.type === 'C') d += `C${r2(c.x1)} ${r2(c.y1)} ${r2(c.x2)} ${r2(c.y2)} ${r2(c.x)} ${r2(c.y)}`; else if (c.type === 'Z') d += 'Z';
  }
  return d;
}
// Les mots dessinés dans la langue du lecteur : V6_LANG=<langue> remplace chaque mot français connu de mots.json avant de le tracer.
// Une écriture que la police choisie ne porte pas passe à une police qui la porte (arabe : Lalezar).
const LANG = process.env.V6_LANG || 'fr';
// mots.json porte le calendrier ; chaque pack qui écrit des mots ajoute les siens dans mots-<pack>.json, de la même forme.
const MOTS = LANG === 'fr' ? {} : Object.assign({}, ...fs.readdirSync(dir).filter((n) => /^mots(-[a-z0-9-]+)?\.json$/.test(n)).sort().map((n) => JSON.parse(fs.readFileSync(dir + n, 'utf8'))));
const tr = (str) => { const w = MOTS[String(str)]; if (!w) return String(str); if (!w[LANG]) throw new Error(`mot « ${str} » sans ${LANG}`); return w[LANG]; };
const ARABIC = /[\u0600-\u06FF\uFB50-\uFEFF]/;
const fk = (font, str) => (ARABIC.test(String(str)) ? 'lalezar' : font);
const capH = (f) => ((f.tables.os2 && f.tables.os2.sCapHeight) || 700) / f.unitsPerEm;
const SUB = { '→': '>', '·': '-', '★': '*', '’': "'", '−': '-', '–': '-', '›': '>', 'ᵉ': 'e' };
function clean(f, str) {
  return [...String(str)].map((c) => { if (c === ' ' || f.charToGlyph(c).index) return c; const s = SUB[c]; if (s && f.charToGlyph(s).index) return s; if (LANG !== 'fr' && /\p{L}/u.test(c)) throw new Error(`la police ne porte pas « ${c} » de « ${str} » (${LANG})`); return ''; }).join('');
}
// Mise en place glyphe par glyphe : le crénage de certaines polices rend NaN, on le garde seulement s'il est fini.
function layout(f, str, s, ls) {
  const gl = f.stringToGlyphs(str); const k = s / f.unitsPerEm; let x = 0; const pos = [];
  gl.forEach((g, i) => { pos.push(x); x += (g.advanceWidth || 0) * k + ls * s; if (i < gl.length - 1) { let kv = 0; try { kv = f.getKerningValue(g, gl[i + 1]); } catch (e) { kv = 0; } if (Number.isFinite(kv)) x += kv * k; } });
  return { gl, pos, w: x - ls * s };
}
export const width = (str0, font0, size) => { const str = tr(str0); const font = fk(font0, str); return layout(F[font], clean(F[font], str), size, 0).w; };
// Une ligne de texte en tracé, centrée verticalement sur la hauteur de capitale.
// Chaque ligne tracée laisse sa recette : c'est elle qui permet de RETRACER la donnée d'un Instant sur l'appareil du lecteur (moteurs/).
export const TEXT_LOG = [];
export function text(str, font0, size, o = {}) {
  const src = String(str); str = tr(str); const font = fk(font0, str); const f = F[font]; str = clean(f, str); const ls = o.ls || 0;
  if (!str) return { d: '', w: 0, s: size };
  let s = size; let L = layout(f, str, s, ls);
  if (o.maxW && L.w > o.maxW) { s = (s * o.maxW) / L.w; L = layout(f, str, s, ls); }
  const x = o.x ?? 120; const x0 = o.anchor === 'start' ? x : o.anchor === 'end' ? x - L.w : x - L.w / 2;
  const base = (o.cy ?? 120) + (capH(f) * s) / 2;
  let d = ''; L.gl.forEach((g, i) => { d += pd(g.getPath(x0 + L.pos[i], base, s), s >= 22); });
  TEXT_LOG.push({ str: src, font: font0, size, x, cy: o.cy ?? 120, ...(o.maxW ? { maxW: o.maxW } : {}), ...(ls ? { ls } : {}), ...(o.anchor ? { anchor: o.anchor } : {}), ...(o.fit ? { fit: Math.round(L.w * 10) / 10 } : {}), d });
  return { d, w: L.w, s, x0 };
}
// Une ou deux lignes : on coupe au meilleur endroit plutôt que de trop réduire.
const lineLog = (src, font0, size, o, d) => TEXT_LOG.push({ kind: 'lignes', str: src, font: font0, size, x: o.x ?? 120, cy: o.cy ?? 120, ...(o.maxW ? { maxW: o.maxW } : {}), ...(o.ls ? { ls: o.ls } : {}), ...(o.anchor ? { anchor: o.anchor } : {}), ...(o.min === undefined ? {} : { min: o.min }), ...(o.two === undefined ? {} : { two: o.two }), ...(o.lh === undefined ? {} : { lh: o.lh }), d });
export function lines(str, font0, size, o = {}) {
  const src = String(str); str = tr(str); const font = fk(font0, str); const f = F[font]; str = clean(f, str); const one = text(str, font, size, o); const words = str.split(' ');
  if (one.s >= size * (o.min ?? 0.72) || words.length < 2) { lineLog(src, font0, size, o, one.d); return one; }
  let best = null;
  for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(' '), b = words.slice(i).join(' '); const m = Math.max(layout(f, a, size, 0).w, layout(f, b, size, 0).w); if (!best || m < best.m) best = { a, b, m }; }
  const s2 = Math.min(size * (o.two ?? 0.8), (size * o.maxW) / best.m); const gap = s2 * (o.lh ?? 1.0); const cy = o.cy ?? 120;
  const A = text(best.a, font, s2, { ...o, cy: cy - gap / 2 }), B = text(best.b, font, s2, { ...o, cy: cy + gap / 2 });
  lineLog(src, font0, size, o, A.d + B.d);
  return { d: A.d + B.d, w: Math.max(A.w, B.w), s: s2, two: true };
}
export const tp = (str, font, size, o, fill, extra = '') => { if (str === undefined || str === null || str === '') return ''; const t = (o && o.wrap ? lines : text)(str, font, size, o); return t.d ? `<path d="${t.d}" fill="${fill}"${extra ? ' ' + extra : ''}/>` : ''; };
// Texte posé sur un cercle (tampons, écussons).
export function arcText(str, font0, size, o = {}) {
  const src = String(str); str = tr(str); const font = fk(font0, str); const f = F[font]; str = clean(f, str); if (!str) return '';
  const cx = o.cx ?? 120, cy = o.cy ?? 120, r = o.r, ls = o.ls ?? 0.1; const glyphs = f.stringToGlyphs(str);
  const total0 = glyphs.reduce((a, g) => a + (g.advanceWidth / f.unitsPerEm) * size + ls * size, 0) - ls * size;
  const maxLen = (r * (o.max ?? 150) * Math.PI) / 180; const k = total0 > maxLen ? maxLen / total0 : 1; const s = size * k; const total = total0 * k;
  let pos = -total / 2; let d = '';
  glyphs.forEach((g) => {
    const gw = (g.advanceWidth / f.unitsPerEm) * s; const mid = pos + gw / 2; const deg = (mid / r) * (180 / Math.PI);
    const gd = pd(g.getPath(-gw / 2, 0, s));
    if (gd) d += o.bottom ? `<path d="${gd}" transform="rotate(${r2(-deg)} ${cx} ${cy}) translate(${cx} ${r2(cy + r + capH(f) * s)})"/>` : `<path d="${gd}" transform="rotate(${r2(deg)} ${cx} ${cy}) translate(${cx} ${r2(cy - r)})"/>`;
    pos += gw + ls * s;
  });
  TEXT_LOG.push({ kind: 'arc', str: src, font: font0, size, cx, cy, r, ls, ...(o.max === undefined ? {} : { max: o.max }), ...(o.bottom ? { bottom: true } : {}), g: d });
  return `<g fill="${o.fill || INK}">${d}</g>`;
}
// Pictogrammes Phosphor (licence MIT), recolorés.
const icache = {};
function iconInner(name, weight) {
  const key = name + '|' + weight;
  if (!(key in icache)) {
    const p = `${dir}node_modules/@phosphor-icons/core/assets/${weight}/${name}${weight === 'regular' ? '' : '-' + weight}.svg`;
    if (!fs.existsSync(p)) { console.warn('icône absente :', name); icache[key] = iconInner('sparkle', weight); } else icache[key] = fs.readFileSync(p, 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect width="256" height="256" fill="none"\/>/g, '');
  }
  return icache[key];
}
export const icon = (name, cx, cy, size, color, weight = 'fill') => (name ? `<g transform="translate(${r2(cx - size / 2)} ${r2(cy - size / 2)}) scale(${r2(size / 256)})" fill="${color}">${iconInner(name, weight)}</g>` : '');
export const iconSil = (name, cx, cy, size) => (name ? `<g transform="translate(${r2(cx - size / 2)} ${r2(cy - size / 2)}) scale(${r2(size / 256)})" stroke-width="${r2(13 / (size / 256))}">${iconInner(name, 'fill')}</g>` : '');

export const pt = (cx, cy, r, deg) => [r2(cx + r * Math.cos((deg * Math.PI) / 180)), r2(cy + r * Math.sin((deg * Math.PI) / 180))];
export function arc(cx, cy, r, a0, a1) { const [x0, y0] = pt(cx, cy, r, a0), [x1, y1] = pt(cx, cy, r, a1); return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`; }
export function rnd(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
export const hash = (str) => [...String(str)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
// Forme organique fermée (Catmull-Rom vers Bézier).
export function blob(seed, cx, cy, r, n = 9, jit = 0.14) {
  const rr = rnd(seed); const P = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; const q = r * (1 + (rr() - 0.5) * 2 * jit); P.push([cx + q * Math.cos(a), cy + q * Math.sin(a) * 0.92]); }
  let d = `M${r2(P[0][0])} ${r2(P[0][1])}`;
  for (let i = 0; i < n; i++) { const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n]; d += `C${r2(p1[0] + (p2[0] - p0[0]) / 6)} ${r2(p1[1] + (p2[1] - p0[1]) / 6)} ${r2(p2[0] - (p3[0] - p1[0]) / 6)} ${r2(p2[1] - (p3[1] - p1[1]) / 6)} ${r2(p2[0])} ${r2(p2[1])}`; }
  return d + 'Z';
}
export function star4(cx, cy, r) { const q = r * 0.28; return `M${cx} ${cy - r}Q${cx + q} ${cy - q} ${cx + r} ${cy}Q${cx + q} ${cy + q} ${cx} ${cy + r}Q${cx - q} ${cy + q} ${cx - r} ${cy}Q${cx - q} ${cy - q} ${cx} ${cy - r}Z`; }

// Découpe « sticker » : ombre nette, liseré blanc, puis le dessin. Aucun filtre.
export function sticker({ sil, art, rot = 0 }) {
  const R = (s) => (rot ? `<g transform="rotate(${rot} 120 120)">${s}</g>` : s);
  return `<g transform="translate(0 5)" opacity=".15">${R(`<g fill="${INK}" stroke="${INK}" stroke-width="13" stroke-linejoin="round" stroke-linecap="round">${sil}</g>`)}</g>` + R(`<g fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round" stroke-linecap="round">${sil}</g>${art}`);
}
// Définitions partagées par toute une planche.
export function defs() {
  let s = '';
  PAL.forEach((p, i) => { s += `<linearGradient id="gA${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/></linearGradient><linearGradient id="gH${i}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/></linearGradient>`; });
  Object.keys(SKY).forEach((k) => { s += `<linearGradient id="gS_${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${SKY[k].sky[0]}"/><stop offset="1" stop-color="${SKY[k].sky[1]}"/></linearGradient>`; });
  s += '<linearGradient id="gHolo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a5f3fc"/><stop offset=".28" stop-color="#c4b5fd"/><stop offset=".55" stop-color="#f9a8d4"/><stop offset=".8" stop-color="#fde68a"/><stop offset="1" stop-color="#a7f3d0"/></linearGradient>';
  s += '<linearGradient id="gGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset=".5" stop-color="#f59e0b"/><stop offset="1" stop-color="#fcd34d"/></linearGradient>';
  s += '<linearGradient id="gNight" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#241457"/><stop offset="1" stop-color="#0b0a24"/></linearGradient>';
  s += '<linearGradient id="gRed" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ef4444"/><stop offset="1" stop-color="#fb7185"/></linearGradient><linearGradient id="gAmber" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f59e0b"/><stop offset="1" stop-color="#fde047"/></linearGradient><linearGradient id="gGreen" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22c55e"/><stop offset="1" stop-color="#a3e635"/></linearGradient>';
  s += '<clipPath id="cDisc"><circle cx="120" cy="112" r="90"/></clipPath><clipPath id="cMap"><rect x="26" y="26" width="188" height="188" rx="34"/></clipPath><clipPath id="cPhoto"><rect x="54" y="34" width="132" height="124" rx="3"/></clipPath>';
  return `<defs>${s}</defs>`;
}
