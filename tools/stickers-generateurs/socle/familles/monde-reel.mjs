// LE SOCLE DU « MONDE RÉEL » (#24036) : le texte, l'heure, la position et le direct des huit packs du monde réel,
// tracés par le moteur de manières de `nets/draw.mjs` — un dessin est une liste de parties en points, et la MANIÈRE
// du pack décide comment les tracer : aplat, trait d'encre (lavis décalé), papier découpé (ombre portée, teintes
// passées), bombe (couleurs vives, coulures, postillons), craie (sur l'ardoise) ou néon (tubes sur la nuit) ; les
// personnages des packs `animaux` et `situations` en « dessin animé » (contour encre, aplat net). Les objets sont ceux
// des packs (`nets/objects.mjs`), les bêtes celles de `nets/animals.mjs`, et chaque contenant de donnée — bulle,
// plaque, page de calendrier, bandeau de légende — est lui-même une partie tracée dans la manière.
//
// Un dessin se compose de CALQUES, chacun passé par la manière : ce qui bouge (l'objet, la bête) a sa classe de
// mouvement ; le contenant et sa ligne ne bougent pas — c'est ce que le client réécrit, à l'arrêt. L'ardoise et la
// nuit du néon sont posées UNE fois, et les calques s'y dessinent. Chaque contenant se DIMENSIONNE sur sa ligne : sa
// largeur suit le texte mesuré dans sa police, entre un minimum et un maximum au-delà duquel la ligne se réduit. La
// ligne est tracée dans le repère du calque (inclinaison et échelle de la manière comprises) : le cadre qu'on déclare
// est la boîte du contenant ramenée dans le repère du dessin.
import { COL, INK, STYLES, G, arc, blob, chalkOf, curve, ell, hash, line as seg, neonOf, poly, rect, star, vivid } from '../../nets/draw.mjs';
import { OBJECTS } from '../../nets/objects.mjs';
import { character, head } from '../../nets/animals.mjs';
import { countedWidth, line, measure, r1, svgDoc } from '../kit.mjs';

const OB = Object.fromEntries(OBJECTS.map((o) => [o.id, o.parts]));
const at = (parts, tx, ty, k = 1, o = {}) => G(parts, { k, dx: tx - 100, dy: ty - 100, ...o });
const BOARD = { craie: true, neon: true };
const INNER = '<g transform="translate(120 120) scale(.8) translate(-100 -100)">';
const rad = (d) => (d * Math.PI) / 180;

/* ------------------------------------------------------------------ la manière, calque par calque */

/**
 * Un calque tracé par la manière : le dessin et son repère (le point (100, 100) des parties posé en (120, `cy`),
 * tourné de `rot` et mis à l'échelle `k`). Sur l'ardoise et la nuit, le repère est celui du tableau.
 */
function stroke(style, parts, seed, o = {}) {
  const svg = STYLES[style](parts, seed, o);
  if (BOARD[style]) {
    const m = /^<g transform="rotate\((-?[\d.e-]+) 120 120\)">/.exec(svg);
    const cut = svg.indexOf(INNER);
    return { board: svg.slice(0, cut), art: svg.slice(cut + INNER.length, -'</g></g>'.length), rot: Number(m[1]), k: 0.8, cy: 120 };
  }
  const m = /^<g transform="translate\(120 (-?[\d.]+)\) rotate\((-?[\d.e-]+)\) scale\(([\d.]+)\) translate\(-100 -100\)">/.exec(svg);
  const t = { rot: Number(m[2]), k: Number(m[3]), cy: Number(m[1]) };
  return { art: inCanvas(svg.slice(m[0].length, -'</g>'.length), t), head: m[0], ...t };
}

/**
 * Les postillons de la bombe se posent en cercle autour du calque, et un calque large en jette hors de la toile —
 * ce que la toile du web coupe et qu'un film Lottie, qui ne coupe rien, montrerait. On ne garde que ceux qui tombent
 * sur la toile : le dessin du web ne change pas d'un pixel.
 */
const inCanvas = (art, t) =>
  art.replace(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="([\d.]+)"\/>/g, (dot, x, y, r) => {
    const [dx, dy] = toDrawing(t, Number(x), Number(y));
    const margin = Number(r) * t.k + 2;
    return dx >= margin && dx <= 240 - margin && dy >= margin && dy <= 240 - margin ? dot : '';
  });

/** Le point (`x`, `y`) des parties dans le repère du dessin. */
const toDrawing = (t, x, y) => {
  const a = rad(t.rot);
  const dx = (x - 100) * t.k;
  const dy = (y - 100) * t.k;
  return [120 + dx * Math.cos(a) - dy * Math.sin(a), t.cy + dx * Math.sin(a) + dy * Math.cos(a)];
};

/**
 * Le dessin : ses calques dans l'ordre, chacun `{ parts, cls, lines, seed, o }`. Un calque qui porte une ligne de
 * donnée (`lines`) ne bouge pas. Rend le corps du SVG et le repère de chaque calque.
 */
function compose(style, layers, seed) {
  const drawn = layers.map((layer, i) => ({ ...layer, ...stroke(style, layer.parts, seed + i * 17, layer.o) }));
  const wrap = (layer, inner) => (layer.cls ? `<g class="${layer.cls}">${inner}</g>` : inner);
  if (BOARD[style]) {
    const [first] = drawn;
    const inner = drawn.map((layer) => wrap(layer, layer.art + (layer.lines ?? ''))).join('');
    return { body: `${first.board}${INNER}${inner}</g></g>`, frames: drawn.map(() => ({ rot: first.rot, k: 0.8, cy: 120 })) };
  }
  const body = drawn.map((layer) => wrap(layer, `${layer.head}${layer.art}${layer.lines ?? ''}</g>`)).join('');
  return { body, frames: drawn.map(({ rot, k, cy }) => ({ rot, k, cy })) };
}

/* ------------------------------------------------------------------ la ligne de donnée, dans la manière */

/** Les couches d'une ligne : le même tracé, peint comme la manière peint ses traits (halo, contour, lueur). */
function inks(style, color) {
  if (style === 'bombe') return [`fill="none" stroke="#fff" stroke-width="8" stroke-linejoin="round"`, `fill="none" stroke="${INK}" stroke-width="3.6" stroke-linejoin="round"`, `fill="${color}"`];
  if (style === 'neon') return [`fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round" opacity=".24"`, `fill="${color}"`];
  if (style === 'craie') return [`fill="${color}" opacity=".94"`];
  return [`fill="${color}"`];
}

/** La couleur de la ligne : l'encre que la manière donne au contenant de couleur `col`. */
const inkOf = (style, p) => {
  if (style === 'craie') return chalkOf(p.lineCol ?? 'white');
  if (style === 'neon') return neonOf(p.lineCol ?? p.accent);
  if (style === 'bombe') return vivid(COL[p.lineCol] ?? p.lineCol ?? '#ec4899');
  if (style === 'trait') return INK;
  return COL[p.lineCol] ?? p.lineCol ?? INK;
};

/**
 * La taille de la ligne qui tient dans `maxW`, et la largeur qu'elle occupe : la plus grande du dessin et de celle
 * que sa zone compte (`countedWidth`), pour que le contenant tienne aussi le texte que le client y réécrira.
 */
const fitted = (str, font, size, maxW) => {
  const w = Math.max(measure(str, font, size), countedWidth(str, font, size) ?? 0);
  const s = w > maxW ? (size * maxW) / w : size;
  return { size: s, w: Math.min(w, maxW) };
};

/**
 * Un contenant dimensionné sur sa ligne : sa boîte dans les parties (centrée en `cx`, `cy`), et la ligne tracée en
 * son milieu, dans le repère du calque. `maxW` borne la ligne ; au-delà, elle se réduit.
 */
function holder(str, { cx, cy: cy0, font, size, minW = 84, maxW = 150, padX = 32, padY = 26, lo = 14, hi = 186, bottom = 200 }) {
  const f = fitted(str, font, size, Math.min(maxW, hi - lo - padX));
  const w = Math.min(hi - lo, Math.max(minW, f.w + padX));
  const h = f.size * 0.74 + padY;
  const x = Math.max(lo + w / 2, Math.min(hi - w / 2, cx));
  const cy = Math.min(cy0, bottom - h / 2);
  return { box: { x0: x - w / 2, y0: cy - h / 2, x1: x + w / 2, y1: cy + h / 2 }, cx: x, cy, size: f.size, w, h };
}

const datum = (style, p, str, font, hold) => {
  const { d } = line(str, font, hold.size, { x: hold.cx, cy: hold.cy, maxW: hold.w - 12 });
  return inks(style, inkOf(style, p)).map((attrs) => `<path data-t="0" d="${d}" ${attrs}/>`).join('');
};

/** Le cadre de la ligne : la boîte du contenant ramenée dans le repère du dessin, et son inclinaison. */
const frameOf = (t, hold) => {
  const [cx, cy] = toDrawing(t, hold.cx, hold.cy);
  const w = (hold.box.x1 - hold.box.x0) * t.k;
  const h = (hold.box.y1 - hold.box.y0) * t.k;
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, rot: t.rot, cx, cy };
};

/* ------------------------------------------------------------------ les pièces, en points */

const bubbleParts = (hold, col, tail) => {
  const { x0, y0, x1, y1 } = hold.box;
  const r = Math.min(22, (y1 - y0) / 2);
  return [[col, rect(x0, y0, x1 - x0, y1 - y0, r)], [col, poly([tail.a, y1 - 6], tail.tip, [tail.b, y1 - 6], 3)]];
};
const plateParts = (hold, col, edge) => {
  const { x0, y0, x1, y1 } = hold.box;
  return [[edge, rect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10, 14)], [col, rect(x0, y0, x1 - x0, y1 - y0, 10)]];
};
/** Le bandeau de légende des situations : une banderole aux pointes repliées. */
const ribbonParts = (hold, col, fold) => {
  const { x0, y0, x1, y1 } = hold.box;
  const m = (y0 + y1) / 2;
  return [[fold, poly([x0 - 22, y0 + 6], [x0 + 6, y0 + 6], [x0 + 6, y1 + 6], [x0 - 22, y1 + 6], [x0 - 12, m + 6], 2)], [fold, poly([x1 + 22, y0 + 6], [x1 - 6, y0 + 6], [x1 - 6, y1 + 6], [x1 + 22, y1 + 6], [x1 + 12, m + 6], 2)], [col, rect(x0, y0, x1 - x0, y1 - y0, 4)]];
};

/** Un réveil à sonnettes, ses aiguilles sur 18 h 30. */
const clockParts = (cx, cy, r, col) => [
  [col, ell(cx - r * 0.72, cy - r * 0.86, r * 0.34, r * 0.28, -30)],
  [col, ell(cx + r * 0.72, cy - r * 0.86, r * 0.34, r * 0.28, 30)],
  ['steel', seg([cx, cy - r - 2], [cx, cy - r - 12]), { w: 6 }],
  [col, seg([cx - r * 0.56, cy + r * 0.8], [cx - r * 0.78, cy + r * 1.12]), { w: 7 }],
  [col, seg([cx + r * 0.56, cy + r * 0.8], [cx + r * 0.78, cy + r * 1.12]), { w: 7 }],
  [col, ell(cx, cy, r)],
  ['cream', ell(cx, cy, r * 0.8)],
  ...Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    const r0 = r * (i % 3 ? 0.66 : 0.58);
    return ['slate', seg([cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * r * 0.74, cy + Math.sin(a) * r * 0.74]), { w: i % 3 ? 2.4 : 3.6 }];
  }),
  ['coal', seg([cx, cy], [cx - r * 0.12, cy + r * 0.42]), { w: 5.5 }],
  ['coal', seg([cx, cy], [cx, cy + r * 0.62]), { w: 4 }],
  ['red', ell(cx, cy, r * 0.09)],
];
/** Les traits de la sonnerie, de part et d'autre du réveil. */
const ringParts = (cx, cy, r, col) => [
  [col, arc(cx, cy, r * 1.32, 200, 238), { w: 5 }],
  [col, arc(cx, cy, r * 1.56, 206, 232), { w: 5 }],
  [col, arc(cx, cy, r * 1.32, -58, -20), { w: 5 }],
  [col, arc(cx, cy, r * 1.56, -52, -26), { w: 5 }],
];
/** L'épingle de carte, sa pointe en (`x`, `tip`). */
const pinParts = (x, tip, r, col) => [
  [col, blob([x, tip], [x - r * 0.72, tip - r * 1.1], [x - r, tip - r * 1.9], [x - r * 0.62, tip - r * 2.7], [x, tip - r * 2.92], [x + r * 0.62, tip - r * 2.7], [x + r, tip - r * 1.9], [x + r * 0.72, tip - r * 1.1])],
  ['white', ell(x, tip - r * 1.92, r * 0.4)],
];
/** La page de calendrier : la bande, les anneaux, la feuille. */
const calendarParts = (box, col) => {
  const { x0, y0, x1, y1 } = box;
  const band = y0 - 30;
  return [
    ['white', rect(x0, band, x1 - x0, y1 - band, 12)],
    [col, rect(x0, band, x1 - x0, 30, 10)],
    ['slate', seg([x0 + 22, band - 12], [x0 + 22, band + 10]), { w: 6 }],
    ['slate', seg([x1 - 22, band - 12], [x1 - 22, band + 10]), { w: 6 }],
  ];
};
/** La route du trajet, et ses pointillés. */
const roadParts = (pts, col = 'slate') => [
  [col, curve(...pts), { w: 16 }],
  ...pts.slice(0, -1).map(([x, y], i) => {
    const [nx, ny] = pts[i + 1];
    return ['white', seg([x + (nx - x) * 0.35, y + (ny - y) * 0.35], [x + (nx - x) * 0.6, y + (ny - y) * 0.6]), { w: 3.4 }];
  }),
];
const sparks = (pts, col) => pts.map(([x, y, r]) => [col, star(x, y, r, r * 0.42, 4)]);

/* ------------------------------------------------------------------ les mouvements */

const MOTION = {
  bob: '@keyframes bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-5px) rotate(-2deg)}}.bob{transform-box:fill-box;transform-origin:50% 100%;animation:bob 2.4s ease-in-out infinite}',
  hop: '@keyframes hop{0%,40%,100%{transform:translateY(0) scale(1,1)}52%{transform:translateY(-14px) scale(.96,1.05)}64%{transform:translateY(0) scale(1.1,.9)}74%{transform:translateY(0) scale(1,1)}}.hop{transform-box:fill-box;transform-origin:50% 100%;animation:hop 1.8s ease-in-out infinite}',
  ring: '@keyframes ring{0%,40%,100%{transform:rotate(0)}46%{transform:rotate(-7deg)}52%{transform:rotate(7deg)}58%{transform:rotate(-6deg)}64%{transform:rotate(6deg)}70%{transform:rotate(-3deg)}76%{transform:rotate(0)}}.ring{transform-box:fill-box;transform-origin:50% 100%;animation:ring 2.4s linear infinite}',
  flash: '@keyframes flash{0%,40%{opacity:0}46%,70%{opacity:1}76%,100%{opacity:0}}.flash{animation:flash 2.4s linear infinite}',
  tw: '@keyframes tw{0%,100%{opacity:.35;transform:scale(.72)}50%{opacity:1;transform:scale(1)}}.tw{transform-box:fill-box;transform-origin:50% 50%;animation:tw 1.8s ease-in-out infinite}',
  wave: '@keyframes wave{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}.wave{transform-box:fill-box;transform-origin:50% 100%;animation:wave 1.2s ease-in-out infinite}',
  sway: '@keyframes sway{0%,100%{transform:translateX(-3px)}50%{transform:translateX(3px)}}.sway{animation:sway 2.4s ease-in-out infinite}',
};
/** Le trajet : le véhicule file d'un bout à l'autre de la route, puis repart. */
const drive = (from, to) => {
  const end = `translate(${r1(to[0] - from[0])}px,${r1(to[1] - from[1])}px)`;
  return `@keyframes drive{0%{transform:translate(0,0);opacity:1}72%{transform:${end};opacity:1}82%{transform:${end};opacity:0}84%{transform:translate(0,0);opacity:0}100%{transform:translate(0,0);opacity:1}}.drive{animation:drive 3.6s ease-in-out infinite}`;
};

/**
 * Les noms d'animation et de classe se PRÉFIXENT par sticker : une feuille de style embarquée vaut pour tout le
 * document qui l'accueille, et deux stickers posés côte à côte ne doivent pas se prêter leurs mouvements.
 */
function scoped(prefix, svg) {
  const names = new Set([...svg.matchAll(/@keyframes ([a-z][a-z0-9]*)\{/g)].map((m) => m[1]));
  return [...names].reduce(
    (out, n) =>
      out
        .replaceAll(`@keyframes ${n}{`, `@keyframes ${prefix}${n}{`)
        .replaceAll(`.${n}{`, `.${prefix}${n}{`)
        .replaceAll(`animation:${n} `, `animation:${prefix}${n} `)
        .replace(new RegExp(`class="([^"]*\\b)${n}\\b`, 'g'), `class="$1${prefix}${n}`),
    svg,
  );
}

const finish = (p, kind, { body, css }) => scoped(`m${hash(p.pack + kind).toString(36).slice(0, 4)}`, svgDoc({ css: css.join(''), body }));

/* ------------------------------------------------------------------ les scènes de chaque famille de packs */

/**
 * Ce qui entoure le contenant, par famille de packs et par sorte : les calques qui bougent, et où se pose le
 * contenant. Les objets (`objets`) sont ceux du pack, posés en grand ; les bêtes (`animaux`) sont les têtes du pack
 * dans leur humeur ; les situations sont une scène sur son disque de couleur, légendée par un bandeau.
 */
const STAGES = {
  objets: {
    texte: (p) => ({ layers: [{ parts: at(OB[p.object], 58, 142, 0.62, { rot: -8 }), cls: 'wave' }, { parts: sparks([[182, 132, 10], [164, 174, 6], [24, 30, 7]], p.spark), cls: 'tw' }], hold: { cx: 114, cy: 52 } }),
    heure: (p) => ({ layers: [{ parts: ringParts(100, 74, 50, p.spark), cls: 'flash' }, { parts: clockParts(100, 74, 50, p.clockCol), cls: 'ring' }], clock: true, hold: { cx: 100, cy: 172 } }),
    position: (p) => ({ layers: [{ parts: [[p.ground, ell(136, 132, 40, 11)], ...at(OB[p.landmark], 50, 90, 0.56)], cls: 'sway' }, { parts: pinParts(136, 130, 26, p.pinCol), cls: 'hop' }], hold: { cx: 100, cy: 174 } }),
    trajet: (p) => ({ layers: [{ parts: roadParts([[16, 182], [60, 156], [104, 166], [146, 132], [172, 104]], p.vehicle === 'bateau' ? 'azure' : 'slate') }, { parts: pinParts(174, 100, 18, p.pinCol), cls: 'hop' }, { parts: at(OB[p.vehicle], 48, 150, 0.46, { rot: p.vehicle === 'voiture' ? -12 : -6 }), cls: 'drive', drive: [[48, 150], [134, 122]] }], hold: { cx: 76, cy: 44 } }),
    rebours: (p) => ({ layers: [{ parts: sparks([[30, 40, 10], [186, 44, 7], [190, 150, 8], [66, 22, 5]], p.spark), cls: 'tw' }, { parts: at(OB[p.companion], 42, 144, 0.5, { rot: 10 }), cls: 'bob' }], hold: { cx: 126, cy: 116 } }),
  },
  animaux: {
    texte: (p) => ({ layers: [{ parts: at(head('chat', 'joie'), 62, 146, 0.78), cls: 'wave' }, { parts: sparks([[186, 150, 9], [172, 186, 6]], p.spark), cls: 'tw' }], hold: { cx: 116, cy: 44 } }),
    heure: (p) => ({ layers: [{ parts: ringParts(150, 62, 34, p.spark), cls: 'flash' }, { parts: clockParts(150, 62, 34, p.clockCol), cls: 'ring' }, { parts: at(head('hibou', 'surprise'), 58, 110, 0.72), cls: 'bob' }], hold: { cx: 124, cy: 178 } }),
    position: (p) => ({ layers: [{ parts: [[p.ground, ell(156, 128, 28, 8)], ...at(head('chien', 'joie'), 64, 100, 0.74)], cls: 'bob' }, { parts: pinParts(156, 126, 24, p.pinCol), cls: 'hop' }], hold: { cx: 104, cy: 180 } }),
    rebours: (p) => ({ layers: [{ parts: sparks([[22, 30, 9], [94, 18, 6], [190, 186, 8]], p.spark), cls: 'tw' }, { parts: at(head('grenouille', 'amour'), 56, 150, 0.68), cls: 'bob' }], hold: { cx: 140, cy: 96 } }),
  },
  situations: {
    texte: (p) => ({ layers: [{ parts: disc('#dcfce7') }, { parts: at(character('hibou', 'joie', 'coucou'), 78, 100, 0.62), cls: 'bob' }, { parts: at(OB.telephone, 150, 86, 0.46), cls: 'wave' }], hold: { cx: 100, cy: 174 } }),
    heure: (p) => ({ layers: [{ parts: disc('#fef3c7') }, { parts: ringParts(132, 74, 36, p.spark), cls: 'flash' }, { parts: clockParts(132, 74, 36, p.clockCol), cls: 'ring' }, { parts: at(character('lapin', 'surprise', 'haut'), 62, 104, 0.54), cls: 'bob' }], hold: { cx: 100, cy: 174 } }),
    position: (p) => ({ layers: [{ parts: [...disc('#ffe4e6'), ...at(OB['coucher-soleil'], 100, 86, 0.82)] }, { parts: at(character('manchot', 'amour', 'bas'), 50, 116, 0.4), cls: 'bob' }, { parts: pinParts(156, 128, 18, p.pinCol), cls: 'hop' }], hold: { cx: 100, cy: 174 } }),
    trajet: (p) => ({ layers: [{ parts: [...disc('#dbeafe'), ...at(OB.rails, 100, 104, 0.86)] }, { parts: [...at(OB.train, 70, 106, 0.6), ...at(head('chat', 'joie'), 56, 92, 0.16)], cls: 'drive', drive: [[70, 106], [124, 106]] }], hold: { cx: 100, cy: 174 } }),
  },
};
const disc = (col) => [[col, ell(100, 94, 88, 76)]];

/** Le contenant de chaque sorte, dans la forme que la famille lui donne. */
const container = (p, kind, hold) => {
  if (p.cast === 'situations') return ribbonParts(hold, 'white', p.fold);
  if (kind === 'texte') {
    const tip = [Math.max(hold.box.x0 + 18, 62), hold.box.y1 + 38];
    return bubbleParts(hold, p.bubble, { a: Math.max(hold.box.x0 + 20, tip[0] + 2), tip, b: Math.max(hold.box.x0 + 46, tip[0] + 28) });
  }
  if (kind === 'rebours') return calendarParts(hold.box, p.clockCol);
  return plateParts(hold, p.plate, p.plateEdge);
};

const SAMPLE = { heure: '18:30', position: 'Paris', trajet: '2,4 km', rebours: 'J-3' };
const SIZE = { texte: 'textSize', heure: 'timeSize', position: 'placeSize', trajet: 'liveSize', rebours: 'liveSize' };
const BASE = { texte: 32, heure: 34, position: 34, trajet: 32, rebours: 54 };
const BOUNDS = { texte: [96, 156, 34, 30], heure: [104, 136, 34, 26], position: [104, 140, 34, 26], trajet: [108, 132, 34, 26], rebours: [104, 120, 40, 34] };
/**
 * Le bas le plus bas d'un contenant, dans les parties, par manière : ce que chacune dessine SOUS la forme — l'ombre
 * décalée et le lavis du trait, la découpe du dessin animé, les coulures de la bombe — reste dans la toile.
 */
const BOTTOM = { trait: 190, cartoon: 196, bombe: 168 };
/** Le bandeau des situations replie ses pointes de part et d'autre : la ligne y a moins de place. */
const RIBBON = { maxW: 106, lo: 30, hi: 170 };
const CSS = { bob: MOTION.bob, hop: MOTION.hop, ring: MOTION.ring, flash: MOTION.flash, tw: MOTION.tw, wave: MOTION.wave, sway: MOTION.sway };

/**
 * Quand la manière remonte le contenant (ce qu'elle dessine dessous doit rester dans la toile), la scène qui le
 * surplombe se resserre d'autant, depuis le haut du dessin : rien ne passe derrière le contenant.
 */
function squeezed(layers, natural, lifted) {
  if (lifted >= natural) return layers;
  const f = (lifted - TOP) / (natural - TOP);
  const pt = ([x, y]) => [100 + (x - 100) * f, TOP + (y - TOP) * f];
  return layers.map((layer) => ({ ...layer, parts: G(layer.parts, { k: f, cx: 100, cy: TOP, dx: 0, dy: 0 }), ...(layer.drive ? { drive: layer.drive.map(pt) } : {}) }));
}
const TOP = 12;

/**
 * Un sticker : la scène de sa famille, puis le contenant dimensionné sur sa ligne, tracé dans la manière, sa ligne
 * au milieu. Rend le dessin et le cadre de la ligne.
 */
function drawn(p, kind) {
  const style = p.style;
  const stage = STAGES[p.cast ?? 'objets'][kind](p);
  const str = kind === 'texte' ? p.texte : SAMPLE[kind];
  const [minW, maxW, padX, padY] = BOUNDS[kind];
  const font = p.fonts?.[kind] ?? p.font;
  const ribbon = p.cast === 'situations' ? RIBBON : { maxW };
  const spec = { ...stage.hold, font, size: p[SIZE[kind]] ?? BASE[kind], minW, padX, padY, ...ribbon };
  const hold = holder(str, { ...spec, bottom: BOTTOM[style] ?? 200 });
  const scene = squeezed(stage.layers, holder(str, spec).box.y0, hold.box.y0);
  const tilt = p.style === 'cartoon' ? { rot: p.tilts?.[kind] ?? -2 } : undefined;
  const layers = [...scene, { parts: container(p, kind, hold), lines: datum(style, { ...p, lineCol: p.lineCols?.[kind] ?? p.lineCol }, str, font, hold), o: tilt }];
  const { body, frames } = compose(style, layers.map((layer) => ({ ...layer, o: layer.o ?? (p.style === 'cartoon' ? { rot: 0 } : undefined) })), hash(`${p.pack}.${kind}`));
  const classes = [...new Set(layers.flatMap((layer) => (layer.cls ? [layer.cls] : [])))];
  const driven = layers.find((layer) => layer.drive !== undefined);
  const css = [...classes.filter((c) => c !== 'drive').map((c) => CSS[c]), ...(driven ? [drive(...driven.drive)] : [])];
  return { svg: finish(p, kind, { body, css }), frame: frameOf(frames.at(-1), hold) };
}

const texte = (p) => drawn(p, 'texte');
const heure = (p) => drawn(p, 'heure');
const position = (p) => drawn(p, 'position');
const trajet = (p) => drawn(p, 'trajet');
const rebours = (p) => drawn(p, 'rebours');

const DRAW = { texte, heure, position, trajet, rebours };

/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
export const MONDE_REEL = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => DRAW[kind](p).svg]));
export const MONDE_REEL_CADRES = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => DRAW[kind](p).frame]));
