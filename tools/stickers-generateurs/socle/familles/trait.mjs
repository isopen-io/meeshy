// LE SOCLE DU « NOUVEAU TRAIT » DE MEE ET MEO (#24040) : le texte, l'heure, la position et le direct des packs
// `trait-mee` et `trait-meo`, dessinés par le personnage même du pack — le colibri de `nouveau-trait/bird.mjs` (corps
// en haricot, bec-aiguille expressif, crête, ailes floues qui battent, cœur sur le ventre), dans le rendu « net » que
// portent la plupart de leurs stickers (contour lisse, volume en dégradé doux), avec la découpe blanche `#cut` et les
// mouvements de `nouveau-trait/page.mjs`. Les lignes de donnée s'écrivent en Permanent Marker et en Bangers, les
// deux mains des étiquettes du pack (« Coucou ! », « JE PARS. », « YOUPI »).
//
// Chaque contenant de donnée — bulle, carte, page de calendrier — se DIMENSIONNE sur la ligne qu'il porte : sa largeur
// suit le texte mesuré dans sa police, entre un minimum et un maximum, au-delà duquel la ligne se réduit. Le contenant
// et sa ligne ne bougent pas : c'est ce que le client réécrit, à l'arrêt. La toile est celle du relevé, 240 × 240 :
// la découpe et l'ombre restent dedans.
import { INK, R, blobD, circ, line as polyline, spline, starPts } from '../../fait-main/kit.mjs';
import { B, MODE, P, RAWB, bird, heart, mode, put } from '../../nouveau-trait/bird.mjs';
import { MCSS } from '../../nouveau-trait/page.mjs';
import { line, measure, r1, svgDoc } from '../kit.mjs';

const CUT =
  '<filter id="cut" filterUnits="userSpaceOnUse" x="0" y="0" width="240" height="240"><feMorphology in="SourceAlpha" operator="dilate" radius="4.2" result="g"></feMorphology><feGaussianBlur in="g" stdDeviation="1.3" result="s"></feGaussianBlur><feComponentTransfer in="s" result="c"><feFuncA type="linear" slope="6" intercept="-1"/></feComponentTransfer><feFlood flood-color="#fff"></feFlood><feComposite in2="c" operator="in" result="p"></feComposite><feGaussianBlur in="c" stdDeviation="2.6" result="h"></feGaussianBlur><feOffset in="h" dy="2.6" result="d"></feOffset><feFlood flood-color="#1c1941" flood-opacity=".28"></feFlood><feComposite in2="d" operator="in" result="sh"></feComposite><feMerge><feMergeNode in="sh"></feMergeNode><feMergeNode in="p"></feMergeNode><feMergeNode in="SourceGraphic"></feMergeNode></feMerge></filter>';

/** Les mouvements propres au socle, dans la cadence du pack (boucles de 2,25 s et de ses diviseurs). */
const OWN =
  '@keyframes tick{to{transform:rotate(360deg)}}.tick{animation:tick 2.25s linear infinite}' +
  '@keyframes ring{0%,100%{transform:rotate(0)}10%{transform:rotate(-7deg)}20%{transform:rotate(7deg)}30%{transform:rotate(-5deg)}40%{transform:rotate(5deg)}50%,90%{transform:rotate(0)}}.ring{animation:ring 1.125s ease-in-out infinite}' +
  '@keyframes hop{0%,40%,100%{transform:translateY(0) scale(1,1)}50%{transform:translateY(-12px) scale(.96,1.05)}60%{transform:translateY(0) scale(1.08,.92)}70%{transform:translateY(0) scale(1,1)}}.hop{animation:hop 1.125s ease-in-out infinite}' +
  '@keyframes ripple{0%{transform:scale(.3);opacity:0}20%{opacity:1}100%{transform:scale(1.5);opacity:0}}.ripple{animation:ripple 1.125s ease-out infinite}' +
  '@keyframes page{0%,55%{transform:rotate(0);opacity:1}75%{transform:translateY(-6px) rotate(-10deg);opacity:0}76%,100%{transform:rotate(0);opacity:0}}.page{animation:page 2.25s ease-in infinite}' +
  '@keyframes sweat{0%{transform:translate(0,0) scale(.7);opacity:0}25%{opacity:1}100%{transform:translate(5px,12px) scale(1);opacity:0}}.sweat{animation:sweat 1.125s ease-in infinite}' +
  '@keyframes glint{0%,100%{transform:scale(.6) rotate(0);opacity:.5}50%{transform:scale(1.1) rotate(20deg);opacity:1}}.glint{animation:glint 1.125s ease-in-out infinite;transform-box:fill-box;transform-origin:50% 50%}.glint2{animation:glint 1.125s ease-in-out -.56s infinite;transform-box:fill-box;transform-origin:50% 50%}' +
  '@keyframes conf{0%{transform:translateY(-6px) rotate(0);opacity:0}15%{opacity:1}100%{transform:translateY(26px) rotate(160deg);opacity:0}}.conf{animation:conf 1.125s ease-in infinite;transform-box:fill-box;transform-origin:50% 50%}' +
  '@keyframes whoosh{0%{transform:translateX(10px);opacity:0}30%{opacity:1}100%{transform:translateX(-8px);opacity:0}}.whoosh{animation:whoosh .5625s linear infinite}';

/** Le CSS d'un dessin : les règles de `page.mjs` et du socle dont il porte la classe, et leurs images clés. */
function cssFor(body) {
  const all = MCSS + OWN;
  const used = new Set([...body.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
  const rules = [...all.matchAll(/\.([\w-]+)\{[^}]*\}/g)].filter((m) => used.has(m[1]));
  const frames = new Set(rules.flatMap((m) => [...m[0].matchAll(/animation:([\w-]+)/g)].map((a) => a[1])));
  const keyframes = [...all.matchAll(/@keyframes ([\w-]+)\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g)].filter((m) => frames.has(m[1]));
  return keyframes.map((m) => m[0]).join('') + rules.map((m) => m[0]).join('');
}

const doc = (body) => svgDoc({ css: cssFor(body), defs: CUT, body: `<g filter="url(#cut)">${body}</g>` });

/** La ligne de donnée : un tracé dans une police du catalogue, marqué `data-t`, que le relevé relit. */
const datum = (str, font, size, o) => `<path data-t="0" d="${line(str, font, size, o).d}" fill="${o.fill ?? INK}"/>`;
/** Les deux mains du pack : Caveat Brush pour les mots (« Une tisane ? »), Permanent Marker pour les chiffres. */
const TEXT_FONT = 'caveat-brush';
const sizeFor = (str, font, size, maxW) => Math.min(size, (size * maxW) / Math.max(1, measure(str, font, size)));

/** Un rectangle aux coins ronds, en points de spline : le contour passe par le pinceau du rendu courant. */
const squircle = (x0, y0, x1, y1, r) => {
  const c = [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]];
  return c.flatMap(([cx, cy, a0]) => [0, 0.5, 1].map((t) => { const a = ((a0 + 90 * t) * Math.PI) / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }));
};

/**
 * Un contenant dimensionné sur sa ligne, penché de `rot` autour de son centre : fond, contour au trait du pack, la
 * ligne au milieu. Rend le dessin et son cadre (la boîte, avant inclinaison, et l'inclinaison).
 */
function holder(str, { cx, cy, font = 'permanent-marker', size = 30, minW = 84, maxW = 176, padX = 34, padY = 30, rot = 0, fill = '#fff', inkCol = INK, tail = null, line: lw = 4.2, radius = 18, under = '' }) {
  const s = sizeFor(str, font, size, maxW);
  const w = Math.max(minW, Math.min(maxW, measure(str, font, s)) + padX);
  const h = s * 0.74 + padY;
  const box = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  const outline = squircle(box.x0, box.y0, box.x1, box.y1, Math.min(radius, h / 2 - 1));
  const tailD = tail === null ? '' : P(`M${r1(tail.from[0])} ${r1(tail.from[1])}Q${r1(tail.via[0])} ${r1(tail.via[1])} ${r1(tail.to[0])} ${r1(tail.to[1])}L${r1(tail.back[0])} ${r1(tail.back[1])}Z`, fill) + B([tail.from, tail.via, tail.to], { w: lw }) + B([tail.to, tail.back], { w: lw, raw: true });
  const card = `${under}${tailD}${P(`${polyline(spline(outline, 4, true))}Z`, fill)}${B([...outline, outline[0]], { w: lw, seg: 4 })}`;
  const text = datum(str, font, s, { x: cx, cy, fill: inkCol });
  return { svg: `<g transform="rotate(${rot} ${cx} ${cy})">${card}${text}</g>`, frame: { ...box, rot, cx, cy } };
}

const sparkles = (pts) => pts.map(([x, y, r, k]) => `<g class="glint${k ? 2 : ''}">${P(`${polyline(starPts(x, y, r))}Z`, '#fbbf24', `stroke="${INK}" stroke-width="2" stroke-linejoin="round"`)}</g>`).join('');

/**
 * Le colibri du pack, au rendu « net », ses identifiants de dégradé partant de zéro à chaque dessin, et son ombre
 * découpée en géométrie (`MODE.flat`) plutôt que par `clip-path`, que le film Lottie ne sait pas jouer.
 */
const hummingbird = (p, o, seed) => {
  mode('net');
  MODE.n = 0;
  MODE.flat = true;
  return bird(p.who, o, seed);
};

/* ------------------------------------------------------------ le texte : il salue de l'aile, sa bulle parle */
function texte(p) {
  const s = sizeFor(p.texte, TEXT_FONT, 36, 176);
  const w = Math.max(92, Math.min(176, measure(p.texte, TEXT_FONT, s)) + 36);
  const cx = Math.max(18 + w / 2, Math.min(150, 222 - w / 2));
  const cy = 52;
  const h = s * 0.74 + 32;
  const tail = { from: [cx - 22, cy + h / 2 - 3], via: [cx - 30, cy + h / 2 + 18], to: [118, 106], back: [cx - 4, cy + h / 2 - 3] };
  const { svg, frame } = holder(p.texte, { cx, cy, font: TEXT_FONT, size: 36, maxW: 176, minW: 92, padX: 36, padY: 32, rot: -3, tail });
  const b = hummingbird(p, { eyes: 'happy', beak: 'smile', wing: 'blur', front: 'wave', brows: 'up', blush: true }, 3);
  const body = `${put(b, { x: 80, y: 156, s: 0.82, cls: 'bob' })}${sparkles([[214, 124, 9], [30, 112, 7, 1]])}${svg}`;
  return { svg: doc(body), frame };
}

/* ------------------------------------------------------------ l'heure : l'horloge sonne, l'oiseau sursaute */
function heure(p) {
  const rnd = R(p.who === 'mee' ? 41 : 43);
  const cx = 172;
  const cy = 64;
  const r = 40;
  const ticks = Array.from({ length: 12 }, (_, k) => {
    const a = (k / 12) * Math.PI * 2;
    const r0 = k % 3 ? r - 9 : r - 13;
    return RAWB([[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4)]], { w: k % 3 ? 2.2 : 3.6 });
  }).join('');
  const bells = [-1, 1].map((d) => P(blobD(cx + d * 30, cy - 34, 13, 10, rnd, 0.04, 9), p.accent) + B(circ(cx + d * 30, cy - 34, 12, rnd, { wob: 0.02, sy: 0.8, n: 12 }), { w: 3 })).join('');
  const face = `${bells}${P(blobD(cx, cy, r + 5, r + 5, rnd, 0.01, 14), p.accent)}${P(blobD(cx, cy, r, r, rnd, 0.01, 14), '#fff')}${B(circ(cx, cy, r + 5, rnd, { wob: 0.01, n: 16, turn: 1.04 }), { w: 3.4 })}${ticks}`;
  const hands = `${RAWB([[cx, cy], [cx - 6, cy + 20]], { w: 5.4 })}${RAWB([[cx, cy], [cx + 2, cy + 31]], { w: 3.4 })}<circle cx="${cx}" cy="${cy}" r="4" fill="${INK}"/>`;
  const second = `<g class="tick" style="transform-origin:${cx}px ${cy}px">${RAWB([[cx, cy + 6], [cx, cy - 33]], { w: 1.8, c: '#ef4444' })}</g>`;
  const rings = [[118, 30, 106, 20], [116, 56, 102, 56], [226, 30, 234, 18]].map(([a, b2, c, d]) => RAWB([[a, b2], [c, d]], { w: 3.4 })).join('');
  const clock = `<g class="ring" style="transform-origin:${cx}px ${cy + 40}px">${face}${hands}${second}</g><g class="flash">${rings}</g>`;
  const { svg, frame } = holder('18:30', { cx: 174, cy: 186, size: 36, minW: 96, maxW: 120, padX: 34, padY: 28, rot: 3, radius: 14, fill: '#fffbea' });
  const b = hummingbird(p, { eyes: 'wide', beak: 'open', brows: 'up', wing: 'blur', front: 'point', crest: 'up' }, 5);
  const drop = `<g class="sweat">${P('M56 70 Q51 77 56 81 Q61 77 56 70 Z', '#7dd3fc', `stroke="${INK}" stroke-width="1.6"`)}</g>`;
  const body = `${clock}${put(b, { x: 76, y: 150, s: 0.78, cls: 'bobS' })}${drop}${svg}`;
  return { svg: doc(body), frame };
}

/* ------------------------------------------------------------ la position : l'épingle saute, l'oiseau la montre */
function position(p) {
  const rnd = R(p.who === 'mee' ? 51 : 53);
  const px = 172;
  const tip = 126;
  const pin = [[px, tip], [px - 22, tip - 34], [px - 26, tip - 60], [px - 14, tip - 82], [px, tip - 88], [px + 14, tip - 82], [px + 26, tip - 60], [px + 22, tip - 34]];
  const pinD = `${polyline(spline(pin, 6, true))}Z`;
  const pinArt = `${P(pinD, '#ef4444')}${P(`M${px - 16} ${tip - 70}Q${px - 14} ${tip - 82} ${px - 2} ${tip - 84}`, 'none', 'stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".8"')}${B([...pin, pin[0]], { w: 4.4, seg: 6 })}${P(blobD(px, tip - 58, 10, 10, rnd, 0.03, 10), '#fff')}${B(circ(px, tip - 58, 10, rnd, { wob: 0.02 }), { w: 2.6 })}`;
  const ground = `<g class="ripple" style="transform-origin:${px}px ${tip}px">${P(`M${px - 30} ${tip}a30 9 0 1 0 60 0a30 9 0 1 0 -60 0`, 'none', `stroke="${p.accent}" stroke-width="3.4"`)}</g>${P(`M${px - 16} ${tip}a16 5 0 1 0 32 0a16 5 0 1 0 -32 0`, INK, 'opacity=".25"')}`;
  const { svg, frame } = holder('Paris', { cx: 168, cy: 178, font: TEXT_FONT, size: 42, minW: 96, maxW: 128, padX: 34, padY: 28, rot: -2, radius: 14 });
  const b = hummingbird(p, { eyes: 'open', beak: 'smile', wing: 'blur', front: 'point', legs: 'dangle' }, 7);
  const body = `${ground}<g class="hop" style="transform-origin:${px}px ${tip}px">${pinArt}</g>${put(b, { x: 72, y: 128, s: 0.74, rot: -6, cls: 'bob' })}${speedLines(p)}${svg}`;
  return { svg: doc(body), frame };
}
const speedLines = () => [[24, 196], [20, 210]].map(([x, y], k) => `<g class="whoosh" style="animation-delay:-${(k * 0.19).toFixed(2)}s">${RAWB([[x, y], [x + 34, y]], { w: 4, a: 0.2, b: 0.9 })}</g>`).join('');

/* ------------------------------------------------------------ le trajet : il file le long des pointillés */
function trajet(p) {
  const rnd = R(61);
  const road = [[50, 150], [82, 122], [120, 130], [154, 100], [186, 82]];
  const roadD = polyline(spline(road, 8));
  const pinX = 200;
  const pinTip = 80;
  const pin = [[pinX, pinTip], [pinX - 12, pinTip - 18], [pinX - 14, pinTip - 32], [pinX - 7, pinTip - 44], [pinX, pinTip - 47], [pinX + 7, pinTip - 44], [pinX + 14, pinTip - 32], [pinX + 12, pinTip - 18]];
  const pinArt = `${P(`${polyline(spline(pin, 6, true))}Z`, '#ef4444')}${B([...pin, pin[0]], { w: 3.4, seg: 6 })}${P(blobD(pinX, pinTip - 31, 5.5, 5.5, rnd, 0.03, 8), '#fff')}`;
  const trail = `<path d="${roadD}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 12"/>`;
  const [x0, y0] = road[0];
  const flyer = put(hummingbird(p, { eyes: 'happy', beak: 'calm', wing: 'blur', front: 'fold', crest: 'flat' }, 9), { x: x0, y: y0 - 22, s: 0.5, rot: -14 });
  const keys = road.map(([x, y], i) => `${Math.round((i / (road.length - 1)) * 80)}%{transform:translate(${x - x0}px,${y - y0}px)}`).join('');
  const last = road.at(-1);
  const css = `@keyframes fly{${keys}90%,100%{transform:translate(${last[0] - x0}px,${last[1] - y0}px);opacity:0}}.fly{animation:fly 4.5s ease-in-out infinite}`;
  const { svg, frame } = holder('2,4 km', { cx: 120, cy: 190, size: 36, minW: 110, maxW: 150, padX: 36, padY: 28, rot: -2, radius: 16, fill: '#fff' });
  const body = `${trail}<g class="hop" style="transform-origin:${pinX}px ${pinTip}px">${pinArt}</g><g class="fly">${flyer}</g><g class="drift">${heart(52, 186, 0.5, p.accent, rnd, { w: 2.2 })}</g>${svg}`;
  return { svg: svgDoc({ css: cssFor(body) + css, defs: CUT, body: `<g filter="url(#cut)">${body}</g>` }), frame };
}

/* ------------------------------------------------------------ le compte à rebours : il arrache les pages */
function rebours(p) {
  const rnd = R(71);
  const font = 'bangers';
  const s = sizeFor('J-3', font, 58, 110);
  const w = Math.max(96, Math.min(110, measure('J-3', font, s)) + 40);
  const cx = 166;
  const top = 50;
  const h = 132;
  const x0 = cx - w / 2;
  const sheet = (y, fill) => P(`${polyline(spline(squircle(x0, y, x0 + w, top + h, 12), 4, true))}Z`, fill);
  const band = `${P(`M${x0 + 12} ${top}H${x0 + w - 12}Q${x0 + w} ${top} ${x0 + w} ${top + 12}V${top + 30}H${x0}V${top + 12}Q${x0} ${top} ${x0 + 12} ${top}Z`, p.accent)}${[x0 + 22, x0 + w - 22].map((x) => B([[x, top - 12], [x, top + 10]], { w: 6, raw: true })).join('')}`;
  const outline = B([...squircle(x0, top, x0 + w, top + h, 12), squircle(x0, top, x0 + w, top + h, 12)[0]], { w: 4.2, seg: 4 });
  const flying = `<g class="page" style="transform-origin:${x0 + w}px ${top + 30}px">${P(`M${x0} ${top + 30}H${x0 + w}V${top + h - 14}H${x0}Z`, '#fff')}${B([[x0, top + 30], [x0 + w, top + 30], [x0 + w, top + h - 14], [x0, top + h - 14], [x0, top + 30]], { w: 3, raw: true })}</g>`;
  const box = { x0, y0: top + 34, x1: x0 + w, y1: top + h - 6 };
  const ccy = (box.y0 + box.y1) / 2;
  const text = datum('J-3', font, s, { x: cx, cy: ccy, fill: p.accent });
  const confetti = [[44, 40, '#fbbf24'], [96, 28, '#f43f5e'], [220, 178, '#22d3ee'], [112, 196, '#a78bfa']].map(([x, y, c], k) => `<g class="conf" style="animation-delay:-${(k * 0.28).toFixed(2)}s">${P(`M${x - 4} ${y - 2}h8v4h-8z`, c, `transform="rotate(${k * 37} ${x} ${y})"`)}</g>`).join('');
  const b = hummingbird(p, { eyes: 'happy', beak: 'smile', wing: 'blur', front: 'hold', holdAt: [64, -4], blush: true }, 11);
  const body = `${confetti}${put(b, { x: 68, y: 150, s: 0.74, cls: 'bobS' })}${sheet(top, '#fff')}${band}${outline}${flying}${text}`;
  return { svg: doc(body), frame: { ...box, rot: 0, cx, cy: ccy } };
}

const DRAW = { texte, heure, position, trajet, rebours };

/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
export const TRAIT = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => DRAW[kind](p).svg]));
export const TRAIT_CADRES = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => DRAW[kind](p).frame]));
