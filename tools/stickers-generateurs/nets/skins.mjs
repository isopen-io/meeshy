// Habillages des Instants nets. Chaque habillage rend { sil, art, rot } :
// sil = silhouette (ombre + liseré blanc), art = dessin, rot = inclinaison.
import { INK, GREY, NEON, SKY, text, lines, tp, arcText, icon, pt, arc, blob, star4 } from './kit.mjs';

const r2 = (n) => Math.round(n * 100) / 100;
const A = (a) => (a ? ' ' + a : '');
const R = (x, y, w, h, r, a) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"${A(a)}/>`;
const C = (cx, cy, r, a) => `<circle cx="${cx}" cy="${cy}" r="${r}"${A(a)}/>`;
const P = (d, a) => (d ? `<path d="${d}"${A(a)}/>` : '');
const cap1 = (o) => [o.top, o.small].filter(Boolean).join(' · ');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function scallop(cx, cy, r, n) { let d = ''; for (let i = 0; i < n; i++) { const [x0, y0] = pt(cx, cy, r, (i / n) * 360), [x1, y1] = pt(cx, cy, r, ((i + 1) / n) * 360); const rb = r2(r * Math.sin(Math.PI / n) * 1.12); d += (i ? '' : `M${x0} ${y0}`) + `A${rb} ${rb} 0 0 1 ${x1} ${y1}`; } return d + 'Z'; }
const moonD = (cx, cy, r, ph) => `M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${r2(r * Math.abs(1 - 2 * ph))} ${r} 0 0 ${ph < 0.5 ? 0 : 1} ${cx} ${cy - r}Z`;
const STARS = [[70, 58], [96, 40], [150, 46], [176, 72], [58, 92], [186, 104], [128, 62]].map(([x, y], i) => C(x, y, i % 2 ? 1.6 : 2.3, 'fill="#fff" opacity=".9"')).join('');
function land(v, dy = 0) {
  const h = SKY[v].hills;
  if (v === 'mer') { const w = (y, c) => P(`M20 ${y}q13-9 26 0t26 0 26 0 26 0 26 0 26 0 26 0 26 0v90H20z`, `fill="${c}"`); return w(150 + dy, h[0]) + w(166 + dy, h[1]) + w(184 + dy, h[2]); }
  if (v === 'montagne') return P(`M20 ${176 + dy}l46-70 28 40 36-74 42 66 24-30 34 66v50H20z`, `fill="${h[0]}"`) + P(`M130 ${72 + dy}l-13 27 10-6 5 9 7-10 9 6z`, 'fill="#fff"') + P(`M66 ${106 + dy}l-10 16 8-4 4 6 5-7 5 3z`, 'fill="#fff"') + P(`M20 ${178 + dy}q50-26 100-8t100-14v60H20z`, `fill="${h[1]}"`) + P(`M20 ${194 + dy}q60-18 112-6t88-8v40H20z`, `fill="${h[2]}"`);
  return P(`M20 ${146 + dy}q38-34 78-12t62-20 60 12v90H20z`, `fill="${h[0]}"`) + P(`M20 ${166 + dy}q50-28 98-8t102-12v60H20z`, `fill="${h[1]}"`) + P(`M20 ${186 + dy}q60-20 112-6t88-8v40H20z`, `fill="${h[2]}"`);
}

export const SK = {
  widget(o, p, k) {
    const sil = R(22, 38, 196, 164, 40);
    const art = R(22, 38, 196, 164, 40, `fill="url(#gA${k})"`) + P('M22 78a40 40 0 0 1 40-40h116a40 40 0 0 1 40 40v10q-98 36-196 0z', 'fill="#fff" opacity=".13"')
      + C(58, 74, 20, 'fill="#fff"') + icon(o.icon, 58, 74, 25, p.a)
      + tp(o.top, 'cap', 15, { x: 88, anchor: 'start', cy: 74, maxW: 114, ls: 0.06 }, '#fff')
      + tp(o.big, 'baloo', 60, { cy: 129, maxW: 170, wrap: true, two: 0.6, min: 0.6 }, '#fff')
      + tp(o.small, 'cap', 16.5, { cy: 179, maxW: 168 }, '#fff', 'opacity=".94"');
    return { sil, art };
  },
  pilule(o, p, k) {
    const sil = R(12, 82, 216, 76, 38);
    const art = R(12, 82, 216, 76, 38, 'fill="#fff"') + C(50, 120, 28, `fill="url(#gA${k})"`) + icon(o.icon, 50, 120, 32, '#fff')
      + tp(o.big, 'baloo', 30, { x: 88, anchor: 'start', cy: o.small ? 109 : 120, maxW: 124 }, INK)
      + tp(o.small, 'cap', 15, { x: 88, anchor: 'start', cy: 138, maxW: 124 }, p.deep);
    return { sil, art, rot: -4 };
  },
  billet(o, p, k) {
    const d = 'M16 76a12 12 0 0 1 12-12H147a9 9 0 0 0 18 0h47a12 12 0 0 1 12 12v88a12 12 0 0 1-12 12h-47a9 9 0 0 0-18 0H28a12 12 0 0 1-12-12Z';
    let bars = ''; let x = 170; [3, 1.5, 4, 2, 1.5, 3, 2, 4, 1.5, 3].forEach((w) => { bars += R(r2(x), 138, w, 26, 0, `fill="${INK}"`); x += w + 1.8; });
    const art = P(d, 'fill="#fffaf0"') + P('M16 92V76a12 12 0 0 1 12-12H147a9 9 0 0 0 18 0h47a12 12 0 0 1 12 12v16Z', `fill="url(#gH${k})"`)
      + tp(o.top, 'cap', 13, { x: 28, anchor: 'start', cy: 79, maxW: 112, ls: 0.1 }, '#fff')
      + P('M156 100V168', 'fill="none" stroke="#d6cbb8" stroke-width="2" stroke-dasharray="4 5"')
      + tp(o.big, 'baloo', 38, { x: 84, cy: o.small ? 124 : 132, maxW: 120, wrap: true, two: 0.7 }, INK)
      + tp(o.small, 'cap', 13, { x: 84, cy: 158, maxW: 124 }, GREY) + icon(o.icon, 191, 116, 30, p.a) + bars;
    return { sil: P(d), art, rot: -5 };
  },
  plaque(o, p, k) {
    const sil = R(16, 62, 208, 116, 16);
    const art = R(16, 62, 208, 116, 16, `fill="${p.deep}"`) + R(23, 69, 194, 102, 10, `fill="none" stroke="${p.b}" stroke-width="5"`) + R(29, 75, 182, 90, 6, 'fill="none" stroke="#fff" stroke-width="1.5" opacity=".85"')
      + tp(o.top, 'bebas', 17, { cy: 93, maxW: 150, ls: 0.12 }, '#fff', 'opacity=".92"')
      + tp(o.big, 'bebas', 46, { cy: o.small ? 123 : 128, maxW: 160, ls: 0.03, wrap: true, two: 0.6, min: 0.62 }, '#fff')
      + tp(o.small, 'cap', 13, { cy: 152, maxW: 160 }, '#fff', 'opacity=".92"')
      + C(38, 120, 2.6, 'fill="#fff" opacity=".7"') + C(202, 120, 2.6, 'fill="#fff" opacity=".7"');
    return { sil, art, rot: 2 };
  },
  tampon(o, p) {
    const c = p.a;
    const sil = C(120, 120, 94) + R(16, 97, 208, 46, 8);
    const art = C(120, 120, 94, 'fill="#fff"') + C(120, 120, 85, `fill="none" stroke="${c}" stroke-width="5"`) + C(120, 120, 56, `fill="none" stroke="${c}" stroke-width="2"`)
      + arcText((o.top || '').toUpperCase(), 'cap', 14.5, { r: 64, fill: c, ls: 0.12, max: 122 })
      + arcText((o.small || '').toUpperCase(), 'cap', 14.5, { r: 64, bottom: true, fill: c, ls: 0.12, max: 118 })
      + R(18, 99, 204, 42, 7, `fill="#fff" stroke="${c}" stroke-width="4"`) + tp(String(o.big).toUpperCase(), 'bebas', 34, { cy: 120.5, maxW: 180, ls: 0.06 }, c);
    return { sil, art, rot: -11 };
  },
  volets(o) {
    const s = [...String(o.big).toUpperCase()]; const n = s.length; const gap = 4; const cw = Math.min(34, (188 - (n - 1) * gap) / n); const x0 = 120 - (n * cw + (n - 1) * gap) / 2;
    let cells = '';
    s.forEach((ch, i) => { if (ch === ' ') return; const x = r2(x0 + i * (cw + gap)); cells += R(x, 84, r2(cw), 62, 6, 'fill="#1e293b"') + tp(ch, 'bebas', 52, { x: x + cw / 2, cy: 115, maxW: cw - 7 }, '#fff') + R(x, 114.2, r2(cw), 1.6, 0, 'fill="#0b1220"'); });
    const sil = R(14, 56, 212, 128, 18);
    const art = R(14, 56, 212, 128, 18, 'fill="#0f172a"') + tp((o.top || '').toUpperCase(), 'mono', 13, { cy: 71, maxW: 184, ls: 0.08 }, '#fbbf24') + cells + tp(o.small, 'mono', 13, { cy: 165, maxW: 184, ls: 0.04 }, '#e2e8f0');
    return { sil, art };
  },
  led(o, p, k) {
    const glow = NEON[k % NEON.length];
    const sil = R(20, 56, 200, 128, 26);
    const art = R(20, 56, 200, 128, 26, `fill="url(#gA${k})"`) + P('M20 82a26 26 0 0 1 26-26h148a26 26 0 0 1 26 26v4q-100 22-200 0z', 'fill="#fff" opacity=".12"')
      + R(36, 74, 168, 66, 12, 'fill="#07111f"') + R(36, 74, 168, 66, 12, `fill="none" stroke="${glow}" stroke-width="1.5" opacity=".4"`)
      + tp(o.big, 'orbitron', 38, { cy: 107, maxW: 146 }, glow) + tp(cap1(o), 'cap', 14, { cy: 162, maxW: 170 }, '#fff');
    return { sil, art };
  },
  jauge(o, p, k) {
    const pct = clamp(o.pct ?? 0.6, 0.03, 1); const a1 = 180 + 180 * pct; const [kx, ky] = pt(120, 148, 72, a1);
    const d = 'M22 150a98 98 0 0 1 196 0v24a22 22 0 0 1-22 22H44a22 22 0 0 1-22-22Z';
    const art = P(d, 'fill="#fff"') + P(arc(120, 148, 72, 180, 360), `fill="none" stroke="${p.soft}" stroke-width="18" stroke-linecap="round"`)
      + P(arc(120, 148, 72, 180, a1), `fill="none" stroke="${p.a}" stroke-width="18" stroke-linecap="round"`) + C(kx, ky, 10, `fill="#fff" stroke="${p.b}" stroke-width="4"`)
      + icon(o.icon, 120, 100, 22, p.a) + tp(o.big, 'baloo', 34, { cy: 133, maxW: 104 }, INK) + tp(cap1(o), 'cap', 14, { cy: 178, maxW: 164 }, GREY);
    return { sil: P(d), art };
  },
  anneau(o, p, k) {
    const pct = clamp(o.pct ?? 0.6, 0.03, 0.999);
    const sil = C(120, 106, 84) + R(36, 174, 168, 42, 21);
    const art = C(120, 106, 84, 'fill="#fff"') + C(120, 106, 62, `fill="none" stroke="${p.soft}" stroke-width="16"`)
      + P(arc(120, 106, 62, -90, -90 + 360 * pct), `fill="none" stroke="url(#gA${k})" stroke-width="16" stroke-linecap="round"`)
      + icon(o.icon, 120, 84, 24, p.a) + tp(o.big, 'baloo', 32, { cy: 117, maxW: 92 }, INK)
      + R(36, 174, 168, 42, 21, `fill="url(#gH${k})"`) + tp(cap1(o), 'cap', 14.5, { cy: 195, maxW: 144 }, '#fff');
    return { sil, art };
  },
  barre(o, p, k) {
    const pct = clamp(o.pct ?? 0.6, 0, 1);
    const sil = R(18, 64, 204, 112, 26);
    const art = R(18, 64, 204, 112, 26, 'fill="#fff"') + C(48, 93, 18, `fill="${p.soft}"`) + icon(o.icon, 48, 93, 22, p.a)
      + tp(o.big, 'baloo', 31, { x: 76, anchor: 'start', cy: 93, maxW: 130 }, INK)
      + R(34, 120, 172, 16, 8, `fill="${p.soft}"`) + R(34, 120, r2(Math.max(16, 172 * pct)), 16, 8, `fill="url(#gH${k})"`)
      + tp(cap1(o), 'cap', 13.5, { x: 34, anchor: 'start', cy: 155, maxW: 172 }, GREY);
    return { sil, art, rot: -2 };
  },
  ruban(o, p, k) {
    const T1 = lines(o.big, 'pacifico', 54, { cy: 94, maxW: 196, two: 0.7, min: 0.6 });
    const pre = o.top && o.small ? text(o.top, 'cap', 13.5, { cy: T1.two ? 38 : 46, maxW: 184, ls: 0.14 }) : { d: '' };
    const label = (o.small || o.top || '').toUpperCase();
    const tails = 'M12 152h34v40H12l11-20zM228 152h-34v40h34l-11-20z';
    const sil = P(T1.d) + P(pre.d) + R(30, 142, 180, 42, 5) + P(tails);
    const art = P(tails, `fill="${p.deep}"`) + R(30, 142, 180, 42, 5, `fill="url(#gH${k})"`) + tp(label, 'cap', 16, { cy: 163, maxW: 160, ls: 0.1 }, '#fff') + P(T1.d, `fill="url(#gA${k})"`) + P(pre.d, `fill="${p.deep}"`);
    return { sil, art, rot: -4 };
  },
  badge(o, p, k) {
    const d = scallop(120, 120, 86, 14);
    const art = P(d, `fill="url(#gA${k})"`) + C(120, 120, 71, 'fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" opacity=".8"')
      + '<ellipse cx="94" cy="80" rx="44" ry="24" transform="rotate(-32 94 80)" fill="#fff" opacity=".12"/>'
      + icon(o.icon, 120, 76, 24, '#fff') + tp(o.top, 'cap', 12.5, { cy: 99, maxW: 112, ls: 0.1 }, '#fff')
      + tp(o.big, 'baloo', 42, { cy: 129, maxW: 118, wrap: true, two: 0.6, min: 0.6 }, '#fff') + tp(o.small, 'cap', 13.5, { cy: 161, maxW: 98 }, '#fff');
    return { sil: P(d), art, rot: -6 };
  },
  polaroid(o, p, k) {
    const v = o.v || ['jour', 'soir', 'aube', 'mer'][k % 4]; const S = SKY[v];
    const sil = R(42, 22, 156, 196, 8) + R(96, 12, 48, 20, 3);
    const art = R(42, 22, 156, 196, 8, 'fill="#fff"') + `<g clip-path="url(#cPhoto)"><rect x="54" y="34" width="132" height="124" fill="url(#gS_${v})"/>${v === 'nuit' ? STARS : ''}${C(160, 58, 12, `fill="${S.orb}"`)}<g transform="translate(30 -6) scale(.75)">${land(v)}</g></g>`
      + icon(o.icon, 121, 94, 54, INK).replace('<g ', '<g opacity=".16" ') + icon(o.icon, 120, 92, 54, '#fff')
      + R(96, 12, 48, 20, 3, 'fill="#fde68a" opacity=".92"')
      + tp(o.big, 'caveat', 31, { cy: o.small ? 180 : 188, maxW: 136 }, INK) + tp(o.small, 'caveat', 18, { cy: 203, maxW: 136 }, GREY);
    return { sil, art, rot: -5 };
  },
  bulle(o, p, k) {
    const d = 'M56 44h128a34 34 0 0 1 34 34v62a34 34 0 0 1-34 34h-76l-38 30 8-30H56a34 34 0 0 1-34-34V78a34 34 0 0 1 34-34z';
    const sil = P(d) + C(194, 50, 23);
    const art = P(d, `fill="#fff" stroke="${INK}" stroke-width="5" stroke-linejoin="round"`)
      + tp(o.top, 'cap', 13, { x: 104, cy: 68, maxW: 116, ls: 0.1 }, p.deep)
      + tp(o.big, 'baloo', 38, { cy: o.small ? 106 : 112, maxW: 166, wrap: true, two: 0.72 }, INK) + tp(o.small, 'cap', 14.5, { cy: 149, maxW: 160 }, GREY)
      + C(194, 50, 23, `fill="url(#gA${k})" stroke="#fff" stroke-width="4"`) + icon(o.icon, 194, 50, 25, '#fff');
    return { sil, art, rot: 3 };
  },
  neon(o, p, k) {
    const c = NEON[k % 8], c2 = NEON[(k + 3) % 8];
    const T1 = lines(o.big, 'tilt', 46, { cy: o.small ? 116 : 122, maxW: 152, two: 0.7, min: 0.62 });
    const tube = (a) => R(30, 60, 180, 120, 20, `fill="none" ${a}`);
    const art = R(18, 48, 204, 144, 28, 'fill="url(#gNight)"') + tube(`stroke="${c2}" stroke-width="9" opacity=".16"`) + tube(`stroke="${c2}" stroke-width="5" opacity=".3"`) + tube(`stroke="${c2}" stroke-width="2"`)
      + P(T1.d, `fill="none" stroke="${c}" stroke-width="10" stroke-linejoin="round" opacity=".2"`) + P(T1.d, `fill="none" stroke="${c}" stroke-width="5" stroke-linejoin="round" opacity=".42"`) + P(T1.d, `fill="#fff" stroke="${c}" stroke-width="1.2"`)
      + tp(o.top, 'cap', 13, { cy: 83, maxW: 150, ls: 0.16 }, c2) + tp(o.small, 'cap', 14, { cy: 157, maxW: 150 }, '#fff', 'opacity=".92"');
    return { sil: R(18, 48, 204, 144, 28), art };
  },
  holo(o, p, k, seed) {
    const d = blob(seed, 120, 120, 90, 9, 0.1);
    const art = P(d, 'fill="url(#gHolo)"') + P(d, 'fill="none" stroke="#fff" stroke-width="2.5" opacity=".7" transform="translate(120 120) scale(.9) translate(-120 -120)"')
      + P(star4(58, 72, 9), 'fill="#fff"') + P(star4(186, 158, 7), 'fill="#fff"') + P(star4(180, 62, 5), 'fill="#fff"')
      + tp(o.top, 'cap', 13.5, { cy: 78, maxW: 120, ls: 0.12 }, INK) + tp(o.big, 'bungee', 38, { cy: 119, maxW: 142, wrap: true, two: 0.7 }, INK) + tp(o.small, 'cap', 14.5, { cy: 161, maxW: 122 }, INK, 'opacity=".82"');
    return { sil: P(d), art, rot: -6 };
  },
  etiquette(o, p) {
    const d = 'M74 68h132a14 14 0 0 1 14 14v76a14 14 0 0 1-14 14H74a10 10 0 0 1-7-3L26 127a10 10 0 0 1 0-14l41-42a10 10 0 0 1 7-3z'; const str = 'M56 120C40 96 34 66 50 36';
    const sil = P(d) + P(str, 'fill="none"');
    const art = P(d, 'fill="#fffaf0"') + P(d, `fill="none" stroke="${p.a}" stroke-width="2" stroke-dasharray="5 5" opacity=".5" transform="translate(126 120) scale(.9 .86) translate(-126 -120)"`)
      + C(58, 120, 12, `fill="${p.a}"`) + C(58, 120, 5.5, 'fill="#fff"') + P(str, `fill="none" stroke="${p.deep}" stroke-width="3.5" stroke-linecap="round"`)
      + tp(o.top, 'cap', 13, { x: 86, anchor: 'start', cy: 93, maxW: 118, ls: 0.1 }, p.deep) + tp(o.big, 'baloo', 36, { x: 86, anchor: 'start', cy: 121, maxW: 120 }, INK) + tp(o.small, 'cap', 13.5, { x: 86, anchor: 'start', cy: 150, maxW: 120 }, GREY);
    return { sil, art, rot: -8 };
  },
  calendrier(o, p, k) {
    const rings = R(76, 20, 11, 26, 5.5) + R(153, 20, 11, 26, 5.5);
    const art = R(44, 32, 152, 184, 20, 'fill="#fff"') + P('M44 52a20 20 0 0 1 20-20h112a20 20 0 0 1 20 20v30H44z', `fill="url(#gH${k})"`)
      + R(76, 20, 11, 26, 5.5, 'fill="#334155"') + R(153, 20, 11, 26, 5.5, 'fill="#334155"')
      + tp(o.top, 'cap', 16, { cy: 63, maxW: 130, ls: 0.1 }, '#fff') + tp(o.big, 'baloo', 84, { cy: 134, maxW: 126 }, INK) + tp(o.small, 'cap', 16, { cy: 190, maxW: 130 }, GREY)
      + P('M166 216l30-30v10a20 20 0 0 1-20 20z', `fill="${p.soft}"`);
    return { sil: R(44, 32, 152, 184, 20) + rings, art, rot: 4 };
  },
  cassette(o, p, k) {
    const art = R(16, 56, 208, 128, 16, `fill="url(#gA${k})"`) + R(30, 68, 180, 82, 8, 'fill="#fffaf0"') + P('M30 76a8 8 0 0 1 8-8h164a8 8 0 0 1 8 8v9H30z', `fill="${p.deep}"`)
      + tp(o.top, 'cap', 10.5, { x: 38, anchor: 'start', cy: 77, maxW: 130, ls: 0.14 }, '#fff')
      + tp(o.big, 'baloo', 23, { cy: 100, maxW: 164 }, INK) + tp(o.small, 'cap', 12.5, { cy: 116, maxW: 160 }, GREY)
      + R(76, 125, 88, 20, 10, `fill="${INK}"`) + C(94, 135, 6.5, 'fill="#fff"') + C(146, 135, 6.5, 'fill="#fff"') + C(94, 135, 2.2, `fill="${INK}"`) + C(146, 135, 2.2, `fill="${INK}"`) + R(104, 132, 32, 6, 3, `fill="${p.b}"`)
      + P('M64 184l10-24h92l10 24z', `fill="${p.deep}" opacity=".4"`) + C(28, 172, 3, 'fill="#fff" opacity=".7"') + C(212, 172, 3, 'fill="#fff" opacity=".7"');
    return { sil: R(16, 56, 208, 128, 16), art, rot: -3 };
  },
  papier(o, p, k) {
    const v = o.v || ['soir', 'jour', 'nuit', 'aube'][k % 4]; const S = SKY[v]; const low = v === 'soir' || v === 'aube';
    const orb = v === 'nuit' ? (o.phase !== undefined ? P(moonD(120, 86, 28, o.phase), `fill="${S.orb}"`) : P(moonD(164, 66, 14, 0.3), `fill="${S.orb}"`)) : C(low ? 120 : 164, low ? 128 : 66, low ? 32 : 15, `fill="${S.orb}"`);
    const pic = o.phase !== undefined ? '' : icon(o.icon, 121, 98, 48, INK).replace('<g ', '<g opacity=".16" ') + icon(o.icon, 120, 96, 48, '#fff');
    const art = `<g clip-path="url(#cDisc)">${C(120, 112, 90, `fill="url(#gS_${v})"`)}${v === 'nuit' ? STARS : ''}${orb}${land(v)}</g>` + pic
      + R(30, 160, 180, 56, 28, 'fill="#fff"') + tp(o.big, 'baloo', 25, { cy: 180, maxW: 150 }, INK) + tp(cap1(o), 'cap', 12.5, { cy: 201, maxW: 144 }, GREY);
    return { sil: C(120, 112, 90) + R(30, 160, 180, 56, 28), art };
  },
  script(o, p, k) {
    const T1 = lines(o.big, 'pacifico', 62, { cy: o.small ? 102 : 118, maxW: 206, two: 0.68, min: 0.58 });
    const pre = o.top ? text(o.top, 'cap', 14, { cy: T1.two ? 42 : 56, maxW: 190, ls: 0.16 }) : { d: '' };
    let pill = '', pillSil = '';
    if (o.small) { const t = text(o.small.toUpperCase(), 'cap', 14.5, { cy: 172, maxW: 170, ls: 0.1 }); const w = r2(t.w + 34); pillSil = R(r2(120 - w / 2), 156, w, 32, 16); pill = R(r2(120 - w / 2), 156, w, 32, 16, `fill="${p.deep}"`) + P(t.d, 'fill="#fff"'); }
    return { sil: P(T1.d) + P(pre.d) + pillSil, art: P(T1.d, `fill="url(#gA${k})"`) + P(pre.d, `fill="${p.deep}"`) + pill, rot: -5 };
  },
  carte(o, p, k) {
    const sub = o.small || o.top;
    const art = `<g clip-path="url(#cMap)">${R(26, 26, 188, 188, 0, 'fill="#e8f3df"')}${P(blob(k + 11, 190, 60, 52, 8, 0.2), 'fill="#bfe3f7"')}${P(blob(k + 5, 58, 72, 34, 7, 0.2), 'fill="#cdeac0"')}`
      + P('M10 118C70 96 110 150 230 120', 'fill="none" stroke="#fff" stroke-width="12"') + P('M96 10C84 80 150 120 132 230', 'fill="none" stroke="#fff" stroke-width="9"') + P('M20 190C80 170 150 196 220 176', 'fill="none" stroke="#fff" stroke-width="6"') + '</g>'
      + P('M66 142C92 132 104 118 118 104S140 92 150 84', `fill="none" stroke="${p.a}" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 9"`) + C(66, 142, 8, `fill="#fff" stroke="${p.a}" stroke-width="4"`)
      + P('M150 40a26 26 0 0 1 26 26c0 20-26 44-26 44s-26-24-26-44a26 26 0 0 1 26-26z', `fill="url(#gA${k})" stroke="#fff" stroke-width="3"`) + C(150, 66, 15, 'fill="#fff"') + icon(o.icon, 150, 66, 20, p.a)
      + R(38, 156, 164, 48, 24, 'fill="#fff"') + tp(o.big, 'baloo', 23, { cy: sub ? 173 : 180, maxW: 140 }, INK) + tp(sub, 'cap', 12.5, { cy: 192, maxW: 140 }, GREY);
    return { sil: R(26, 26, 188, 188, 34), art, rot: -3 };
  },
  recu(o) {
    let d = 'M58 24h124v184'; const n = 12; const w = 124 / n; for (let i = 0; i < n; i++) d += `l${r2(-w / 2)} -7l${r2(-w / 2)} 7`; d += 'Z';
    const dash = (y) => P(`M68 ${y}H172`, 'fill="none" stroke="#cbd5e1" stroke-width="1.6" stroke-dasharray="4 4"');
    const rows = [76, 91, 106].map((y, i) => R(68, y, [52, 40, 60][i], 5, 2.5, 'fill="#e2e8f0"') + R(172 - [20, 26, 18][i], y, [20, 26, 18][i], 5, 2.5, 'fill="#cbd5e1"')).join('');
    const art = P(d, 'fill="#fff"') + tp((o.top || '').toUpperCase(), 'type', 15, { cy: 45, maxW: 104 }, INK) + dash(60) + rows + dash(123)
      + tp('TOTAL', 'mono', 12, { x: 68, anchor: 'start', cy: 139 }, GREY) + tp(o.big, 'type', 29, { cy: 163, maxW: 106 }, INK) + tp(o.small, 'mono', 11.5, { cy: 186, maxW: 106 }, GREY);
    return { sil: P(d), art, rot: 4 };
  },
  cadran(o, p, k) {
    const kind = o.kind || 'heure'; let maj = '', min = '';
    for (let i = 0; i < 60; i++) { const a = i * 6 - 90; if (kind === 'vitesse' && a > 45 + 2 && a < 135 - 2) continue; const m = i % 5 === 0; const [x0, y0] = pt(120, 120, m ? 66 : 71, a), [x1, y1] = pt(120, 120, 75, a); if (m) maj += `M${x0} ${y0}L${x1} ${y1}`; else min += `M${x0} ${y0}L${x1} ${y1}`; }
    let sil = C(120, 120, 94); let art = C(120, 120, 94, `fill="url(#gA${k})"`) + C(120, 120, 81, 'fill="#fff"') + P(min, 'fill="none" stroke="#cbd5e1" stroke-width="1.6" stroke-linecap="round"') + P(maj, `fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"`);
    const hand = (len, w, a, c) => { const [x, y] = pt(120, 120, len, a); return P(`M120 120L${x} ${y}`, `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round"`); };
    if (kind === 'heure') {
      [['12', 120, 66], ['3', 174, 120], ['6', 120, 175], ['9', 66, 120]].forEach(([s, x, y]) => { art += tp(s, 'baloo', 16, { x, cy: y }, INK); });
      art += hand(38, 8, ((o.h % 12) + o.m / 60) * 30 - 90, INK) + hand(58, 5, o.m * 6 - 90, INK) + hand(62, 2, 200, p.a) + C(120, 120, 6.5, `fill="${p.a}"`) + C(120, 120, 2.2, 'fill="#fff"');
    } else if (kind === 'boussole') {
      [['N', 120, 64, '#ef4444'], ['E', 176, 120, INK], ['S', 120, 176, INK], ['O', 64, 120, INK]].forEach(([s, x, y, c]) => { art += tp(s, 'baloo', 17, { x, cy: y }, c); });
      art += `<g transform="rotate(${o.deg ?? 315} 120 120)">${P('M120 70l11 50h-22z', 'fill="#ef4444"')}${P('M120 170l11-50h-22z', 'fill="#cbd5e1"')}</g>` + C(120, 120, 6, `fill="${INK}"`);
      sil += R(56, 180, 128, 38, 19); art += R(56, 180, 128, 38, 19, `fill="${INK}"`) + tp(o.big, 'baloo', 19, { cy: 199, maxW: 108 }, '#fff');
    } else if (kind === 'vitesse') {
      art += hand(58, 5, 135 + 270 * clamp(o.pct ?? 0.5, 0, 1), '#ef4444') + C(120, 120, 8, `fill="${INK}"`) + tp(o.big, 'baloo', 30, { cy: 158, maxW: 70 }, INK) + tp(o.small, 'cap', 11.5, { cy: 181, maxW: 50 }, GREY);
    } else {
      const pc = clamp(o.pct ?? 0.5, 0.02, 0.98); const [x, y] = pt(120, 120, 62, -90 + 360 * pc);
      sil += R(108, 12, 24, 20, 6); art = R(108, 12, 24, 20, 6, `fill="${p.deep}"`) + art + P(`M120 120L120 58A62 62 0 ${pc > 0.5 ? 1 : 0} 1 ${x} ${y}Z`, `fill="url(#gA${k})" opacity=".9"`) + C(120, 120, 40, 'fill="#fff"') + tp(o.big, 'baloo', 25, { cy: 116, maxW: 70 }, INK) + tp(o.small || o.top, 'cap', 10.5, { cy: 137, maxW: 62 }, GREY);
    }
    return { sil, art };
  },
  ecusson(o, p, k) {
    const d = 'M120 20l80 26v60c0 56-36 92-80 112-44-20-80-56-80-112V46z';
    const art = P(d, 'fill="url(#gGold)"') + P(d, `fill="url(#gA${k})" transform="translate(120 122) scale(.87) translate(-120 -122)"`) + icon(o.icon, 120, 76, 34, '#fff')
      + tp(o.top, 'cap', 11.5, { cy: 104, maxW: 104, ls: 0.1 }, '#fff') + tp(o.big, 'baloo', 40, { cy: 133, maxW: 106, wrap: true, two: 0.6, min: 0.6 }, '#fff') + tp(o.small, 'cap', 12.5, { cy: 163, maxW: 84 }, '#fff');
    return { sil: P(d), art };
  },
  nametag(o, p, k) {
    const art = R(20, 48, 200, 144, 22, `fill="url(#gH${k})"`) + R(30, 98, 180, 84, 12, 'fill="#fff"')
      + tp((o.top || '').toUpperCase(), 'baloo', 27, { cy: 74, maxW: 170, ls: 0.04 }, '#fff')
      + tp(o.big, 'caveat', 46, { cy: o.small ? 130 : 140, maxW: 162, wrap: true, two: 0.7, min: 0.66, lh: 0.9 }, INK) + tp(o.small, 'cap', 13, { cy: 167, maxW: 160 }, GREY);
    return { sil: R(20, 48, 200, 144, 22), art, rot: -3 };
  },
  route(o, p, k) {
    const c = k % 2 ? '#1d4ed8' : '#15803d';
    const art = R(16, 62, 208, 116, 16, `fill="${c}"`) + R(22, 68, 196, 104, 11, 'fill="none" stroke="#fff" stroke-width="3"') + icon('arrow-bend-up-right', 58, 120, 44, '#fff')
      + tp(o.top, 'cap', 13, { x: 90, anchor: 'start', cy: 91, maxW: 116, ls: 0.1 }, '#fff', 'opacity=".92"') + tp(o.big, 'bebas', 44, { x: 90, anchor: 'start', cy: 122, maxW: 118 }, '#fff') + tp(o.small, 'cap', 14, { x: 90, anchor: 'start', cy: 153, maxW: 118 }, '#fde047');
    return { sil: R(16, 62, 208, 116, 16), art, rot: -2 };
  },
  metro(o, p, k) {
    const sil = C(62, 120, 46) + R(84, 86, 144, 68, 12);
    const art = R(84, 86, 144, 68, 12, 'fill="#1e3a8a"') + tp(o.top, 'cap', 12, { x: 120, anchor: 'start', cy: 106, maxW: 98, ls: 0.1 }, '#fff', 'opacity=".88"') + tp(o.small, 'bebas', 27, { x: 120, anchor: 'start', cy: 133, maxW: 98, ls: 0.02 }, '#fff')
      + C(62, 120, 46, `fill="url(#gA${k})" stroke="#fff" stroke-width="5"`) + tp(o.big, 'baloo', 52, { x: 62, cy: 121, maxW: 62 }, '#fff');
    return { sil, art, rot: -3 };
  },
  boarding(o, p, k) {
    const d = 'M12 70a12 12 0 0 1 12-12H159a9 9 0 0 0 18 0h39a12 12 0 0 1 12 12v100a12 12 0 0 1-12 12h-39a9 9 0 0 0-18 0H24a12 12 0 0 1-12-12Z';
    let bars = ''; let x = 180; [3, 1.5, 4, 2, 1.5, 3, 2, 4, 1.5].forEach((w) => { bars += R(r2(x), 140, w, 28, 0, `fill="${INK}"`); x += w + 1.8; });
    const art = P(d, 'fill="#fff"') + P('M12 86V70a12 12 0 0 1 12-12H159a9 9 0 0 0 18 0h39a12 12 0 0 1 12 12v16Z', `fill="url(#gH${k})"`)
      + tp(o.top, 'cap', 13, { x: 24, anchor: 'start', cy: 73, maxW: 124, ls: 0.1 }, '#fff')
      + tp(o.from, 'bebas', 36, { x: 24, anchor: 'start', cy: 114, maxW: 50 }, INK) + tp(o.to, 'bebas', 36, { x: 158, anchor: 'end', cy: 114, maxW: 50 }, INK)
      + icon('airplane-tilt', 91, 114, 20, p.a)
      + tp('PORTE', 'mono', 10.5, { x: 24, anchor: 'start', cy: 144 }, GREY) + tp(o.big, 'baloo', 22, { x: 24, anchor: 'start', cy: 162, maxW: 50 }, INK)
      + tp('EMBARQUEMENT', 'mono', 10.5, { x: 80, anchor: 'start', cy: 144 }, GREY) + tp(o.small, 'baloo', 22, { x: 80, anchor: 'start', cy: 162, maxW: 74 }, INK)
      + P('M168 92V172', 'fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="4 5"') + tp(o.big, 'bebas', 30, { x: 198, cy: 116, maxW: 44 }, p.a) + bars;
    return { sil: P(d), art, rot: -5 };
  },
  pile(o) {
    const pct = clamp(o.pct ?? 0.5, 0, 1); const g = pct <= 0.2 ? 'gRed' : pct <= 0.5 ? 'gAmber' : 'gGreen'; const label = cap1(o);
    const sil = R(20, 64, 184, 100, 26) + R(204, 94, 18, 40, 8) + (label ? R(40, 176, 144, 34, 17) : '');
    const art = R(204, 94, 18, 40, 8, `fill="${INK}"`) + R(20, 64, 184, 100, 26, `fill="#fff" stroke="${INK}" stroke-width="6"`) + R(33, 77, r2(Math.max(22, 158 * pct)), 74, 15, `fill="url(#${g})"`)
      + tp(o.big, 'baloo', 40, { x: 112, cy: 114, maxW: 132 }, INK) + (label ? R(40, 176, 144, 34, 17, `fill="${INK}"`) + tp(label, 'cap', 13, { x: 112, cy: 193, maxW: 124 }, '#fff') : '');
    return { sil, art, rot: -3 };
  },
  porte(o, p, k) {
    const art = R(60, 12, 120, 216, 24, `fill="url(#gA${k})"`) + C(120, 50, 20, 'fill="#fff"') + C(120, 50, 20, `fill="${INK}" opacity=".1"`)
      + tp(o.top, 'bebas', 24, { cy: 94, maxW: 96, ls: 0.06 }, '#fff') + R(84, 109, 72, 2.5, 1.2, 'fill="#fff" opacity=".6"')
      + tp(o.big, 'baloo', 28, { cy: 139, maxW: 98, wrap: true, two: 0.8, min: 0.85 }, '#fff') + icon(o.icon, 120, 181, 22, '#fff') + tp(o.small, 'cap', 12.5, { cy: 207, maxW: 98 }, '#fff');
    return { sil: R(60, 12, 120, 216, 24), art, rot: 6 };
  },
  lecteur(o, p, k) {
    const pct = clamp(o.pct ?? 0.4, 0, 1);
    const art = R(18, 56, 204, 128, 28, 'fill="#111827"') + R(30, 68, 62, 62, 14, `fill="url(#gA${k})"`) + icon(o.icon, 61, 99, 34, '#fff')
      + tp(o.top, 'cap', 11, { x: 102, anchor: 'start', cy: 79, maxW: 106, ls: 0.12 }, NEON[k % 8]) + tp(o.big, 'baloo', 22, { x: 102, anchor: 'start', cy: 100, maxW: 108 }, '#fff') + tp(o.small, 'cap', 13, { x: 102, anchor: 'start', cy: 121, maxW: 108 }, '#cbd5e1')
      + R(30, 142, 180, 6, 3, 'fill="#374151"') + R(30, 142, r2(180 * pct), 6, 3, `fill="url(#gH${k})"`) + C(r2(30 + 180 * pct), 145, 6, 'fill="#fff"')
      + icon('skip-back', 92, 167, 16, '#fff') + icon('pause', 120, 167, 18, '#fff') + icon('skip-forward', 148, 167, 16, '#fff');
    return { sil: R(18, 56, 204, 128, 28), art };
  },
};
