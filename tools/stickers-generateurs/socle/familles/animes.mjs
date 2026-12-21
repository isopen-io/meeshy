// LE SOCLE DES « ANIMÉS PAR MORCEAUX » (#24040) : le texte, l'heure et la position du pack `animes`, dans SON
// vocabulaire — les personnages de `animes/generateur/animals.mjs` (chat, lapin, chien), le moteur « dessin animé »
// de `animes/generateur/draw.mjs` (aplat net, contour encre de 2,4, liseré blanc propre à chaque morceau), les
// pastilles Fredoka, les étincelles et les cœurs qui montent, et un mouvement par morceau, en CSS embarqué, qui ne
// quitte jamais la toile de 240. Le pack a déjà ses onze directs (comptes à rebours, trajets) : il ne reçoit pas de
// direct ici.
//
// Chaque contenant de donnée (bulle, pastille) se DIMENSIONNE sur sa ligne : sa largeur suit le texte mesuré dans sa
// police, entre un minimum (le dessin reste équilibré pour « Ok ») et un maximum (au-delà, la ligne se réduit). Le
// contenant ne bouge pas : la ligne qu'il porte est celle que le client réécrit, à l'arrêt.
import { INK, G, inkLayer, ell, rect, poly, line as seg, star, heart } from '../../animes/generateur/draw.mjs';
import { body, head } from '../../animes/generateur/animals.mjs';
import { line, measure, r1, svgDoc } from '../kit.mjs';

const W = '#ffffff';
const RED = '#ef4444';
const PINK = '#fb7185';
const SUN = '#facc15';
const BLUE = '#38bdf8';
const VIO = '#8b5cf6';

const at = (parts, tx, ty, k = 1, o = {}) => G(parts, { k, dx: tx - 100, dy: ty - 100, ...o });
const ink = (parts, o) => inkLayer(parts, o);
const animal = (id, mood, pose, x, y, k) => at([...body(id, pose), ...head(id, mood)], x, y, k);
const g = (cls, inner) => `<g class="${cls}">${inner}</g>`;
const spark = (cx, cy, r, col = SUN) => ink([[col, star(cx, cy, r, r * 0.36, 4)]], { white: 7, sw: 2 });
const raw = (d, stroke, w, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${more ? ` ${more}` : ''}/>`;
const origin = (x, y) => `transform-origin:${r1(x)}px ${r1(y)}px`;

/** La ligne de donnée : un tracé dans une police du catalogue, marqué `data-t`, que le relevé relit. */
const datum = (str, font, size, o) => {
  const l = line(str, font, size, o);
  return { l, svg: `<path data-t="0" d="${l.d}" fill="${o.fill ?? INK}"/>` };
};

/**
 * Une pastille d'étiquette (`akit.mjs` → `pill`) qui se dimensionne sur sa ligne : la largeur du texte plus ses
 * marges, jamais sous `minW`. Rend le dessin et son cadre, la boîte que la ligne ne quitte jamais.
 */
function pill(str, cx, cy, { font = 'fredoka-700', size = 22, bg = W, col = INK, padX = 30, padY = 20, minW = 86, maxW = 176 } = {}) {
  const { l, svg } = datum(str, font, size, { x: cx, cy, maxW, fill: col });
  const w = Math.max(minW, l.w + padX);
  const h = l.size * 0.72 + padY;
  const box = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  return { svg: ink([[bg, rect(box.x0, box.y0, w, h, h / 2)]], { white: 10 }) + svg, box };
}

/* ------------------------------------------------------------------ le texte : le chat salue, sa bulle parle */
function texte(p) {
  const size = 28;
  const maxW = 182;
  const font = 'fredoka-700';
  const tw = Math.min(maxW, measure(p.texte, font, size));
  const w = Math.max(104, tw + 40);
  const h = (size * Math.min(1, maxW / measure(p.texte, font, size))) * 0.72 + 40;
  const x0 = Math.max(14, Math.min(140 - w / 2, 226 - w));
  const bx = { x0, y0: 70 - h / 2, x1: x0 + w, y1: 70 + h / 2 };
  const { svg: placed } = datum(p.texte, font, size, { x: x0 + w / 2, cy: 70, maxW, fill: VIO });
  const tail = poly([bx.x0 + 30, bx.y1 - 8], [86, 124], [bx.x0 + 58, bx.y1 - 6], 4);
  const bubble = ink([[W, rect(bx.x0, bx.y0, w, h, Math.min(30, h / 2))], [W, tail]]);
  const cat = animal('chat', 'joie', 'coucou', 74, 160, 0.6);
  const hearts = [[178, 168, 11, RED], [202, 140, 8, PINK], [160, 132, 7, PINK]];
  const css =
    '@keyframes aw{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}.aw{animation:aw 1.1s ease-in-out infinite;' + origin(74, 220) + '}' +
    '@keyframes ah{0%{transform:translateY(14px) scale(.3);opacity:0}18%{transform:translateY(8px) scale(1.1);opacity:1}30%{transform:translateY(4px) scale(1)}78%{opacity:1}100%{transform:translateY(-16px) scale(1);opacity:0}}' +
    hearts.map(([x, y], i) => `.ah${i}{animation:ah 2.4s ease-out ${r1(i * 0.7)}s infinite both;${origin(x, y)}}`).join('') +
    '@keyframes at{0%,100%{transform:scale(.55) rotate(0deg);opacity:.5}50%{transform:scale(1.1) rotate(20deg);opacity:1}}' +
    [[28, 36], [26, 120]].map(([x, y], i) => `.at${i}{animation:at 1.8s ease-in-out ${r1(i * 0.6)}s infinite;${origin(x, y)}}`).join('');
  const body = [
    g('at0', spark(28, 36, 10)),
    g('at1', spark(26, 120, 7, BLUE)),
    bubble + placed,
    g('aw', ink(cat)),
    ...hearts.map(([x, y, s, c], i) => g(`ah${i}`, ink([[c, heart(x, y, s)]], { white: 8 }))),
  ].join('');
  return { svg: svgDoc({ css, body }), frame: { ...bx, rot: 0 } };
}

/* ------------------------------------------------------------------ l'heure : le réveil sonne, le lapin sursaute */
function heure() {
  const cx = 140;
  const cy = 88;
  const r = 46;
  const clock = ink([
    [RED, ell(cx - 34, cy - 40, 15, 13, -30)],
    [RED, ell(cx + 34, cy - 40, 15, 13, 30)],
    ['#94a3b8', seg([cx, cy - r - 2], [cx, cy - r - 12]), { w: 7 }],
    [RED, seg([cx - 26, cy + 36], [cx - 36, cy + 52]), { w: 8 }],
    [RED, seg([cx + 26, cy + 36], [cx + 36, cy + 52]), { w: 8 }],
    [RED, ell(cx, cy, r + 6)],
    [W, ell(cx, cy, r - 4)],
  ]);
  const ticks = Array.from({ length: 12 }, (_, k) => {
    const a = (k / 12) * Math.PI * 2;
    const r0 = k % 3 ? r - 12 : r - 16;
    return raw(`M${r1(cx + Math.cos(a) * r0)} ${r1(cy + Math.sin(a) * r0)}L${r1(cx + Math.cos(a) * (r - 9))} ${r1(cy + Math.sin(a) * (r - 9))}`, INK, k % 3 ? 2.6 : 4);
  }).join('');
  const hands = raw(`M${cx} ${cy}L${cx - 6} ${cy + 21}`, INK, 6) + raw(`M${cx} ${cy}V${cy + 30}`, INK, 4.5) + `<circle cx="${cx}" cy="${cy}" r="5" fill="${INK}"/>`;
  const second = raw(`M${cx} ${cy + 6}V${cy - 33}`, RED, 2.4);
  const rings = [[cx - 66, cy - 46, cx - 80, cy - 58], [cx - 70, cy - 24, cx - 88, cy - 26], [cx + 66, cy - 46, cx + 76, cy - 60]]
    .map(([a, b, c, d]) => raw(`M${a} ${b}L${c} ${d}`, W, 10) + raw(`M${a} ${b}L${c} ${d}`, SUN, 5)).join('');
  const bunny = animal('lapin', 'surprise', 'haut', 54, 150, 0.44);
  const { svg: label, box } = pill('18:30', 132, 204, { size: 28, bg: '#fde68a', minW: 104 });
  const css =
    '@keyframes ak{0%,40%,100%{transform:rotate(0deg)}44%{transform:rotate(-8deg)}48%{transform:rotate(8deg)}52%{transform:rotate(-7deg)}56%{transform:rotate(7deg)}60%{transform:rotate(-4deg)}64%{transform:rotate(4deg)}68%{transform:rotate(0deg)}}.ak{animation:ak 2.4s linear infinite;' + origin(cx, cy + 50) + '}' +
    '@keyframes as{to{transform:rotate(360deg)}}.as{animation:as 2.4s linear infinite;' + origin(cx, cy) + '}' +
    '@keyframes ar{0%,40%{opacity:0}46%,66%{opacity:1}72%,100%{opacity:0}}.ar{animation:ar 2.4s linear infinite;opacity:0}' +
    '@keyframes ab{0%,42%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}58%{transform:translateY(0)}64%{transform:translateY(-4px)}70%{transform:translateY(0)}}.ab{animation:ab 2.4s ease-in-out infinite;' + origin(54, 200) + '}';
  const body = [g('ar', rings), g('ak', clock + ticks + g('as', second) + hands), g('ab', ink(bunny)), label].join('');
  return { svg: svgDoc({ css, body }), frame: { ...box, rot: 0 } };
}

/* ------------------------------------------------------------------ la position : l'épingle tombe, le chien salue */
function position() {
  const tip = 146;
  const pr = 22;
  const pinX = 150;
  const pinShape = { p: [...Array.from({ length: 13 }, (_, i) => { const t = ((150 + (240 * i) / 12) * Math.PI) / 180; return [pinX + pr * Math.cos(t), tip - 1.95 * pr + pr * Math.sin(t)]; }), [pinX, tip]], c: true, r: 3 };
  const pin = ink([[RED, pinShape], [W, ell(pinX, tip - 1.95 * pr, pr * 0.38)]]);
  const waves = [0, 1].map((i) => g(`av${i}`, `<ellipse cx="${pinX}" cy="${tip + 2}" rx="26" ry="9" fill="none" stroke="#fff" stroke-width="8"/><ellipse cx="${pinX}" cy="${tip + 2}" rx="26" ry="9" fill="none" stroke="${PINK}" stroke-width="4"/>`)).join('');
  const shadow = g('ad', `<ellipse cx="${pinX}" cy="${tip + 2}" rx="17" ry="5.5" fill="${INK}" opacity=".3"/>`);
  const dog = animal('chien', 'joie', 'coucou', 70, 120, 0.5);
  const trail = raw('M40 196Q74 188 96 178T138 160', W, 9, 'stroke-dasharray="1 11"') + raw('M40 196Q74 188 96 178T138 160', '#93c5fd', 4.5, 'stroke-dasharray="1 11"');
  const { svg: label, box } = pill('Paris', 132, 208, { size: 26, minW: 96 });
  const css =
    '@keyframes ap{0%,30%{transform:translateY(0) scale(1,1)}42%{transform:translateY(-30px) scale(.96,1.05)}52%{transform:translateY(0) scale(1,1)}58%{transform:translateY(0) scale(1.16,.84)}66%{transform:translateY(-10px) scale(.96,1.05)}74%{transform:translateY(0) scale(1.06,.95)}82%,100%{transform:translateY(0) scale(1,1)}}.ap{animation:ap 2.8s ease-in-out infinite;' + origin(pinX, tip) + '}' +
    '@keyframes aw{0%,52%{transform:scale(.2);opacity:0}56%{opacity:1}96%,100%{transform:scale(1.6);opacity:0}}.av0{animation:aw 2.8s ease-out infinite;' + origin(pinX, tip + 2) + '}.av1{animation:aw 2.8s ease-out .35s infinite both;' + origin(pinX, tip + 2) + '}' +
    '@keyframes ad{0%,30%{transform:scale(1);opacity:1}42%{transform:scale(.55);opacity:.5}52%,100%{transform:scale(1);opacity:1}}.ad{animation:ad 2.8s ease-in-out infinite;' + origin(pinX, tip + 2) + '}' +
    '@keyframes ag{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}.ag{animation:ag 1.2s ease-in-out infinite;' + origin(70, 178) + '}' +
    '@keyframes at{0%,100%{transform:scale(.55) rotate(0deg);opacity:.5}50%{transform:scale(1.1) rotate(20deg);opacity:1}}.at0{animation:at 1.8s ease-in-out infinite;' + origin(206, 52) + '}';
  const body = [trail, waves, shadow, g('ap', pin), g('ag', ink(dog)), g('at0', spark(206, 52, 9)), label].join('');
  return { svg: svgDoc({ css, body }), frame: { ...box, rot: 0 } };
}

const DRAW = { texte, heure, position };

/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
/**
 * Les noms d'animation et de classe se PRÉFIXENT par sticker, comme ceux du pack (`k8-dr`, `kr-au`) : une feuille
 * de style embarquée vaut pour tout le document qui l'accueille, et deux stickers posés côte à côte (une planche, une
 * grille, une combinaison) ne doivent pas se prêter leurs mouvements.
 */
function scoped(prefix, svg) {
  const names = new Set([...svg.matchAll(/@keyframes ([a-z][a-z0-9]*)\{/g), ...svg.matchAll(/class="([a-z][a-z0-9]*)"/g)].map((m) => m[1]));
  return [...names].reduce(
    (out, n) =>
      out
        .replaceAll(`@keyframes ${n}{`, `@keyframes ${prefix}-${n}{`)
        .replaceAll(`.${n}{`, `.${prefix}-${n}{`)
        .replaceAll(`animation:${n} `, `animation:${prefix}-${n} `)
        .replaceAll(`class="${n}"`, `class="${prefix}-${n}"`),
    svg,
  );
}

export const ANIMES = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => scoped(`ks${kind[0]}`, DRAW[kind](p).svg)]));
export const ANIMES_CADRES = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => DRAW[kind](p).frame]));
