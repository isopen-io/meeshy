// LES PEAUX DU SOCLE MOQUEUR (#24037) : les dix-sept manières des packs moqueurs (`moqueurs/generateur/mskins.mjs`)
// — la case de BD qui explose, la pancarte du bonhomme de neige, le laser, la découpe laser, le tag sur le mur, la
// tache de peinture, le cahier au crayon de sel, la calligraphie, le papier scotché, l'écran qui bugue, le griffonnage
// au feutre rouge, le tampon, la glace, le givre, la chaleur qui fait fondre, les flammes, et l'étiquette des moqueurs
// dessinés —, chacune devenue un CONTENANT qui se dimensionne sur la ligne de donnée qu'il porte.
//
// Une peau rend, autour de la boîte de la ligne (`b` : x0, y0, x1, y1, cx, cy, w, h), ce qui est DESSOUS (le
// contenant, immobile : c'est sur lui que le client réécrit) et ce qui est DESSUS (ce qui bouge : éclats, gouttes,
// flocons, faisceau, couronne). Elle déclare sa police, l'encre de la ligne, ses marges de dessin autour de la boîte
// (`mx`, `my` : haut, bas) et, pour le bonhomme, la place qu'il prend à côté de sa pancarte (`aside`). Une police
// dont le zéro et le O sont un même glyphe (Bebas Neue) nomme sa police des CHIFFRES (`digits`) : sans elle, le
// relevé lirait « 18:3O ».
import { INK, brushD, nibD, spline, torn } from '../../fait-main/kit.mjs';
import { rect } from '../../animes/generateur/draw.mjs';
import { r1 } from '../kit.mjs';
import { SUN, flake, ink, snowman, stickArm } from './moqueurs-dessins.mjs';

const pt = ([x, y]) => `${r1(x)} ${r1(y)}`;
const closed = (pts) => `M${pts.map(pt).join('L')}Z`;
const smooth = (pts) => `${closed(spline(pts, 5, true))}`;
/** Un rectangle aux coins ronds, en tracé : `<rect>` n'est pas lu par tous les lecteurs du catalogue. */
export const rrect = (x0, y0, x1, y1, r) => {
  const q = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  return `M${r1(x0 + q)} ${r1(y0)}H${r1(x1 - q)}Q${r1(x1)} ${r1(y0)} ${r1(x1)} ${r1(y0 + q)}V${r1(y1 - q)}Q${r1(x1)} ${r1(y1)} ${r1(x1 - q)} ${r1(y1)}H${r1(x0 + q)}Q${r1(x0)} ${r1(y1)} ${r1(x0)} ${r1(y1 - q)}V${r1(y0 + q)}Q${r1(x0)} ${r1(y0)} ${r1(x0 + q)} ${r1(y0)}Z`;
};
const path = (d, attrs) => `<path d="${d}" ${attrs}/>`;
const g = (cls, inner, style = '') => `<g class="${cls}"${style ? ` style="${style}"` : ''}>${inner}</g>`;

/**
 * Une super-ellipse autour de la boîte, qui en CONTIENT les coins : `|x/A|^6 + |y/B|^6 = 1` passe à 0,89·A sur la
 * diagonale, donc A = (w/2)/0,88 + marge. `wob` la fait trembler, `spikes` en fait une explosion de BD.
 */
function around(b, { m = 4, n = 36, wob = 0, rnd = Math.random, spikes = 0, turn = 1, start = 0 }) {
  const A = b.w / 2 / 0.88 + m;
  const B = b.h / 2 / 0.88 + m;
  const sgn = (v, e) => Math.sign(v) * Math.abs(v) ** e;
  return Array.from({ length: Math.round(n * turn) }, (_, i) => {
    const t = start + (i / n) * Math.PI * 2;
    const x = sgn(Math.cos(t), 1 / 3) * A;
    const y = sgn(Math.sin(t), 1 / 3) * B;
    const extra = (spikes && i % 2 === 0 ? spikes : 0) + (wob ? (rnd() - 0.5) * wob * Math.min(A, B) : 0);
    const k = 1 + extra / Math.hypot(x, y);
    return [b.cx + x * k, b.cy + y * k];
  });
}

/* ------------------------------------------------------------------ les éclats, les gouttes, les flocons */

const star4 = (x, y, r, col, sw = 2) => path(`M${r1(x)} ${r1(y - r)}Q${r1(x + r * 0.18)} ${r1(y - r * 0.18)} ${r1(x + r)} ${r1(y)}Q${r1(x + r * 0.18)} ${r1(y + r * 0.18)} ${r1(x)} ${r1(y + r)}Q${r1(x - r * 0.18)} ${r1(y + r * 0.18)} ${r1(x - r)} ${r1(y)}Q${r1(x - r * 0.18)} ${r1(y - r * 0.18)} ${r1(x)} ${r1(y - r)}Z`, `fill="${col}" stroke="${INK}" stroke-width="${sw}" stroke-linejoin="round"`);
const dropD = (x, y, r) => `M${r1(x)} ${r1(y - r * 1.4)}Q${r1(x + r)} ${r1(y - r * 0.1)} ${r1(x + r * 0.8)} ${r1(y + r * 0.5)}Q${r1(x)} ${r1(y + r * 1.3)} ${r1(x - r * 0.8)} ${r1(y + r * 0.5)}Q${r1(x - r)} ${r1(y - r * 0.1)} ${r1(x)} ${r1(y - r * 1.4)}Z`;
const dropOf = (x, y, r, col, sw = 2) => path(dropD(x, y, r), `fill="${col}" stroke="${INK}" stroke-width="${sw}" stroke-linejoin="round"`);
const dot = (x, y, r, col, extra = '') => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" fill="${col}"${extra}/>`;
/** Les traits d'action d'une case de BD, autour d'un coin, vers l'extérieur. */
const burstLines = (x, y, dx, dy) => [0, 1, 2].map((i) => {
  const a = Math.atan2(dy, dx) + (i - 1) * 0.42;
  return path(`M${r1(x + Math.cos(a) * 4)} ${r1(y + Math.sin(a) * 4)}L${r1(x + Math.cos(a) * 13)} ${r1(y + Math.sin(a) * 13)}`, `stroke="${INK}" stroke-width="3" stroke-linecap="round"`);
}).join('');

/* ------------------------------------------------------------------ les peaux */

/** La case de BD (`bd`) : l'explosion jaune, son ombre d'encre, les traits d'action et les « pow » aux coins. */
const bd = {
  font: 'bangers', ink: '#dc2626', padX: 34, padY: 16, mx: 24, my: [24, 24], swell: true, rot: -4,
  draw(b, rnd) {
    const pts = around(b, { m: 4, n: 34, spikes: 15 });
    const shadow = path(closed(pts.map(([x, y]) => [x + 3, y + 4])), `fill="${INK}"`);
    const burst = path(closed(pts), `fill="#facc15" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"`);
    const inner = path(closed(around(b, { m: 0, n: 34, spikes: 6 })), `fill="#fde047" opacity=".7"`);
    const corners = [[b.x0 - 14, b.y0 - 12, -1, -1], [b.x1 + 14, b.y1 + 12, 1, 1]];
    const front = g('flash', corners.map(([x, y, dx, dy]) => burstLines(x, y, dx, dy)).join('')) + g('tw', star4(b.x1 + 6, b.y0 - 14, 7, '#fff')) + g('tw2', star4(b.x0 - 4, b.y1 + 14, 6, '#fff'));
    return { back: shadow + burst + inner, front };
  },
};

/** La pancarte du bonhomme (`bonhomme`) : le bonhomme de neige la tient, des flocons tombent autour. */
const bonhomme = {
  font: 'permanent-marker', ink: INK, padX: 30, padY: 16, mx: 10, my: [10, 34], aside: 54, rot: 2,
  draw(b, rnd, p) {
    const sign = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 9), `fill="#fef3c7" stroke="${INK}" stroke-width="3" stroke-linejoin="round"`);
    const grain = [b.y0 - 1, b.y1 + 1].map((y) => path(`M${r1(b.x0 + 4)} ${r1(y)}H${r1(b.x1 - 4)}`, `stroke="#e7c98a" stroke-width="1.6" stroke-linecap="round"`)).join('');
    const nails = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => dot(x, y, 2.2, '#a16207')).join('');
    const base = b.y1 + 30;
    const sx = b.x0 - 32;
    const man = snowman(sx, base, 0.6, p.snow ?? 'joie', p.scarf ?? '#2563eb');
    const arm = stickArm(sx + 16, base - 34, b.x0 - 4, b.cy + 6);
    const flakes = g('tw', flake(b.x1 + 2, b.y1 + 20, 5)) + g('tw2', flake(sx - 12, base - 74, 4));
    return { back: `<g class="wig">${man}${arm}</g>${sign}${grain}${nails}`, front: flakes };
  },
};

/** Le laser (`laser`) : le panneau de nuit au liseré vert, le rayon qui balaie dessous, les bornes qui clignotent. */
const laser = {
  font: 'bebas-neue', digits: 'orbitron-800', ink: '#f7fee7', padX: 34, padY: 18, mx: 14, my: [14, 14], rot: 0,
  draw(b) {
    const glow = path(rrect(b.x0 - 8, b.y0 - 8, b.x1 + 8, b.y1 + 8, 12), `fill="none" stroke="#a3e635" stroke-width="9" opacity=".22"`);
    const panel = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 10), `fill="#0b1020" stroke="#a3e635" stroke-width="3"`);
    const beam = path(`M${r1(b.x0 + 4)} ${r1(b.y1 - 2)}H${r1(b.x1 - 4)}`, `stroke="#a3e635" stroke-width="2" opacity=".7"`);
    const run = b.w - 8;
    const css = `@keyframes scanx{0%,100%{transform:translateX(0)}50%{transform:translateX(${r1(run)}px)}}.scanx{animation:scanx 2.4s ease-in-out infinite}`;
    const spot = g('scanx', dot(b.x0 + 4, b.y1 - 2, 3.4, '#ecfccb') + dot(b.x0 + 4, b.y1 - 2, 7, '#a3e635', ' opacity=".35"'));
    const ends = [[b.x0 - 12, b.y0 - 12], [b.x1 + 12, b.y0 - 12], [b.x0 - 12, b.y1 + 12], [b.x1 + 12, b.y1 + 12]];
    return { back: glow + panel + beam, front: spot + g('blink', ends.map(([x, y]) => dot(x, y, 3.6, '#a3e635')).join('')), css };
  },
};

/** La découpe laser (`laserCut`) : la plaque sombre, le faisceau diagonal qui la traverse en étincelant. */
const laserCut = {
  font: 'anton', ink: '#fde68a', padX: 30, padY: 18, mx: 12, my: [14, 14], rot: -2,
  draw(b) {
    const panel = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 6), `fill="#111827" stroke="#fde68a" stroke-width="2.4"`);
    const cut = [b.x0 + 10, b.x1 - 10].map((x) => path(`M${r1(x)} ${r1(b.y0 - 2)}V${r1(b.y0 + 3)}`, `stroke="#fde68a" stroke-width="2" opacity=".6"`)).join('');
    const run = b.w / 2 - 8;
    const css = `@keyframes sweep{0%{transform:translateX(${r1(-run)}px);opacity:0}15%{opacity:1}85%{opacity:1}100%{transform:translateX(${r1(run)}px);opacity:0}}.sweep{animation:sweep 1.2s linear infinite}`;
    const beam = `M${r1(b.cx - 10)} ${r1(b.y0 - 10)}L${r1(b.cx + 10)} ${r1(b.y1 + 10)}`;
    const ray = g('sweep', path(beam, `stroke="#bae6fd" stroke-width="7" stroke-linecap="round" opacity=".45"`) + path(beam, `stroke="#fff" stroke-width="2" stroke-linecap="round"`) + star4(b.cx + 10, b.y1 + 10, 4, '#fde68a', 1.4));
    return { back: panel + cut, front: ray, css };
  },
};

/** Le tag (`tag`) : le mur de briques, la peinture qui coule, la couronne du graffeur, les postillons de la bombe. */
const tag = {
  font: 'knewave', ink: '#fb923c', padX: 32, padY: 18, mx: 14, my: [30, 34], rot: -3,
  draw(b, rnd) {
    const wall = path(rrect(b.x0 - 8, b.y0 - 6, b.x1 + 8, b.y1 + 6, 5), `fill="#3f3f46" stroke="${INK}" stroke-width="3"`);
    const rows = Math.max(2, Math.round((b.h + 12) / 12));
    const bricks = Array.from({ length: rows - 1 }, (_, i) => {
      const y = b.y0 - 6 + ((i + 1) * (b.h + 12)) / rows;
      const shift = i % 2 ? 0 : 11;
      const joints = Array.from({ length: Math.floor((b.w + 16) / 22) }, (_, j) => b.x0 - 8 + shift + j * 22 + 11).filter((x) => x < b.x1 + 6).map((x) => `M${r1(x)} ${r1(y - (b.h + 12) / rows)}V${r1(y)}`).join('');
      return path(`M${r1(b.x0 - 6)} ${r1(y)}H${r1(b.x1 + 6)}${joints}`, `stroke="#52525b" stroke-width="1.6"`);
    }).join('');
    const drips = [0.22, 0.58, 0.84].map((f, i) => {
      const x = b.x0 + b.w * f;
      const len = 8 + i * 4;
      return path(`M${r1(x - 3)} ${r1(b.y1 + 4)}V${r1(b.y1 + 4 + len)}Q${r1(x)} ${r1(b.y1 + 8 + len)} ${r1(x + 3)} ${r1(b.y1 + 4 + len)}V${r1(b.y1 + 4)}Z`, `fill="#fb923c"`);
    }).join('');
    const crownX = b.x1 - 16;
    const crownY = b.y0 - 10;
    const crown = path(`M${r1(crownX - 13)} ${r1(crownY)}L${r1(crownX - 15)} ${r1(crownY - 14)}L${r1(crownX - 6)} ${r1(crownY - 6)}L${r1(crownX)} ${r1(crownY - 16)}L${r1(crownX + 6)} ${r1(crownY - 6)}L${r1(crownX + 15)} ${r1(crownY - 14)}L${r1(crownX + 13)} ${r1(crownY)}Z`, `fill="none" stroke="#fb923c" stroke-width="3.4" stroke-linejoin="round"`);
    const spray = Array.from({ length: 6 }, () => dot(b.x0 - 4 + rnd() * 26, b.y0 - 12 - rnd() * 10, 1.4 + rnd() * 1.8, '#fb923c')).join('');
    const fall = g('drop', dot(b.x0 + b.w * 0.58, b.y1 + 18, 2.6, '#fb923c'));
    return { back: wall + bricks + drips, front: g('bob', crown) + g('tw', spray) + fall };
  },
};

/** La peinture (`peinture`) : une tache franche à contour d'encre, et les éclaboussures qui palpitent. */
const peinture = {
  font: 'knewave', ink: INK, padX: 30, padY: 18, mx: 18, my: [18, 18], swell: true, rot: -3,
  draw(b, rnd, p) {
    const col = p.paint ?? '#4ade80';
    const blob = smooth(around(b, { m: 6, n: 12, wob: 0.12, rnd }));
    const splats = [[b.x0 - 12, b.y0 - 8, 5], [b.x1 + 14, b.y1 + 6, 6], [b.x1 + 6, b.y0 - 14, 3.4], [b.x0 - 4, b.y1 + 14, 3]];
    const front = splats.map(([x, y, r], i) => g(i % 2 ? 'pop2' : 'pop', dot(x, y, r, col, ` stroke="${INK}" stroke-width="2"`))).join('');
    return { back: path(blob, `fill="${col}" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"`), front };
  },
};

/** Le crayon de sel (`sel`) : la page de cahier, sa marge rouge, le zigzag qui souligne et le crayon qui gribouille. */
const sel = {
  font: 'rock-salt', ink: '#1d4ed8', scale: 0.78, padX: 30, padY: 18, mx: 28, my: [10, 24], rot: -2,
  draw(b) {
    const page = path(rrect(b.x0 - 6, b.y0 - 8, b.x1 + 6, b.y1 + 16, 4), `fill="#fff" stroke="#94a3b8" stroke-width="1.8"`);
    const ruled = Array.from({ length: Math.floor((b.h + 22) / 11) }, (_, i) => `M${r1(b.x0 - 4)} ${r1(b.y0 - 2 + i * 11)}H${r1(b.x1 + 4)}`).join('');
    const lines = path(ruled, `stroke="#bfdbfe" stroke-width="1.2"`) + path(`M${r1(b.x0 + 4)} ${r1(b.y0 - 6)}V${r1(b.y1 + 14)}`, `stroke="#fca5a5" stroke-width="1.6"`);
    const teeth = Math.max(4, Math.round(b.w / 12));
    const zig = Array.from({ length: teeth + 1 }, (_, i) => [b.x0 + 8 + ((b.w - 16) * i) / teeth, b.y1 + 8 + (i % 2 ? -3.4 : 3.4)]);
    const underline = path(`M${zig.map(pt).join('L')}`, `fill="none" stroke="#ef4444" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`);
    const px = b.x1 + 4;
    const py = b.y1 + 2;
    const pencil = path(`M${r1(px)} ${r1(py)}l6 -4l14 -18l-6 -4l-14 18z`, `fill="#facc15" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"`) + path(`M${r1(px)} ${r1(py)}l6 -4l-4 -3z`, `fill="${INK}"`);
    return { back: page + lines + underline, front: g('wig', pencil) };
  },
};

/** La calligraphie (`calli`) : la carte crème, le paraphe à la plume sous la ligne, les étoiles qui scintillent. */
const calli = {
  font: 'caveat-brush', ink: '#7c3aed', padX: 30, padY: 16, mx: 14, my: [16, 22], rot: -2,
  draw(b) {
    const card = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 16, 12), `fill="#fffbeb" stroke="#c4b5fd" stroke-width="2.2"`);
    const swash = spline([[b.x0 + 6, b.y1 + 8], [b.cx - b.w * 0.2, b.y1 + 11], [b.cx + b.w * 0.2, b.y1 + 5], [b.x1 - 4, b.y1 + 9]], 8);
    const paraphe = path(nibD(swash, { w: 5, ang: -0.9 }), `fill="#7c3aed"`);
    const front = g('tw', star4(b.x1 + 4, b.y0 - 8, 8, SUN)) + g('tw2', star4(b.x0 - 6, b.y0 + 2, 5, '#fde68a', 1.6));
    return { back: card + paraphe, front };
  },
};

/** Le papier (`papier`) : la feuille déchirée, scotchée en haut, et le gribouillis qui s'agite à côté. */
const papier = {
  font: 'permanent-marker', ink: INK, padX: 30, padY: 18, mx: 26, my: [18, 14], rot: 3,
  draw(b, rnd) {
    const sheet = path(torn(b.x0 - 8, b.y0 - 8, b.w + 16, b.h + 16, rnd, 2, 8), `fill="#fff" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"`);
    const tape = path(rrect(b.cx - 18, b.y0 - 15, b.cx + 18, b.y0 - 3, 2), `fill="#e2e8f0" stroke="#94a3b8" stroke-width="1.4" opacity=".92" transform="rotate(-4 ${r1(b.cx)} ${r1(b.y0 - 9)})"`);
    const marks = path(`M${r1(b.x1 + 6)} ${r1(b.y0 - 2)}l4 -10M${r1(b.x1 + 12)} ${r1(b.y0 + 2)}l7 -7`, `stroke="${INK}" stroke-width="3" stroke-linecap="round"`);
    return { back: sheet + tape, front: g('wig', marks) };
  },
};

/** L'écran qui bugue (`glitch`) : l'écran sombre et ses lignes, les barres cyan et magenta qui sautent. */
const glitch = {
  font: 'bebas-neue', digits: 'share-tech-mono', ink: '#f8fafc', padX: 32, padY: 18, mx: 14, my: [10, 10], rot: 0,
  draw(b, rnd) {
    const screen = path(rrect(b.x0 - 8, b.y0 - 6, b.x1 + 8, b.y1 + 6, 6), `fill="#0f172a" stroke="#475569" stroke-width="2.4"`);
    const scan = path(Array.from({ length: Math.floor((b.h + 8) / 4) }, (_, i) => `M${r1(b.x0 - 6)} ${r1(b.y0 - 4 + i * 4)}H${r1(b.x1 + 6)}`).join(''), `stroke="#fff" stroke-width=".8" opacity=".06"`);
    const bars = [
      ['glit', '#22d3ee', b.x0 - 12, b.y0 + b.h * 0.2, 18], ['glit2', '#e879f9', b.x1 - 6, b.y0 + b.h * 0.62, 18],
      ['glit2', '#22d3ee', b.x1 - 2, b.y0 - 9, 12], ['glit', '#e879f9', b.x0 + 4, b.y1 + 5, 14],
    ];
    const front = bars.map(([cls, col, x, y, w]) => g(cls, path(rrect(x, y, x + w, y + 4, 1), `fill="${col}"`))).join('') + g('glit', dot(b.x0 + b.w * (0.3 + rnd() * 0.4), b.y0 - 2, 1.6, '#22d3ee'));
    return { back: screen + scan, front };
  },
};

/** Le griffonnage (`griffon`) : le feutre rouge tourne deux fois autour de la ligne, une flèche la désigne. */
const griffon = {
  font: 'gochi-hand', ink: INK, padX: 30, padY: 16, mx: 14, my: [20, 14], swell: true, rot: -2,
  draw(b, rnd) {
    const paper = path(rrect(b.x0 - 4, b.y0 - 4, b.x1 + 4, b.y1 + 4, 14), `fill="#fff"`);
    const loop = around(b, { m: 6, n: 22, wob: 0.07, rnd, turn: 1.18, start: -2.4 }).map(([x, y], i) => [x, y + i * 0.15]);
    const scribble = path(brushD(spline(loop, 6), { w: 4.4, a: 0.3, b: 0.2, wob: 0.18 }), `fill="#e11d48"`);
    const ax = b.x1 + 4;
    const ay = b.y0 - 6;
    const arrow = path(brushD(spline([[ax + 16, ay - 14], [ax + 10, ay - 4], [ax + 2, ay + 2]], 6), { w: 3.6, a: 0.4, b: 0.5 }), `fill="#e11d48"`) + path(`M${r1(ax + 1)} ${r1(ay + 3)}l9 -1l-5 -8z`, `fill="#e11d48"`);
    return { back: paper + scribble, front: g('poke', arrow) };
  },
};

/** Le tampon (`tampon`) : le cadre double à l'encre verte, ses éclaboussures, et le tampon encreur qui frappe. */
const tampon = {
  font: 'anton', ink: '#15803d', padX: 30, padY: 18, mx: 16, my: [30, 12], rot: -6,
  draw(b, rnd) {
    const frame = path(rrect(b.x0 - 8, b.y0 - 8, b.x1 + 8, b.y1 + 8, 8), `fill="#f0fdf4" stroke="#15803d" stroke-width="4.6"`) + path(rrect(b.x0 - 3, b.y0 - 3, b.x1 + 3, b.y1 + 3, 5), `fill="none" stroke="#15803d" stroke-width="1.8"`);
    const specks = Array.from({ length: 5 }, () => dot(b.x0 - 6 + rnd() * (b.w + 12), rnd() > 0.5 ? b.y1 + 11 : b.y0 - 11, 0.8 + rnd() * 1.2, '#15803d', ' opacity=".55"')).join('');
    const sx = b.x1 - 4;
    const sy = b.y0 - 14;
    const stamp = ink([['#b45309', rect(sx - 6, sy - 16, 12, 10, 5)], ['#78350f', rect(sx - 3, sy - 7, 6, 6, 1)], ['#78350f', rect(sx - 11, sy - 2, 22, 7, 2)], ['#15803d', rect(sx - 10, sy + 5, 20, 3, 1)]], { white: 6, sw: 2 });
    return { back: frame + specks, front: g('stamp', stamp) };
  },
};

/** La glace (`glace`) : le bloc de glace, la neige sur le dessus, les stalactites et la goutte qui tombe. */
const glace = {
  font: 'bungee', ink: '#0c4a6e', scale: 0.82, padX: 30, padY: 18, mx: 18, my: [22, 34], rot: -2,
  draw(b) {
    const block = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 8, 10), `fill="#e0f2fe" stroke="#0c4a6e" stroke-width="3"`);
    const shine = path(`M${r1(b.x0 - 1)} ${r1(b.y0 + 10)}l8 -9M${r1(b.x0 - 1)} ${r1(b.y0 + 20)}l14 -15`, `stroke="#fff" stroke-width="3" stroke-linecap="round"`);
    const bumps = Math.max(3, Math.round((b.w + 16) / 22));
    const step = (b.w + 16) / bumps;
    const cap = `M${r1(b.x0 - 8)} ${r1(b.y0 - 5)}${Array.from({ length: bumps }, (_, i) => `Q${r1(b.x0 - 8 + step * (i + 0.5))} ${r1(b.y0 - 18 - (i % 2) * 3)} ${r1(b.x0 - 8 + step * (i + 1))} ${r1(b.y0 - 5)}`).join('')}Z`;
    const snow = path(cap, `fill="#fff" stroke="#0c4a6e" stroke-width="2.4" stroke-linejoin="round"`);
    const icicles = [0.16, 0.42, 0.7, 0.9].map((f, i) => {
      const x = b.x0 + b.w * f;
      return path(`M${r1(x - 5)} ${r1(b.y1 + 7)}L${r1(x)} ${r1(b.y1 + 16 + (i % 2) * 5)}L${r1(x + 5)} ${r1(b.y1 + 7)}Z`, `fill="#bae6fd" stroke="#0c4a6e" stroke-width="2" stroke-linejoin="round"`);
    }).join('');
    const drip = g('drop', dropOf(b.x0 + b.w * 0.42, b.y1 + 19, 2.6, '#7dd3fc', 1.4));
    const flakes = g('tw', flake(b.x1 + 10, b.y0 - 14, 5)) + g('tw2', flake(b.x0 - 12, b.y1 + 2, 4.4));
    return { back: block + shine + snow + icicles, front: drip + flakes };
  },
};

/** Le givre (`givre`) : la carte givrée, ses cristaux aux coins, et les flocons qui descendent. */
const givre = {
  font: 'cabin-sketch-700', ink: '#0369a1', padX: 30, padY: 18, mx: 16, my: [18, 16], rot: 2,
  draw(b) {
    const card = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 12), `fill="#f0f9ff" stroke="#38bdf8" stroke-width="3"`);
    const crystal = (x, y, dx, dy) => path(`M${r1(x)} ${r1(y)}l${r1(dx * 9)} ${r1(dy * 9)}M${r1(x + dx * 4)} ${r1(y + dy * 4)}l${r1(dx * 4)} ${r1(-dy * 1)}M${r1(x + dx * 4)} ${r1(y + dy * 4)}l${r1(-dx * 1)} ${r1(dy * 4)}`, `stroke="#7dd3fc" stroke-width="1.8" stroke-linecap="round"`);
    const frost = [[b.x0 - 2, b.y0 - 2, 1, 1], [b.x1 + 2, b.y0 - 2, -1, 1], [b.x0 - 2, b.y1 + 2, 1, -1], [b.x1 + 2, b.y1 + 2, -1, -1]].map(([x, y, dx, dy]) => crystal(x, y, dx, dy)).join('');
    const front = g('fall', flake(b.x0 + 8, b.y0 - 14, 4.4)) + g('fall2', flake(b.x1 - 10, b.y0 - 12, 3.6)) + g('tw', flake(b.x1 + 10, b.y1 + 4, 4));
    return { back: card + frost, front };
  },
};

/** La chaleur (`chaleur`) : la plaque qui fond par le bas, les vagues de chaleur qui montent, la sueur qui perle. */
const chaleur = {
  font: 'anton', ink: '#7f1d1d', padX: 30, padY: 18, mx: 16, my: [26, 32], rot: -2,
  draw(b) {
    const plate = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 12), `fill="#fcd34d" stroke="#7f1d1d" stroke-width="3"`);
    const melt = [0.18, 0.5, 0.78].map((f, i) => {
      const x = b.x0 + b.w * f;
      const len = 9 + (i % 2) * 6;
      return g(i % 2 ? 'drip2' : 'drip', path(`M${r1(x - 6)} ${r1(b.y1 + 4)}V${r1(b.y1 + 4 + len)}Q${r1(x)} ${r1(b.y1 + 11 + len)} ${r1(x + 6)} ${r1(b.y1 + 4 + len)}V${r1(b.y1 + 4)}Z`, `fill="#f59e0b" stroke="#7f1d1d" stroke-width="2.2" stroke-linejoin="round"`));
    }).join('');
    const band = path(rrect(b.x0 - 4, b.y1 - 2, b.x1 + 4, b.y1 + 5, 3), `fill="#f59e0b"`);
    const wave = (x, cls) => g(cls, path(`M${r1(x)} ${r1(b.y0 - 8)}q-5 -4 0 -8t0 -8`, `fill="none" stroke="#fb923c" stroke-width="3" stroke-linecap="round"`));
    const front = wave(b.cx - 22, 'rise') + wave(b.cx, 'rise2') + wave(b.cx + 22, 'rise') + g('drop', dropOf(b.x1 + 8, b.y0 + 4, 3, '#7dd3fc', 1.4));
    return { back: band + plate + melt, front };
  },
};

/** Les flammes (`flammes`) : la plaque crème, et derrière elle les flammes qui lèchent son bord, les braises. */
const flammes = {
  font: 'luckiest-guy', ink: '#9a3412', padX: 30, padY: 18, mx: 12, my: [32, 10], rot: -3,
  draw(b) {
    const n = Math.max(4, Math.round(b.w / 24));
    const cols = ['#ef4444', '#f97316', '#facc15'];
    const flames = Array.from({ length: n }, (_, i) => {
      const x = b.x0 + 4 + ((b.w - 8) * (i + 0.5)) / n;
      const hgt = 20 + ((i * 7) % 3) * 5;
      const w = Math.min(14, b.w / n / 1.4 + 4);
      const d = `M${r1(x - w)} ${r1(b.y0)}Q${r1(x - w)} ${r1(b.y0 - hgt * 0.6)} ${r1(x)} ${r1(b.y0 - hgt)}Q${r1(x + w * 0.4)} ${r1(b.y0 - hgt * 0.45)} ${r1(x + w)} ${r1(b.y0)}Z`;
      return g(i % 2 ? 'flick2' : 'flick', path(d, `fill="${cols[i % 3]}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"`));
    }).join('');
    const plate = path(rrect(b.x0 - 6, b.y0 - 6, b.x1 + 6, b.y1 + 6, 10), `fill="#fef3c7" stroke="#9a3412" stroke-width="3.4"`);
    const embers = g('rise', dot(b.x0 - 4, b.y0 - 10, 2.2, '#f97316')) + g('rise2', dot(b.x1 + 6, b.y0 - 16, 1.8, '#facc15'));
    return { back: flames + plate, front: embers };
  },
};

/** L'étiquette des moqueurs dessinés (`illus`) : la pilule à contour d'encre et liseré blanc, ses étincelles. */
const illus = {
  font: 'bangers', ink: INK, padX: 32, padY: 16, mx: 18, my: [14, 12], rot: -3,
  draw(b, rnd, p) {
    const hh = b.h + 8;
    const pill = ink([[p.pill ?? SUN, rect(b.x0 - 4, b.y0 - 4, b.w + 8, hh, hh / 2)]], { white: 8, sw: 2.6 });
    const front = g('tw', star4(b.x1 + 8, b.y0 - 6, 7, '#fff')) + g('tw2', star4(b.x0 - 8, b.y1 + 4, 5, '#fde68a', 1.6));
    return { back: pill, front };
  },
};

export const SKINS = { bd, bonhomme, laser, laserCut, tag, peinture, sel, calli, papier, glitch, griffon, tampon, glace, givre, chaleur, flammes, illus };
