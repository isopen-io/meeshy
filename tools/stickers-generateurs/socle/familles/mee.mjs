// LE SOCLE DE MEE ET MEO (#24039, #24024) : le texte, l'heure, la position et le direct des cinq packs de Mee et
// Meo, dans la manière même de chacun (`mee-kit.mjs` lit le dessin du web) :
//
//   - les ÉMOTIONS (`mee-emotions`, `meo-emotions`) : le personnage en GRAND, qui joue la scène — il salue sa bulle,
//     sursaute à l'alarme, montre l'épingle, file vers toi ou applaudit le calendrier ;
//   - les MOMENTS (`mee-moments`, `meo-moments`) : la composition des Instants de Mee — le personnage réduit
//     (`INSTANT_AT`), un décor d'accessoires, et en bas le BANDEAU qui porte la donnée, son pictogramme sur le bord ;
//   - MEE & MEO (`mee-et-meo`) : les deux ensemble, face à face (`DUO_LEFT_AT`, `DUO_RIGHT_AT`), Mee à gauche.
//
// Chaque contenant (bulle, pancarte, bandeau, page de calendrier) se DIMENSIONNE sur sa ligne et reste dans la toile ;
// aucun ne bouge, aucun mouvement ne la quitte. La toile est celle du relevé, 240 × 240.
import { r1 } from '../kit.mjs';
import {
  INK, P, at, bezier, crestOf, datum, fitted, heartOf, hearts, holder, hummingbird, lead, many, meeDoc, onRim, routeKeyframes, shadow, sparkles,
  sunAt, uidOf,
} from './mee-kit.mjs';

const act = (roles) => ({ kind: 'action', roles });
const CONFETTI = ['#f43f5e', '#fbbf24', '#22d3ee', '#a78bfa', '#34d399'];
const TINT = { heure: '#fef3c7', position: '#dcfce7', trajet: '#e0f2fe', lettre: '#fffbeb', fete: '#fce7f3' };

/** Le personnage d'un Instant de Mee, sur la toile de 240 : `INSTANT_AT` (« translate(44 26) scale(.8) ») décalé de la marge. */
const INSTANT = { x: 64, y: 46, k: 0.8 };
/** Les deux personnages d'un duo : Mee à gauche, Meo à droite, retourné vers lui. */
const duo = (p, kind, poses, { y = 92, k = 0.68, inset = 22 } = {}) => {
  const uid = uidOf(p, kind);
  return `${hummingbird('mee', poses.mee, { x: inset, y, k, n: 1, uid })}${hummingbird('meo', poses.meo, { x: 240 - inset - 140 * k, y, k, n: 2, uid, flip: true })}`;
};

/** Les marques d'une sonnerie autour d'une horloge, qui clignotent. */
const ringing = (cx, cy, r) =>
  at(0, 0, [[-1, -0.55], [-1.05, -0.05], [1, -0.55], [1.05, -0.05]].map(([dx, dy]) => {
    const x = cx + dx * r;
    const y = cy + dy * r;
    return `<path d="M${r1(x)} ${r1(y)}l${r1(dx * 10)} ${r1(dy === -0.05 ? 0 : -8)}" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
  }).join(''), { role: 'p2' });

/** Une route de Mee : un ruban gris aux pointillés blancs. */
const road = (pts) => {
  const d = `M${pts[0].map(r1).join(' ')}C${pts.slice(1).map((pt) => pt.map(r1).join(' ')).join(' ')}`;
  return `<path d="${d}" fill="none" stroke="#cbd5e1" stroke-width="14" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="7 9"/>`;
};

/** Des confettis de Mee qui tombent, chacun décalé sur la boucle, sans jamais quitter la toile. */
const confetti = (spots, role = 'p1', period = 2.4) =>
  spots.map(([x, y], i) => at(x, y, `<g transform="rotate(${i * 37})">${P.confetti(CONFETTI[i % CONFETTI.length])}</g>`, { role, d: -(period * i) / spots.length })).join('');

/**
 * La page de calendrier : la reliure à la couleur de crête du personnage, deux anneaux, une page qui s'arrache, et
 * la ligne « J-3 » dessous. Sa largeur suit la ligne. Rend le dessin et le cadre de la ligne.
 */
function calendar(str, { cx, top, h, size, ink, band, lo = 14, hi = 226 }) {
  const { s, w } = fitted(str, size, 96);
  const width = Math.max(100, Math.min(136, w + 44));
  const x = Math.max(lo + width / 2, Math.min(hi - width / 2, cx));
  const x0 = x - width / 2;
  const x1 = x + width / 2;
  const bottom = top + h;
  const sheet = (dx, dy, fill, sw) => `<rect x="${r1(x0 + dx)}" y="${r1(top + dy)}" width="${r1(width)}" height="${r1(h)}" rx="14" fill="${fill}" stroke="${INK}" stroke-width="${sw}"/>`;
  const binding = `<path d="M${r1(x0 + 1.2)} ${r1(top + 30)}V${r1(top + 14)}Q${r1(x0 + 1.2)} ${r1(top + 1.2)} ${r1(x0 + 14)} ${r1(top + 1.2)}H${r1(x1 - 14)}Q${r1(x1 - 1.2)} ${r1(top + 1.2)} ${r1(x1 - 1.2)} ${r1(top + 14)}V${r1(top + 30)}Z" fill="${band}"/><path d="M${r1(x0)} ${r1(top + 30)}H${r1(x1)}" stroke="${INK}" stroke-width="2.4"/>`;
  const rings = [x0 + 24, x1 - 24].map((rx) => `<rect x="${r1(rx - 4)}" y="${r1(top - 10)}" width="8" height="22" rx="4" fill="#e2e8f0" stroke="${INK}" stroke-width="2"/>`).join('');
  const page = `<g style="transform-origin:${r1(x1)}px ${r1(top + 30)}px" class="page"><path d="M${r1(x0 + 3)} ${r1(top + 32)}H${r1(x1 - 3)}V${r1(bottom - 12)}Q${r1(x1 - 18)} ${r1(bottom - 4)} ${r1(x1 - 30)} ${r1(bottom - 3)}H${r1(x0 + 14)}Q${r1(x0 + 3)} ${r1(bottom - 3)} ${r1(x0 + 3)} ${r1(bottom - 14)}Z" fill="#fff" stroke="#e2e8f0" stroke-width="1.6"/></g>`;
  const outline = `<rect x="${r1(x0)}" y="${r1(top)}" width="${r1(width)}" height="${r1(h)}" rx="14" fill="none" stroke="${INK}" stroke-width="2.4"/>`;
  const frame = { x0, y0: top + 34, x1, y1: bottom - 6, rot: 0, cx: x, cy: (top + 34 + bottom - 6) / 2 };
  const text = datum(str, s, { x, cy: frame.cy, fill: ink });
  return { svg: `${sheet(4, 4, '#f1f5f9', 2)}${sheet(0, 0, '#fff', 0)}${page}${binding}${outline}${rings}`, text, frame };
}

/** L'arrachage d'une page : elle se soulève par son coin, s'envole d'un rien et s'efface, puis revient. */
const PAGE = '@keyframes mee-page{0%,50%{transform:rotate(0) translate(0,0);opacity:1}72%{transform:rotate(-14deg) translate(-4px,-8px);opacity:0}73%,96%{transform:rotate(0) translate(0,0);opacity:0}100%{opacity:1}}.mee-s .page{animation:mee-page 2.4s ease-in infinite}';

/** Le vol d'un personnage le long d'une route : il part, suit la courbe, se pose et s'efface avant de repartir. */
function flight(pts, { k, lift = 24 }) {
  const path = bezier(pts, 5);
  const half = (140 * k) / 2;
  const [x0, y0] = path[0];
  const keys = routeKeyframes('mee-route', path, { hold: 0.14 });
  const fade = '@keyframes mee-route-fade{0%{opacity:0}8%,86%{opacity:1}100%{opacity:0}}';
  const css = `${keys}${fade}.mee-s .route{animation:mee-route 4.8s ease-in-out infinite}.mee-s .route-fade{animation:mee-route-fade 4.8s linear infinite}`;
  return { css, origin: { x: x0 - half, y: y0 - half - lift } };
}

/* ============================================================== les ÉMOTIONS : le personnage, en grand */

const EMOTIONS = {
  texte(p) {
    const c = lead(p);
    const uid = uidOf(p, 'texte');
    const h = holder(p.texte, { cx: 140, cy: 52, size: 30, minW: 104, maxW: 208, padX: 36, padY: 30, tail: { at: 0, to: [96, 108] } });
    const pose = c === 'mee' ? { eyes: 'joy', beak: 'open', acc: ['blush'] } : { eyes: 'wink', beak: 'smile', acc: ['blush'] };
    const body = `${shadow(70, 226, 40)}${hummingbird(c, pose, { x: 6, y: 96, k: 0.9, uid })}${hearts('p1', [[196, 150], [212, 198]], 1.2, heartOf(c))}${sparkles('p2', [[206, 112], [150, 212], [190, 218]], 1.6)}${h.svg}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], wr1: ['waveR', 1.2], e1: ['blink', 2.4], p1: ['beat', 1.2], p2: ['twinkle', 1.2] }) }), frame: h.frame };
  },
  heure(p) {
    const c = lead(p);
    const uid = uidOf(p, 'heure');
    const h = holder('18:30', { cx: 120, cy: 200, size: 30, minW: 108, maxW: 150, fill: TINT.heure });
    const clock = at(172, 82, P.alarm(), { role: 'p1', s: 2.2 });
    const body = `${clock}${ringing(172, 82, 46)}${hummingbird(c, { eyes: 'wide', beak: 'o', acc: ['sweat'] }, { x: 2, y: 50, k: 0.86, uid })}${h.svg}${onRim(h.frame, P.clockFace(), 0.6, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['tremble', 0.4], wl1: ['flapL', 0.3], wr1: ['flapR', 0.3], p1: ['wiggle', 1.2], p2: ['flash', 1.2] }) }), frame: h.frame };
  },
  position(p) {
    const c = lead(p);
    const uid = uidOf(p, 'position');
    const h = holder('Paris', { cx: 120, cy: 200, size: 30, minW: 108, maxW: 196, fill: TINT.position });
    const pin = `${at(180, 124, `<ellipse rx="18" ry="5" fill="none" stroke="${crestOf(c)}" stroke-width="3"/>`, { role: 'p3' })}${shadow(180, 124, 16)}${at(180, 78, P.pin(crestOf(c)), { role: 'p1', s: 2.2 })}`;
    const body = `${pin}${hummingbird(c, { eyes: 'joy', beak: 'open' }, { x: 2, y: 52, k: 0.86, uid })}${h.svg}${onRim(h.frame, P.pin(crestOf(c)))}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], wr1: ['pointR', 2.4], e1: ['blink', 2.4], p1: ['float', 1.2], p3: ['ring', 1.2] }) }), frame: h.frame };
  },
  trajet(p) {
    const c = lead(p);
    const uid = uidOf(p, 'trajet');
    const pts = [[38, 150], [88, 150], [122, 104], [190, 102]];
    const k = 0.44;
    const { css, origin } = flight(pts, { k });
    const h = holder('2,4 km', { cx: 120, cy: 200, size: 30, minW: 112, maxW: 180, fill: TINT.trajet });
    const flyer = `<g class="route-fade"><g class="route">${hummingbird(c, { eyes: 'joy', beak: 'smile' }, { x: origin.x, y: origin.y, k, uid })}</g></g>`;
    const body = `${road(pts)}${at(36, 136, P.house(), { s: 0.8 })}${at(198, 76, P.pin(crestOf(c)), { role: 'p1', s: 1.4 })}${sparkles('p2', [[150, 52], [66, 70]], 1.6)}${flyer}${h.svg}${onRim(h.frame, P.car(), 0.42, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ wl1: ['flapL', 0.6], wr1: ['flapR', 0.6], p1: ['float', 2.4], p2: ['twinkle', 1.6] }), extra: css }), frame: h.frame };
  },
  rebours(p) {
    const c = lead(p);
    const uid = uidOf(p, 'rebours');
    const cal = calendar('J-3', { cx: 164, top: 44, h: 132, size: 56, ink: crestOf(c), band: crestOf(c) });
    const body = `${confetti([[34, 56], [70, 64], [104, 50], [218, 120], [56, 92]])}${shadow(58, 220, 36)}${cal.svg}${cal.text}${hummingbird(c, { eyes: 'star', beak: 'open', acc: ['party'] }, { x: 8, y: 100, k: 0.78, uid })}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['hops', 2.4], wl1: ['clapL', 0.8], wr1: ['clapR', 0.8], p1: ['fall', 2.4] }), extra: PAGE }), frame: cal.frame };
  },
};

/* ============================================================== les MOMENTS : la composition des Instants */

const BAND = { cy: 196, size: 28, minW: 120, maxW: 212, padX: 38, padY: 24 };
const instantBird = (p, kind, pose, place = INSTANT) => hummingbird(lead(p), pose, { ...place, uid: uidOf(p, kind) });

const MOMENTS = {
  texte(p) {
    const c = lead(p);
    const h = holder(p.texte, { ...BAND, cx: 120, fill: TINT.lettre, rx: 10 });
    const pose = c === 'mee' ? { eyes: 'heart', beak: 'smile' } : { eyes: 'wink', beak: 'smile' };
    const body = `${hearts('p2', [[40, 70], [36, 130], [210, 140]], 1.2, heartOf(c))}${instantBird(p, 'texte', pose)}${at(198, 64, P.envelope(c === 'mee' ? '#fff1f2' : '#ede9fe'), { role: 'p1', s: 0.9 })}${h.svg}${onRim(h.frame, P.heart(crestOf(c), 12), 0.7, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], e1: ['blink', 2.4], p1: ['float', 1.2], p2: ['beat', 1.2] }) }), frame: h.frame };
  },
  heure(p) {
    const c = lead(p);
    const h = holder('18:30', { ...BAND, cx: 120, fill: TINT.heure });
    const cup = `${at(200, 132, P.cup(), { s: 1.3 })}${many([[194, 106], [206, 104]], P.steamPuff(), 'p2', 2.4)}`;
    const pose = c === 'mee' ? { eyes: 'closed', beak: 'smile' } : { eyes: 'open', beak: 'smile' };
    const body = `${sunAt(40, 50, 'p1', 0.8)}${instantBird(p, 'heure', pose)}${cup}${h.svg}${onRim(h.frame, P.clockFace(), 0.62, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ p1: ['rays', 4.8], p2: ['steam', 2.4], b1: ['breathe', 2.4], e1: ['blink', 2.4] }) }), frame: h.frame };
  },
  position(p) {
    const c = lead(p);
    const h = holder('Paris', { ...BAND, cx: 120, fill: TINT.position });
    const land = `${at(46, 146, P.mountain(), { s: 0.7 })}${at(206, 136, P.tree(), { s: 0.9 })}`;
    const body = `${land}${instantBird(p, 'position', { eyes: 'joy', beak: 'open' })}${at(162, 40, P.pin(crestOf(c)), { role: 'p1', s: 1.1 })}${h.svg}${onRim(h.frame, P.pin(crestOf(c)))}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], wr1: ['waveR', 2.4], p1: ['float', 1.2], e1: ['blink', 2.4] }) }), frame: h.frame };
  },
  trajet(p) {
    const c = lead(p);
    const h = holder('2,4 km', { ...BAND, cx: 120, fill: TINT.trajet });
    const route = `<path d="M26 156Q120 136 208 152" fill="none" stroke="#cbd5e1" stroke-width="12" stroke-linecap="round"/><path d="M26 156Q120 136 208 152" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="7 9"/>`;
    const car = at(118, 136, P.car(), { role: 'p2', s: 0.8 });
    const body = `${route}${at(212, 128, P.pin(crestOf(c)), { role: 'p1', s: 0.9 })}${car}${instantBird(p, 'trajet', { eyes: 'joy', beak: 'open' }, { x: 78, y: 22, k: 0.7 })}${h.svg}${onRim(h.frame, P.car(), 0.42, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], wl1: ['flapL', 0.4], wr1: ['flapR', 0.4], p1: ['float', 1.2], p2: ['dash', 2.4] }) }), frame: h.frame };
  },
  rebours(p) {
    const c = lead(p);
    const h = holder('J-3', { ...BAND, cx: 120, fill: TINT.fete, ink: crestOf(c) });
    const party = `${at(38, 96, P.balloon('#f43f5e'), { role: 'p1' })}${at(64, 110, P.balloon('#fbbf24'), { role: 'p1', d: -1.2, s: 0.85 })}${at(202, 146, P.giftBox())}${at(202, 146, P.giftLid(), { role: 'p2' })}`;
    const body = `${party}${instantBird(p, 'rebours', { eyes: 'star', beak: 'open', acc: ['party'] })}${h.svg}${onRim(h.frame, P.hourglass(), 0.62, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ p1: ['sway', 2.4], p2: ['lid', 2.4], b1: ['hops', 2.4], e1: ['blink', 2.4] }) }), frame: h.frame };
  },
};

/* ============================================================== MEE & MEO : les deux, face à face */

const DUO = {
  texte(p) {
    const h = holder(p.texte, { cx: 120, cy: 46, size: 30, minW: 110, maxW: 212, padX: 36, padY: 30, tail: { at: 111, to: [120, 98] } });
    const birds = duo(p, 'texte', { mee: { eyes: 'heart', beak: 'open', acc: ['blush'] }, meo: { eyes: 'joy', beak: 'smile', acc: ['blush'] } }, { y: 92 });
    const body = `${shadow(70, 190, 30)}${shadow(170, 190, 30)}${birds}${hearts('p1', [[120, 140]], 1.2, '#e11d48')}${sparkles('p2', [[24, 90], [216, 90], [120, 210]], 1.6)}${h.svg}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], b2: ['float', 2.4, 1.2], wr1: ['waveR', 1.2], wr2: ['waveR', 1.2, 0.6], e1: ['blink', 2.4], e2: ['blink', 2.4, 1.2], p1: ['beat', 1.2], p2: ['twinkle', 1.2] }) }), frame: h.frame };
  },
  heure(p) {
    const h = holder('18:30', { cx: 120, cy: 202, size: 30, minW: 108, maxW: 150, fill: TINT.heure });
    const birds = duo(p, 'heure', { mee: { eyes: 'wide', beak: 'o' }, meo: { eyes: 'wide', beak: 'grit', acc: ['sweat'] } }, { y: 86 });
    const body = `${at(120, 52, P.alarm(), { role: 'p1', s: 1.9 })}${ringing(120, 52, 40)}${birds}${h.svg}${onRim(h.frame, P.clockFace(), 0.6, -2)}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['tremble', 0.4], b2: ['tremble', 0.4, 0.2], p1: ['wiggle', 1.2], p2: ['flash', 1.2] }) }), frame: h.frame };
  },
  position(p) {
    const h = holder('Paris', { cx: 120, cy: 202, size: 30, minW: 108, maxW: 200, fill: TINT.position });
    const pin = `${at(120, 106, '<ellipse rx="16" ry="4.5" fill="none" stroke="#e11d48" stroke-width="3"/>', { role: 'p3' })}${at(120, 62, P.pin('#e11d48'), { role: 'p1', s: 1.9 })}`;
    const birds = duo(p, 'position', { mee: { eyes: 'joy', beak: 'open' }, meo: { eyes: 'joy', beak: 'smile' } }, { y: 86 });
    const body = `${pin}${birds}${h.svg}${onRim(h.frame, P.pin('#e11d48'))}${h.text}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['float', 2.4], b2: ['float', 2.4, 1.2], wr1: ['pointR', 2.4], wr2: ['pointR', 2.4, 0.6], p1: ['float', 1.2], p3: ['ring', 1.2] }) }), frame: h.frame };
  },
  rebours(p) {
    const cal = calendar('J-3', { cx: 120, top: 18, h: 104, size: 50, ink: '#e11d48', band: '#7c3aed' });
    const birds = duo(p, 'rebours', { mee: { eyes: 'star', beak: 'open', acc: ['party'] }, meo: { eyes: 'joy', beak: 'open', acc: ['party'] } }, { y: 124, k: 0.6, inset: 14 });
    const body = `${confetti([[30, 52], [210, 56], [120, 140]])}${shadow(56, 214, 28)}${shadow(184, 214, 28)}${cal.svg}${cal.text}${birds}`;
    return { svg: meeDoc({ body, motion: act({ b1: ['hops', 2.4], b2: ['hops', 2.4, 1.2], wl1: ['clapL', 0.8], wr1: ['clapR', 0.8], wl2: ['clapL', 0.8, 0.4], wr2: ['clapR', 0.8, 0.4], p1: ['fall', 2.4] }), extra: PAGE }), frame: cal.frame };
  },
};

const SCENES = { emotions: EMOTIONS, moments: MOMENTS, duo: DUO };
const draw = (kind) => (p) => SCENES[p.manner][kind](p);
const KINDS = ['texte', 'heure', 'position', 'trajet', 'rebours'];

/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
export const MEE = Object.fromEntries(KINDS.map((kind) => [kind, (p) => draw(kind)(p).svg]));
export const MEE_CADRES = Object.fromEntries(KINDS.map((kind) => [kind, (p) => draw(kind)(p).frame]));
