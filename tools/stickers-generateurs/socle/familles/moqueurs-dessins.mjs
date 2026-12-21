// LES DESSINS DU SOCLE MOQUEUR (#24037) : les personnages et les objets des packs moqueurs, dans le trait des
// « Moqueurs dessinés » (`moqueurs/generateur/illus.mjs`) — aplat franc, contour encre, liseré blanc propre à chaque
// morceau, le moteur « dessin animé » de `animes/generateur/draw.mjs`. Les visages (mort de rire, langue tirée,
// clin d'œil, gelé, trop chaud), le chat qui se roule, le fantôme, la loupe, la main qui dit stop, le moustique, le
// petit violon, le bonhomme de neige, et les objets de la donnée : le réveil qui sonne, l'épingle, le sablier, la
// voiture (de police, pour qui dénonce).
//
// Chaque dessin rend un FRAGMENT de SVG dans le repère de la toile de 240 ; son mouvement est posé par la famille.
import { G, INK, inkLayer, ell, rect, poly, line as seg, curve, star, drop, heart, dome } from '../../animes/generateur/draw.mjs';
import { head } from '../../animes/generateur/animals.mjs';
import { r1 } from '../kit.mjs';

export const W = '#ffffff';
export const RED = '#ef4444';
export const SUN = '#facc15';
export const BLUE = '#38bdf8';
export const PINK = '#fb7185';
export { INK };

export const ink = (parts, o) => inkLayer(parts, o);


/**
 * Un visage moqueur (`illus.mjs` § face) : la peau, les yeux, les sourcils, la bouche et les joues. `eyes` : rire,
 * clin, plisse, laser, rond ; `mouth` : rire, langue, chaud, claque (dents qui claquent), o, moue, sourire.
 */
export function face(cx, cy, r, o = {}) {
  const s = r / 60;
  const P = (v) => v * s;
  const ey = cy - P(12);
  const ex = [cx - P(22), cx + P(22)];
  const parts = [[o.skin ?? SUN, ell(cx, cy, r)]];
  const arcEye = (x, up = true) => [INK, curve([x - P(11), ey + P(up ? 4 : -2)], [x, ey + P(up ? -6 : 4)], [x + P(11), ey + P(up ? 4 : -2)]), { w: P(5) }];
  const dot = (x) => [INK, ell(x, ey, P(6), P(8))];
  if (o.eyes === 'rire') parts.push(arcEye(ex[0]), arcEye(ex[1]));
  else if (o.eyes === 'clin') parts.push(dot(ex[0]), arcEye(ex[1]));
  else if (o.eyes === 'plisse') parts.push(arcEye(ex[0], false), arcEye(ex[1], false));
  else if (o.eyes === 'laser') parts.push([W, ell(ex[0], ey, P(9))], [W, ell(ex[1], ey, P(9))], ['#ff3b3b', ell(ex[0], ey, P(5))], ['#ff3b3b', ell(ex[1], ey, P(5))]);
  else parts.push(dot(ex[0]), dot(ex[1]), [W, ell(ex[0] + P(2), ey - P(3), P(2))], [W, ell(ex[1] + P(2), ey - P(3), P(2))]);
  if (o.brows === 'colere') parts.push([INK, seg([ex[0] - P(12), ey - P(16)], [ex[0] + P(10), ey - P(9)]), { w: P(4) }], [INK, seg([ex[1] + P(12), ey - P(16)], [ex[1] - P(10), ey - P(9)]), { w: P(4) }]);
  if (o.brows === 'moque') parts.push([INK, seg([ex[0] - P(12), ey - P(12)], [ex[0] + P(10), ey - P(16)]), { w: P(4) }], [INK, seg([ex[1] - P(10), ey - P(20)], [ex[1] + P(12), ey - P(14)]), { w: P(4) }]);
  const my = cy + P(18);
  if (o.mouth === 'rire') parts.push(['#7f1d1d', dome(cx, my - P(4), P(26), P(22), 0, 180)], [PINK, ell(cx, my + P(10), P(12), P(6))]);
  else if (o.mouth === 'langue') parts.push(['#7f1d1d', dome(cx, my - P(2), P(18), P(12), 0, 180)], [PINK, rect(cx - P(9), my, P(18), P(22), P(9))], ['#e11d48', seg([cx, my + P(4)], [cx, my + P(14)]), { w: P(2) }]);
  else if (o.mouth === 'chaud') parts.push(['#7f1d1d', ell(cx, my + P(2), P(16), P(12))], [PINK, rect(cx - P(8), my + P(2), P(16), P(22), P(8))]);
  else if (o.mouth === 'claque') parts.push([W, rect(cx - P(22), my - P(6), P(44), P(14), P(4))], ...[-11, 0, 11].map((d) => [INK, seg([cx + P(d), my - P(6)], [cx + P(d), my + P(8)]), { w: P(2) }]));
  else if (o.mouth === 'o') parts.push(['#7f1d1d', ell(cx, my + P(2), P(9), P(11))]);
  else if (o.mouth === 'moue') parts.push([INK, curve([cx - P(16), my + P(2)], [cx + P(2), my + P(8)], [cx + P(18), my - P(6)]), { w: P(5) }]);
  else parts.push([INK, curve([cx - P(18), my - P(2)], [cx, my + P(10)], [cx + P(18), my - P(2)]), { w: P(5) }]);
  if (o.blush) parts.push([o.blush, ell(cx - P(36), cy + P(8), P(9), P(5)), { op: 0.7 }], [o.blush, ell(cx + P(36), cy + P(8), P(9), P(5)), { op: 0.7 }]);
  return ink(parts, { white: 8, sw: 2.4 });
}

/** Les larmes de rire qui jaillissent de part et d'autre d'un visage. */
export const tears = (cx, cy, r) => [
  ink([[BLUE, drop(cx - r - 8, cy - r * 0.1, r * 0.13)]], { white: 5, sw: 2 }),
  ink([[BLUE, drop(cx + r + 8, cy - r * 0.1, r * 0.13)]], { white: 5, sw: 2 }),
];

/** Une tête d'animal du catalogue (`animals.mjs`), posée en (`cx`, `cy`) à l'échelle `k`. */
export const animal = (id, mood, cx, cy, k) => ink(G(head(id, mood), { k, dx: cx - 100, dy: cy - 100 }), { white: 9, sw: 2.4 });

/** Le fantôme qui s'en va : drap ondulé, yeux ronds, bouche en O. */
export const ghost = (cx, cy, s) =>
  ink([
    ['#f8fafc', poly([cx - 34 * s, cy + 44 * s], [cx - 34 * s, cy - 6 * s], [cx - 26 * s, cy - 34 * s], [cx, cy - 46 * s], [cx + 26 * s, cy - 34 * s], [cx + 34 * s, cy - 6 * s], [cx + 34 * s, cy + 44 * s], [cx + 22 * s, cy + 34 * s], [cx + 11 * s, cy + 44 * s], [cx, cy + 34 * s], [cx - 11 * s, cy + 44 * s], [cx - 22 * s, cy + 34 * s], 9)],
    [INK, ell(cx - 12 * s, cy - 12 * s, 6 * s, 9 * s)],
    [INK, ell(cx + 12 * s, cy - 12 * s, 6 * s, 9 * s)],
    [INK, ell(cx, cy + 12 * s, 5 * s, 7 * s)],
    ['#c7d2fe', ell(cx - 24 * s, cy + 2 * s, 6 * s, 3.4 * s), { op: 0.8 }],
  ], { white: 8, sw: 2.4 });

/** La loupe de qui mène l'enquête : un œil grossi derrière le verre. */
export const magnifier = (cx, cy, s) =>
  ink([
    ['#475569', seg([cx + 22 * s, cy + 22 * s], [cx + 50 * s, cy + 50 * s]), { w: 12 * s }],
    ['#94a3b8', ell(cx, cy, 34 * s)],
    ['#e0f2fe', ell(cx, cy, 26 * s)],
    [W, ell(cx, cy, 13 * s, 9 * s)],
    [INK, ell(cx, cy, 6 * s)],
    [W, ell(cx - 10 * s, cy - 12 * s, 5 * s, 3 * s, -30), { op: 0.9 }],
  ], { white: 8, sw: 2.4 });

/** La main levée qui dit stop. */
export const stopHand = (cx, cy, s) =>
  ink([
    [SUN, rect(cx - 30 * s, cy - 8 * s, 60 * s, 54 * s, 18 * s)],
    ...[-22, -8, 6, 20].map((dx, i) => [SUN, rect(cx + (dx - 6) * s, cy - (44 - (i === 0 || i === 3 ? 8 : 0)) * s, 13 * s, 46 * s, 6.5 * s)]),
    [SUN, rect(cx - 50 * s, cy + 4 * s, 30 * s, 13 * s, 6.5 * s)],
    ['#f59e0b', seg([cx - 16 * s, cy + 30 * s], [cx + 16 * s, cy + 30 * s]), { w: 3 * s }],
  ], { white: 8, sw: 2.4 });

/** Le moustique qui tourne autour : corps, ailes, trompe. */
export const mosquito = (cx, cy, s) =>
  ink([
    ['#dbeafe', ell(cx - 12 * s, cy - 18 * s, 14 * s, 8 * s, -40), { op: 0.9 }],
    ['#dbeafe', ell(cx + 10 * s, cy - 20 * s, 14 * s, 8 * s, 40), { op: 0.9 }],
    ['#475569', seg([cx - 6 * s, cy + 8 * s], [cx - 18 * s, cy + 26 * s]), { w: 2.4 * s }],
    ['#475569', seg([cx + 6 * s, cy + 8 * s], [cx + 18 * s, cy + 26 * s]), { w: 2.4 * s }],
    ['#64748b', ell(cx + 4 * s, cy + 4 * s, 18 * s, 9 * s, 20)],
    ['#64748b', ell(cx - 16 * s, cy - 4 * s, 9 * s)],
    [W, ell(cx - 18 * s, cy - 6 * s, 4 * s)],
    [INK, ell(cx - 19 * s, cy - 6 * s, 2 * s)],
    ['#475569', seg([cx - 24 * s, cy - 2 * s], [cx - 38 * s, cy + 6 * s]), { w: 2.4 * s }],
  ], { white: 7, sw: 2 });

/** Le plus petit violon du monde, pour qui l'a bien cherché. */
export const violin = (cx, cy, s) =>
  ink([
    ['#92400e', ell(cx, cy + 14 * s, 18 * s, 15 * s)],
    ['#92400e', ell(cx, cy - 8 * s, 14 * s, 12 * s)],
    ['#451a03', rect(cx - 3 * s, cy - 44 * s, 6 * s, 36 * s, 2 * s)],
    ['#451a03', rect(cx - 6 * s, cy - 52 * s, 12 * s, 10 * s, 4 * s)],
    [INK, ell(cx - 6 * s, cy + 4 * s, 2 * s, 6 * s)],
    [INK, ell(cx + 6 * s, cy + 4 * s, 2 * s, 6 * s)],
    ['#fef3c7', seg([cx - 30 * s, cy - 10 * s], [cx + 30 * s, cy + 30 * s]), { w: 3 * s }],
  ], { white: 7, sw: 2 });

/** Une note de musique, pour le violon. */
export const note = (cx, cy, s, col = '#6d28d9') => ink([[col, ell(cx, cy, 6 * s, 5 * s, -20)], [col, seg([cx + 5 * s, cy - 2 * s], [cx + 5 * s, cy - 26 * s]), { w: 3 * s }]], { white: 6, sw: 2 });

/** Le bonhomme de neige (`mskins.mjs` § snowman), la bouche selon l'humeur, l'écharpe à sa couleur. */
export function snowman(cx, base, k, mood = 'joie', scarf = RED) {
  const s = (v) => v * k;
  const hy = base - s(78);
  const by = base - s(30);
  const parts = [
    [W, ell(cx, by, s(34), s(30))],
    [W, ell(cx, hy, s(24), s(22))],
    [scarf, rect(cx - s(26), hy + s(15), s(52), s(10), s(5))],
    [scarf, rect(cx + s(6), hy + s(18), s(10), s(24), s(4))],
    [INK, ell(cx, by - s(8), s(3))],
    [INK, ell(cx, by + s(6), s(3))],
    ['#f97316', poly([cx + s(1), hy - s(3)], [cx + s(20), hy + s(1)], [cx + s(1), hy + s(4)], 1)],
    ['#1e293b', rect(cx - s(17), hy - s(46), s(34), s(26), s(3))],
    ['#1e293b', rect(cx - s(25), hy - s(22), s(50), s(6), s(3))],
    [scarf, rect(cx - s(17), hy - s(28), s(34), s(5), s(1))],
  ];
  const ex = [cx - s(9), cx + s(8)];
  const ey = hy - s(8);
  const arcEye = (x) => [INK, curve([x - s(5), ey + s(1)], [x, ey - s(4)], [x + s(5), ey + s(1)]), { w: s(3) }];
  if (mood === 'rire') parts.push(arcEye(ex[0]), arcEye(ex[1]), ['#be123c', poly([cx - s(10), hy + s(7)], [cx + s(10), hy + s(7)], [cx + s(6), hy + s(15)], [cx - s(6), hy + s(15)], s(4))]);
  else if (mood === 'froid') parts.push([INK, ell(ex[0], ey, s(3))], [INK, ell(ex[1], ey, s(3))], [W, rect(cx - s(10), hy + s(7), s(20), s(7), s(2))], [INK, seg([cx - s(3), hy + s(7)], [cx - s(3), hy + s(14)]), { w: s(1.6) }], [INK, seg([cx + s(3), hy + s(7)], [cx + s(3), hy + s(14)]), { w: s(1.6) }]);
  else if (mood === 'moque') parts.push(arcEye(ex[0]), [INK, ell(ex[1], ey, s(3))], [INK, curve([cx - s(9), hy + s(9)], [cx, hy + s(12)], [cx + s(9), hy + s(8)]), { w: s(3) }], [PINK, ell(cx + s(3), hy + s(14), s(4), s(5))]);
  else parts.push([INK, ell(ex[0], ey, s(3))], [INK, ell(ex[1], ey, s(3))], [INK, curve([cx - s(9), hy + s(9)], [cx, hy + s(14)], [cx + s(9), hy + s(9)]), { w: s(3) }]);
  return ink(parts, { white: 8, sw: 2.4 });
}

/** Le bras de bois du bonhomme, de l'épaule (`x0`, `y0`) à la main (`x1`, `y1`). */
export const stickArm = (x0, y0, x1, y1) => ink([['#78350f', seg([x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2 - 4], [x1, y1]), { w: 5 }], ['#78350f', seg([(x0 + x1) / 2, (y0 + y1) / 2 - 4], [(x0 + x1) / 2 + 8, (y0 + y1) / 2 - 14]), { w: 4 }]], { white: 7 });

/** Un flocon tracé, trois branches (`mskins.mjs` § flakeLayer). */
export const flake = (x, y, r, c = '#e0f2fe') => {
  const d = [0, 60, 120].map((a) => { const t = (a * Math.PI) / 180; return `M${r1(x - Math.cos(t) * r)} ${r1(y - Math.sin(t) * r)}L${r1(x + Math.cos(t) * r)} ${r1(y + Math.sin(t) * r)}`; }).join('');
  return `<path d="${d}" fill="none" stroke="#fff" stroke-width="11.6" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>`;
};

/** Une étincelle à quatre branches. */
export const spark = (cx, cy, r, col = SUN) => ink([[col, star(cx, cy, r, r * 0.36, 4)]], { white: 6, sw: 2 });
export const heartOf = (cx, cy, r, col = RED) => ink([[col, heart(cx, cy, r)]], { white: 6, sw: 2 });

/** Une goutte (sueur, coulure). */
export const dropOf = (cx, cy, r, col = BLUE) => ink([[col, drop(cx, cy, r)]], { white: 5, sw: 2 });

/* ------------------------------------------------------------------ les objets de la donnée */

/** Le réveil à sonnettes (`moqueurs-dessins/reveil`), ses aiguilles sur 18 h 30. */
export function alarm(cx, cy, r, col = RED) {
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const r0 = r * (i % 3 ? 0.62 : 0.54);
    return [INK, seg([cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7]), { w: i % 3 ? 2 : 3.2 }];
  });
  return ink([
    [col, ell(cx - r * 0.74, cy - r * 0.86, r * 0.34)],
    [col, ell(cx + r * 0.74, cy - r * 0.86, r * 0.34)],
    [INK, seg([cx - r * 0.56, cy + r * 0.78], [cx - r * 0.78, cy + r * 1.08]), { w: 6 }],
    [INK, seg([cx + r * 0.56, cy + r * 0.78], [cx + r * 0.78, cy + r * 1.08]), { w: 6 }],
    [col, ell(cx, cy, r)],
    [W, ell(cx, cy, r * 0.8)],
    ...ticks,
    [INK, seg([cx, cy], [cx - r * 0.14, cy + r * 0.4]), { w: 5 }],
    [INK, seg([cx, cy], [cx, cy + r * 0.6]), { w: 3.6 }],
    [col, ell(cx, cy, r * 0.09)],
  ], { white: 9, sw: 2.4 });
}

/** L'épingle de carte, sa pointe en (`x`, `tip`). */
export const pin = (x, tip, r, col = RED) =>
  ink([
    [col, poly([x, tip], [x - r * 0.86, tip - r * 1.3], [x - r, tip - r * 1.95], [x - r * 0.62, tip - r * 2.72], [x, tip - r * 2.95], [x + r * 0.62, tip - r * 2.72], [x + r, tip - r * 1.95], [x + r * 0.86, tip - r * 1.3], 1e9)],
    [W, ell(x, tip - r * 1.95, r * 0.42)],
  ], { white: 8, sw: 2.4 });

/** L'ombre au sol de l'épingle, qui se resserre quand elle saute. */
export const shadow = (x, y, rx) => `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(rx * 0.28)}" fill="${INK}" opacity=".18"/>`;

/** Le sablier : deux ampoules, le sable qui reste en haut, celui qui est tombé. */
export const hourglass = (cx, cy, s, sand = SUN, wood = '#92400e') =>
  ink([
    ['#e0f2fe', poly([cx - 24 * s, cy - 38 * s], [cx + 24 * s, cy - 38 * s], [cx + 4 * s, cy], [cx + 24 * s, cy + 38 * s], [cx - 24 * s, cy + 38 * s], [cx - 4 * s, cy], 6 * s)],
    [sand, poly([cx - 14 * s, cy - 20 * s], [cx + 14 * s, cy - 20 * s], [cx + 2 * s, cy - 4 * s], [cx - 2 * s, cy - 4 * s], 3 * s)],
    [sand, poly([cx - 18 * s, cy + 34 * s], [cx, cy + 20 * s], [cx + 18 * s, cy + 34 * s], 3 * s)],
    [sand, seg([cx, cy - 2 * s], [cx, cy + 22 * s]), { w: 2 * s }],
    [wood, rect(cx - 32 * s, cy - 48 * s, 64 * s, 11 * s, 4 * s)],
    [wood, rect(cx - 32 * s, cy + 37 * s, 64 * s, 11 * s, 4 * s)],
  ], { white: 8, sw: 2.4 });

/** La voiture, de profil, qui roule vers la droite ; `police` lui pose un gyrophare. */
export function car(cx, cy, s, col = BLUE, police = false) {
  const body = [
    [col, poly([cx - 44 * s, cy + 10 * s], [cx - 44 * s, cy - 6 * s], [cx - 26 * s, cy - 10 * s], [cx - 14 * s, cy - 28 * s], [cx + 18 * s, cy - 28 * s], [cx + 32 * s, cy - 10 * s], [cx + 46 * s, cy - 6 * s], [cx + 46 * s, cy + 10 * s], 6 * s)],
    ['#e0f2fe', poly([cx - 10 * s, cy - 24 * s], [cx + 2 * s, cy - 24 * s], [cx + 2 * s, cy - 10 * s], [cx - 20 * s, cy - 10 * s], 3 * s)],
    ['#e0f2fe', poly([cx + 6 * s, cy - 24 * s], [cx + 16 * s, cy - 24 * s], [cx + 26 * s, cy - 10 * s], [cx + 6 * s, cy - 10 * s], 3 * s)],
    [SUN, ell(cx + 42 * s, cy - 1 * s, 4 * s, 3 * s)],
    ['#1e293b', ell(cx - 24 * s, cy + 11 * s, 11 * s)],
    ['#1e293b', ell(cx + 26 * s, cy + 11 * s, 11 * s)],
    ['#cbd5e1', ell(cx - 24 * s, cy + 11 * s, 4.5 * s)],
    ['#cbd5e1', ell(cx + 26 * s, cy + 11 * s, 4.5 * s)],
  ];
  const stripe = police ? [[W, rect(cx - 40 * s, cy - 6 * s, 82 * s, 7 * s, 2 * s)], [BLUE, rect(cx - 8 * s, cy - 36 * s, 16 * s, 9 * s, 3 * s)]] : [];
  return ink([...body, ...stripe], { white: 8, sw: 2.4 });
}

/** La lueur du gyrophare, qui clignote au-dessus du toit. */
export const beacon = (cx, cy, s) => `<circle cx="${r1(cx)}" cy="${r1(cy - 34 * s)}" r="${r1(13 * s)}" fill="${BLUE}" opacity=".35"/><circle cx="${r1(cx)}" cy="${r1(cy - 34 * s)}" r="${r1(7 * s)}" fill="#bae6fd"/>`;

/** La route du trajet : une bande sombre et ses pointillés, de (`x0`, `y`) à (`x1`, `y`). */
export const road = (x0, x1, y, col = '#475569') =>
  `<path d="M${x0} ${y}H${x1}" stroke="#fff" stroke-width="26" stroke-linecap="round"/><path d="M${x0} ${y}H${x1}" stroke="${INK}" stroke-width="21" stroke-linecap="round"/><path d="M${x0} ${y}H${x1}" stroke="${col}" stroke-width="16" stroke-linecap="round"/><path d="M${x0 + 10} ${y}H${x1 - 10}" stroke="#fff" stroke-width="2.6" stroke-dasharray="9 9"/>`;
