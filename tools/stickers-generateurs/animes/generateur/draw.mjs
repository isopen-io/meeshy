// Moteur de dessin : un objet est une liste de parties [couleur, forme, options].
// Une forme est une suite de points ; chaque « manière » décide comment la tracer.
export const INK = '#1c1941';
export const COL = { red: '#ef4444', crimson: '#be123c', orange: '#f97316', amber: '#f59e0b', yellow: '#fbbf24', gold: '#facc15', lime: '#84cc16', green: '#22c55e', forest: '#15803d', teal: '#14b8a6', sky: '#7dd3fc', azure: '#38bdf8', blue: '#3b82f6', navy: '#1e3a8a', violet: '#8b5cf6', purple: '#6d28d9', pink: '#ec4899', rose: '#fda4af', brown: '#92400e', wood: '#b45309', tan: '#d6a36b', cream: '#fef3c7', white: '#ffffff', snow: '#f1f5f9', mist: '#dbeafe', silver: '#cbd5e1', grey: '#94a3b8', steel: '#64748b', slate: '#475569', coal: '#1e293b', dark: '#1c1941' };
export const hex = (c) => COL[c] || c;
const rgb = (h) => { h = hex(h).replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const toHex = (a) => '#' + a.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const A = rgb(a), B = rgb(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)); };
export const hsl = (c) => { const [r, g, b] = rgb(c).map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const l = (mx + mn) / 2; if (mx === mn) return [0, 0, l]; const d = mx - mn; const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h / 6, s, l]; };
export const fromHsl = (h, s, l) => { const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q; const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return toHex([f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => v * 255)); };
export const chroma = (c) => { const [r, g, b] = rgb(c).map((v) => v / 255); return Math.max(r, g, b) - Math.min(r, g, b); };
export const pastel = (c) => mix(c, '#ffffff', 0.6);
export const muted = (c) => mix(c, '#e9dfcd', 0.2);
export const neonOf = (c) => { const [h, s, l] = hsl(c); return chroma(c) < 0.2 ? (l < 0.45 ? '#a5b4fc' : '#f5f3ff') : fromHsl(h, 1, 0.66); };
export const chalkOf = (c) => { const [h, s, l] = hsl(c); return chroma(c) < 0.2 || l < 0.24 ? '#f4f6ef' : fromHsl(h, 0.8, 0.8); };
export const vivid = (c) => { const [h, s, l] = hsl(c); return chroma(c) < 0.2 ? hex(c) : fromHsl(h, Math.min(1, s * 1.2), Math.max(0.42, Math.min(0.62, l))); };
export function prng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
export const hash = (str) => [...String(str)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const rad = (d) => (d * Math.PI) / 180;

// ---------------------------------------------------------------- formes
const S = (p, c, r) => ({ p, c, r });
export const ell = (cx, cy, rx, ry = rx, rot = 0) => { const n = Math.max(10, Math.round((rx + ry) * 0.32)); const a = rad(rot); return Object.assign(S(Array.from({ length: n }, (_, i) => { const t = (i / n) * 2 * Math.PI; const x = rx * Math.cos(t), y = ry * Math.sin(t); return [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]; }), true, 1e9), { e: [cx, cy, rx, ry, rot] }); };
export const rect = (x, y, w, h, r = 5) => S([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, Math.min(r, w / 2, h / 2));
export const poly = (...p) => { const r = typeof p[p.length - 1] === 'number' ? p.pop() : 2; return S(p, true, r); };
export const blob = (...p) => S(p, true, 1e9);
export const line = (...p) => { const r = typeof p[p.length - 1] === 'number' ? p.pop() : 2; return S(p, false, r); };
export const curve = (...p) => S(p, false, 1e9);
export const arcPts = (cx, cy, rx, ry, a0, a1, n) => { n = n || Math.max(4, Math.round((Math.abs(a1 - a0) / 360) * (rx + ry) * 0.34)); return Array.from({ length: n + 1 }, (_, i) => { const t = rad(a0 + ((a1 - a0) * i) / n); return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; }); };
export const arc = (cx, cy, r, a0, a1) => S(arcPts(cx, cy, r, r, a0, a1), false, 1e9);
export const earc = (cx, cy, rx, ry, a0, a1) => S(arcPts(cx, cy, rx, ry, a0, a1), false, 1e9);
export const dome = (cx, cy, rx, ry, a0 = 180, a1 = 360) => S(arcPts(cx, cy, rx, ry, a0, a1), true, 3);
export const star = (cx, cy, R, r = R * 0.45, n = 5, rot = -90) => S(Array.from({ length: n * 2 }, (_, i) => { const t = rad(rot + (i * 180) / n); const q = i % 2 ? r : R; return [cx + q * Math.cos(t), cy + q * Math.sin(t)]; }), true, 1.5);
export const heart = (cx, cy, s) => S([[0, 0.95], [-0.62, 0.3], [-0.98, -0.2], [-0.8, -0.72], [-0.38, -0.9], [0, -0.52], [0.38, -0.9], [0.8, -0.72], [0.98, -0.2], [0.62, 0.3]].map(([x, y]) => [cx + x * s, cy + y * s]), true, 1e9);
export const drop = (cx, cy, s) => S([[0, -1.3], [0.55, -0.2], [0.72, 0.45], [0.42, 0.95], [0, 1.08], [-0.42, 0.95], [-0.72, 0.45], [-0.55, -0.2]].map(([x, y]) => [cx + x * s, cy + y * s]), true, 1e9);
export const wave = (x0, x1, y, amp, len, ph = 0) => { const n = Math.max(4, Math.round((x1 - x0) / (len / 4))); return Array.from({ length: n + 1 }, (_, i) => { const x = x0 + ((x1 - x0) * i) / n; return [x, y + amp * Math.sin(((x - x0) / len) * 2 * Math.PI + ph)]; }); };
export const crescent = (cx, cy, R, d, r2, rot = 0) => { const phi = (Math.acos((d * d + R * R - r2 * r2) / (2 * d * R)) * 180) / Math.PI; const psi = (Math.acos((d * d + r2 * r2 - R * R) / (2 * d * r2)) * 180) / Math.PI; const pts = arcPts(0, 0, R, R, phi, 360 - phi, 18).concat(arcPts(d, 0, r2, r2, 360 - psi, psi, 14).slice(1, -1)); const a = rad(rot); return S(pts.map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]), true, 1e9); };
// transformation d'une forme ou d'une liste de parties
const tf = (o) => { const { dx = 0, dy = 0, k = 1, rot = 0, cx = 100, cy = 100, flip = false } = o; const a = rad(rot); return ([x, y]) => { let X = (x - cx) * k * (flip ? -1 : 1), Y = (y - cy) * k; return [cx + dx + X * Math.cos(a) - Y * Math.sin(a), cy + dy + X * Math.sin(a) + Y * Math.cos(a)]; }; };
export const tsh = (sh, o) => { const f = tf(o); const out = { p: sh.p.map(f), c: sh.c, r: sh.r > 1e6 ? sh.r : sh.r * (o.k || 1) }; if (sh.e) { const [x, y] = f([sh.e[0], sh.e[1]]); out.e = [x, y, sh.e[2] * (o.k || 1), sh.e[3] * (o.k || 1), (o.flip ? -sh.e[4] : sh.e[4]) + (o.rot || 0)]; } return out; };
export const G = (parts, o) => parts.map(([c, sh, opt]) => [c, tsh(sh, o), opt && opt.w ? { ...opt, w: opt.w * (o.k || 1) } : opt]);

// ---------------------------------------------------------------- tracé
const f1 = (n) => Math.round(n * 10) / 10;
const P = ([x, y]) => f1(x) + ' ' + f1(y);
function subdiv(p, closed, step = 15) { const out = []; const n = p.length; for (let i = 0; i < n; i++) { const a = p[i]; out.push(a); if (!closed && i === n - 1) break; const b = p[(i + 1) % n]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const k = Math.floor(L / step); for (let j = 1; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]); } return out; }
function wob(p, amp, seed) { if (!amp) return p; const R = prng(seed); const q = [R(), R(), R(), R()].map((v) => v * 6.283); let t = 0; return p.map(([x, y], i) => { if (i) t += Math.hypot(x - p[i - 1][0], y - p[i - 1][1]); return [x + (amp * (Math.sin(t / 19 + q[0]) + 0.6 * Math.sin(t / 7.3 + q[1]))) / 1.3, y + (amp * (Math.sin(t / 17 + q[2]) + 0.6 * Math.sin(t / 6.1 + q[3]))) / 1.3]; }); }
function cut(A, V, B, r) { const da = Math.hypot(A[0] - V[0], A[1] - V[1]) || 1, db = Math.hypot(B[0] - V[0], B[1] - V[1]) || 1; const ta = Math.min(r, da / 2) / da, tb = Math.min(r, db / 2) / db; return [[V[0] + (A[0] - V[0]) * ta, V[1] + (A[1] - V[1]) * ta], [V[0] + (B[0] - V[0]) * tb, V[1] + (B[1] - V[1]) * tb]]; }
export const ARCS = { on: false };
export function pathOf(sh, amp = 0, seed = 1, rOver) {
  let p = sh.p; const r = rOver === undefined ? sh.r : rOver;
  if (!amp && sh.e && ARCS.on) { const [cx, cy, rx, ry, rot] = sh.e; const t = rad(rot), ux = rx * Math.cos(t), uy = rx * Math.sin(t); const A = `A${f1(rx)} ${f1(ry)} ${f1(rot)} 1 0 `; return 'M' + P([cx - ux, cy - uy]) + A + P([cx + ux, cy + uy]) + A + P([cx - ux, cy - uy]) + 'Z'; }
  if (amp) p = wob(sh.r > 1e6 ? p : subdiv(p, sh.c), amp, seed);
  const n = p.length; if (n < 2) return '';
  if (!sh.c) { let d = 'M' + P(p[0]); for (let i = 1; i < n - 1; i++) { const [a, b] = cut(p[i - 1], p[i], p[i + 1], r); d += 'L' + P(a) + 'Q' + P(p[i]) + ' ' + P(b); } return d + 'L' + P(p[n - 1]); }
  let d = ''; for (let i = 0; i < n; i++) { const [a, b] = cut(p[(i - 1 + n) % n], p[i], p[(i + 1) % n], r); d += (i ? 'L' : 'M') + P(a) + 'Q' + P(p[i]) + ' ' + P(b); } return d + 'Z';
}
const norm = (parts) => parts.map(([c, sh, o = {}]) => ({ col: hex(c), sh, w: o.w || (sh.c ? 0 : 5), fill: sh.c && !o.w, op: o.op === undefined ? 1 : o.op, keep: o.keep }));
const bbox = (ps) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; ps.forEach((q) => q.sh.p.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); })); return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; };
const RJ = 'stroke-linejoin="round" stroke-linecap="round"';
const opa = (q) => (q.op < 1 ? ` opacity="${q.op}"` : '');
// silhouette commune : sert à la découpe blanche, à l'ombre et au contour noir
function silUse(ps, ds, extra, color, more = '') { return `<g fill="${color}" stroke="${color}" stroke-width="${extra}" ${RJ}${more}>` + ps.map((q, i) => (q.op < 1 ? '' : q.fill ? `<path d="${ds[i]}"/>` : `<path d="${ds[i]}" fill="none" stroke-width="${f1(q.w + extra)}"/>`)).join('') + '</g>'; }
const cutout = (ps, ds, extra = 12) => silUse(ps, ds, extra, INK, ' opacity=".16" transform="translate(0 5)"') + silUse(ps, ds, extra, '#ffffff');
const place = (inner, rot = 0, k = 1, cy = 120) => `<g transform="translate(120 ${cy}) rotate(${rot}) scale(${k}) translate(-100 -100)">${inner}</g>`;
// groupes : des parties pleines voisines de même couleur fusionnent (contour commun)
function groups(ps) { const out = []; ps.forEach((q, i) => { const last = out[out.length - 1]; if (last && q.fill && q.op === 1 && last.fill && last.col === q.col) last.idx.push(i); else out.push({ fill: q.fill && q.op === 1, col: q.col, idx: [i] }); }); return out; }
function outlined(ps, ds, { S, F, sw, one = false, thick = (q) => q.w, strokeAttr = '', skipOverlay = false, tube = true, lineCol = (q) => q.col, lineW = (q) => q.w }) {
  let s = '';
  groups(ps).forEach((g) => {
    if (g.fill && one && g.idx.length === 1) { const i = g.idx[0]; s += `<path d="${ds[i]}" fill="${F(ps[i])}" stroke="${S(ps[i])}" stroke-width="${sw * 2}" paint-order="stroke" stroke-linejoin="round"/>`; return; }
    if (g.fill) { s += g.idx.map((i) => `<path d="${ds[i]}" fill="none" stroke="${S(ps[i])}" stroke-width="${sw * 2}" ${RJ}${strokeAttr}/>`).join(''); s += g.idx.map((i) => `<path d="${ds[i]}" fill="${F(ps[i])}"/>`).join(''); return; }
    const i = g.idx[0]; const q = ps[i];
    if (q.fill) { if (!skipOverlay) s += `<path d="${ds[i]}" fill="${F(q)}"${opa(q)}/>`; return; }
    if (q.op < 1 && skipOverlay) return;
    if (tube && q.w >= 6) s += `<path d="${ds[i]}" fill="none" stroke="${S(q)}" stroke-width="${f1(q.w + sw * 2)}" ${RJ}${strokeAttr}/>`;
    s += `<path d="${ds[i]}" fill="none" stroke="${lineCol(q)}" stroke-width="${f1(lineW(q))}" ${RJ}${opa(q)}/>`;
  });
  return s;
}

// ---------------------------------------------------------------- les manières
export const STYLES = {
  aplat(parts, seed) { const ps = norm(parts); const ds = ps.map((q) => pathOf(q.sh)); const art = ps.map((q, i) => (q.fill ? `<path d="${ds[i]}" fill="${q.col}"${opa(q)}/>` : `<path d="${ds[i]}" fill="none" stroke="${q.col}" stroke-width="${q.w}" ${RJ}${opa(q)}/>`)).join(''); return place(cutout(ps, ds) + art, (prng(seed)() - 0.5) * 6); },
  cartoon(parts, seed, o = {}) { const ps = norm(parts); const ds = ps.map((q, i) => pathOf(q.sh, 0.9, seed + i)); const art = outlined(ps, ds, { S: () => INK, F: (q) => q.col, sw: 2.6 }); return place(cutout(ps, ds, 15) + art, o.rot === undefined ? (prng(seed)() - 0.5) * 5 : o.rot, o.k || 1, o.cy || 120); },
  trait(parts, seed, o = {}) {
    const ps = norm(parts); const ds = ps.map((q, i) => pathOf(q.sh, 1.5, seed + i * 3)); const bb = bbox(ps);
    const main = (ps.find((q) => q.fill && chroma(q.col) > 0.2) || ps[0]).col; const washD = ps.map((q, i) => pathOf(q.sh, 2.2, seed + 99 + i));
    const wash = `<g transform="translate(7 6)" fill="${pastel(main)}" stroke="${pastel(main)}" stroke-width="5" ${RJ}>` + ps.map((q, i) => (q.op < 1 ? '' : q.fill ? `<path d="${washD[i]}"/>` : `<path d="${washD[i]}" fill="none" stroke-width="${f1(q.w + 5)}"/>`)).join('') + '</g>';
    const F = (q) => mix(q.col, '#ffffff', o.ink === 'color' ? 0.4 : 0.72);
    const art = outlined(ps, ds, { S: () => INK, F, sw: 2.1, skipOverlay: true, lineCol: (q) => (q.w >= 6 ? F(q) : INK), lineW: (q) => (q.w >= 6 ? q.w : Math.min(q.w, 3)) });
    return place(silUse(ps, washD, 20, INK, ' opacity=".14" transform="translate(4 9)"') + silUse(ps, washD, 20, '#ffffff', ' transform="translate(3.5 3)"') + wash + art, (prng(seed)() - 0.5) * 6);
  },
  papier(parts, seed) {
    const ps = norm(parts); const ds = ps.map((q, i) => pathOf(q.sh.r > 1e6 ? { ...q.sh, r: 1.2 } : q.sh, 1.1, seed + i * 5, q.sh.c ? 1.2 : undefined)); const flat = ps.map((q) => pathOf(q.sh));
    const art = ps.map((q, i) => { if (q.fill) return (q.op < 1 ? '' : `<path d="${ds[i]}" fill="${INK}" opacity=".22" transform="translate(2.2 3.4)"/>`) + `<path d="${ds[i]}" fill="${muted(q.col)}"${opa(q)}/>`; return `<path d="${ds[i]}" fill="none" stroke="${INK}" stroke-width="${q.w}" opacity=".2" transform="translate(1.6 2.6)" ${RJ}/><path d="${ds[i]}" fill="none" stroke="${muted(q.col)}" stroke-width="${q.w}" ${RJ}${opa(q)}/>`; }).join('');
    return place(cutout(ps, flat, 13) + art, (prng(seed)() - 0.5) * 7);
  },
  bombe(parts, seed) {
    const ps = norm(parts); const ds = ps.map((q) => pathOf(q.sh)); const bb = bbox(ps); const R = prng(seed);
    const main = vivid((ps.find((q) => q.fill && chroma(q.col) > 0.2) || ps[0]).col);
    const solid = ps.filter((q) => q.op === 1 && q.fill);
    const drips = [0.26, 0.55, 0.8].map((t) => { const x = bb.x0 + (bb.x1 - bb.x0) * t; let y = -1e9; solid.forEach((q) => q.sh.p.forEach(([px, py]) => { if (Math.abs(px - x) < 14 && py > y) y = py; })); if (y < -1e8) return null; const len = 10 + R() * 16; return [x, y - 4, len]; }).filter(Boolean);
    const dripD = drips.map(([x, y, len]) => `M${f1(x)} ${f1(y)}V${f1(y + len)}`).join('');
    const spray = Array.from({ length: 30 }, () => { const a = R() * 6.283, rr = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) / 2 + 6 + R() * 20; return `<circle cx="${f1(bb.cx + rr * Math.cos(a))}" cy="${f1(bb.cy + rr * Math.sin(a) * 0.92)}" r="${f1(0.8 + R() * 2.2)}"/>`; }).join('');
    const shine = ps.map((q, i) => { if (!q.fill || q.op < 1) return ''; const b = bbox([q]); if ((b.x1 - b.x0) * (b.y1 - b.y0) < 1500) return ''; const L = 2 * (b.x1 - b.x0 + b.y1 - b.y0) * 0.8; return `<path d="${ds[i]}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-dasharray="${f1(L * 0.17)} ${f1(L)}" stroke-dashoffset="${f1(-L * 0.52)}" opacity=".8" transform="translate(${f1(b.cx)} ${f1(b.cy)}) scale(.86) translate(${f1(-b.cx)} ${f1(-b.cy)})" ${RJ}/>`; }).join('');
    const art = ps.map((q, i) => (q.fill ? `<path d="${ds[i]}" fill="${vivid(q.col)}"${opa(q)}/>` : `<path d="${ds[i]}" fill="none" stroke="${vivid(q.col)}" stroke-width="${q.w}" ${RJ}${opa(q)}/>`)).join('');
    const dripSil = (extra, col) => (dripD ? `<path d="${dripD}" fill="none" stroke="${col}" stroke-width="${6 + extra}" ${RJ}/>` : '');
    return place(`<g fill="${main}" opacity=".75">${spray}</g>` + silUse(ps, ds, 21, INK, ' opacity=".16" transform="translate(0 5)"') + silUse(ps, ds, 21, '#ffffff') + dripSil(12, '#ffffff') + silUse(ps, ds, 9, INK) + dripSil(0, INK) + art + shine, (R() - 0.5) * 9);
  },
  craie(parts, seed) {
    const ps = norm(parts); const ds = ps.map((q, i) => pathOf(q.sh, 1.6, seed + i * 7)); const B = '#1f4a3d';
    const art = outlined(ps, ds, { S: (q) => chalkOf(q.col), F: (q) => mix(B, chalkOf(q.col), 0.2), sw: 1.6, skipOverlay: true, tube: false, strokeAttr: ' stroke-dasharray="23 1.6 41 2.2 13 1.3"', lineCol: (q) => chalkOf(q.col), lineW: (q) => Math.min(q.w, 4.6) });
    const board = `<rect x="14" y="22" width="212" height="196" rx="14"/>`;
    return `<g transform="rotate(${f1((prng(seed)() - 0.5) * 5)} 120 120)"><g fill="${INK}" stroke="${INK}" stroke-width="12" opacity=".16" transform="translate(0 5)">${board}</g><g fill="#fff" stroke="#fff" stroke-width="12">${board}</g><rect x="14" y="22" width="212" height="196" rx="14" fill="${B}" stroke="#a16207" stroke-width="7"/><ellipse cx="86" cy="92" rx="60" ry="30" fill="#fff" opacity=".04"/><ellipse cx="160" cy="166" rx="50" ry="24" fill="#fff" opacity=".035"/><g transform="translate(120 120) scale(.8) translate(-100 -100)">${art}</g></g>`;
  },
  neon(parts, seed) {
    const ps = norm(parts); const ds = ps.map((q) => pathOf(q.sh)); const B = '#161130'; let s = '';
    const tube = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w + 9}" opacity=".14" ${RJ}/><path d="${d}" fill="none" stroke="${c}" stroke-width="${w + 4.4}" opacity=".3" ${RJ}/><path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" ${RJ}/>`;
    groups(ps).forEach((g) => { if (g.fill) { s += g.idx.map((i) => tube(ds[i], neonOf(ps[i].col), 4.8)).join(''); s += g.idx.map((i) => `<path d="${ds[i]}" fill="${mix(B, neonOf(ps[i].col), 0.1)}"/>`).join(''); return; } const q = ps[g.idx[0]]; if (q.op < 1 || q.fill) return; s += tube(ds[g.idx[0]], neonOf(q.col), 2.6); });
    const tile = `<rect x="14" y="22" width="212" height="196" rx="30"/>`;
    return `<g transform="rotate(${f1((prng(seed)() - 0.5) * 5)} 120 120)"><g fill="${INK}" stroke="${INK}" stroke-width="12" opacity=".16" transform="translate(0 5)">${tile}</g><g fill="#fff" stroke="#fff" stroke-width="12">${tile}</g><rect x="14" y="22" width="212" height="196" rx="30" fill="${B}" stroke="#3a3275" stroke-width="2.5"/><g transform="translate(120 120) scale(.8) translate(-100 -100)">${s}</g></g>`;
  },
};
export const STYLE_NAMES = { aplat: 'Aplat', trait: 'Trait d’encre', papier: 'Papier découpé', bombe: 'Bombe', craie: 'Craie', neon: 'Néon', cartoon: 'Dessin animé' };

// met un dessin à l'échelle de sa tuile et le centre
export function fit(parts, size = 170, max = 1.4) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; parts.forEach(([, sh, o]) => { if (o && o.op < 1) return; const pad = o && o.w ? o.w / 2 : 0; sh.p.forEach(([x, y]) => { x0 = Math.min(x0, x - pad); y0 = Math.min(y0, y - pad); x1 = Math.max(x1, x + pad); y1 = Math.max(y1, y + pad); }); }); const k = Math.min(max, size / Math.max(x1 - x0, y1 - y0)); const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; return G(parts, { cx, cy, k, dx: 100 - cx, dy: 100 - cy }); }

// couche « dessin animé » dans le repère de la scène (240 × 240), sans transformation : sert aux stickers animés par morceaux
export function inkLayer(parts, o = {}) {
  ARCS.on = true; const ps = norm(parts); const ds = ps.map((q) => pathOf(q.sh)); ARCS.on = false; const sw = o.sw === undefined ? 2.4 : o.sw; const white = o.white === undefined ? 10 : o.white; let s = '';
  if (white) {
    const boxes = ps.map((q) => { const b = bbox([q]); const pad = q.fill ? 0 : q.w / 2; return { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad }; });
    const outer = ps.map((q, i) => q.op === 1 && !boxes.slice(0, i).some((b, j) => ps[j].fill && ps[j].op === 1 && b.x0 <= boxes[i].x0 && b.y0 <= boxes[i].y0 && b.x1 >= boxes[i].x1 && b.y1 >= boxes[i].y1));
    s += `<g fill="#fff" stroke="#fff" stroke-width="${f1(white + sw * 2)}" ${RJ}>` + ps.map((q, i) => (!outer[i] ? '' : q.fill ? `<path d="${ds[i]}"/>` : `<path d="${ds[i]}" fill="none" stroke-width="${f1(q.w + white + sw * 2)}"/>`)).join('') + '</g>';
  }
  if (o.art === false) return s;
  s += sw ? outlined(ps, ds, { S: () => INK, F: (q) => q.col, sw, one: true }) : ps.map((q, i) => (q.fill ? `<path d="${ds[i]}" fill="${q.col}"${opa(q)}/>` : `<path d="${ds[i]}" fill="none" stroke="${q.col}" stroke-width="${q.w}" ${RJ}${opa(q)}/>`)).join('');
  return s;
}
