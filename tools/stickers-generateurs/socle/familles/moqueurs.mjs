// LE SOCLE DES PACKS MOQUEURS (#24037) : le texte, l'heure, la position et le direct des dix packs moqueurs (`mdr`,
// `ptdr`, `moqueries`, `cheh`, `tu-deranges`, `je-denonce`, `non-merci`, `ghoste`, `ca-chauffe`, `il-fait-froid`) et
// des moqueurs dessinés. Chaque sticker pose la MASCOTTE du pack (le visage mort de rire, le chat qui se roule, la
// langue tirée, le petit violon, le moustique, la loupe, la main qui dit non, le fantôme, le visage qui fond, celui
// qui grelotte, la grenouille hilare) dans le trait des moqueurs dessinés, l'objet de la donnée (le réveil qui sonne,
// l'épingle qui saute, le sablier qui se retourne, la voiture — de police pour qui dénonce — qui file), et un
// CONTENANT dans l'une des manières du pack (`moqueurs-peaux.mjs`) : la case de BD, la pancarte du bonhomme, le
// laser, le tag, la glace…
//
// Le contenant se DIMENSIONNE sur sa ligne : sa largeur suit le texte mesuré dans sa police et la largeur que sa zone
// compte (`countedWidth`), entre un minimum et un maximum au-delà duquel la ligne se réduit ; sa hauteur tient la
// zone que le relevé en tire. Le contenant et sa ligne ne bougent pas — c'est ce que le client réécrit, à l'arrêt —,
// tout le reste bouge. Le socle ne porte AUCUN mot figé hors de sa ligne de donnée : dans un pack écrit, le même
// dessin vaut pour chaque langue, et il écrit par zones.
import { countedWidth, hash, line, measure, prng, r1, svgDoc } from '../kit.mjs';
import { SKINS } from './moqueurs-peaux.mjs';
import {
  BLUE, INK, PINK, RED, alarm, animal, beacon, car, face, flake, ghost, hourglass, magnifier, mosquito, note, pin, road, shadow, spark, stopHand, tears, violin,
} from './moqueurs-dessins.mjs';

const g = (cls, inner) => `<g class="${cls}">${inner}</g>`;

/* ------------------------------------------------------------------ les mouvements (boucles de 0,6 s et de ses multiples) */

const ORIGIN = (o) => `transform-box:fill-box;transform-origin:${o}`;
const MOTION = {
  laugh: `@keyframes laugh{0%,100%{transform:rotate(-5deg) translateY(0)}25%{transform:rotate(0) translateY(-3px)}50%{transform:rotate(5deg) translateY(0)}75%{transform:rotate(0) translateY(-3px)}}.laugh{${ORIGIN('50% 90%')};animation:laugh .6s ease-in-out infinite}`,
  roll: `@keyframes roll{0%,100%{transform:rotate(-14deg)}50%{transform:rotate(14deg)}}.roll{${ORIGIN('50% 60%')};animation:roll 1.2s ease-in-out infinite}`,
  wig: `@keyframes wig{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}.wig{${ORIGIN('50% 100%')};animation:wig 1.2s ease-in-out infinite}`,
  bob: `@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}.bob{animation:bob 1.2s ease-in-out infinite}`,
  saw: `@keyframes saw{0%,100%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}}.saw{${ORIGIN('50% 50%')};animation:saw .6s ease-in-out infinite}`,
  buzz: `@keyframes buzz{0%,100%{transform:translate(0,0) rotate(0)}25%{transform:translate(7px,-5px) rotate(6deg)}50%{transform:translate(-2px,-8px) rotate(-4deg)}75%{transform:translate(-7px,2px) rotate(5deg)}}.buzz{${ORIGIN('50% 50%')};animation:buzz 1.2s ease-in-out infinite}`,
  scan: `@keyframes scan{0%,100%{transform:translateX(-8px) rotate(-4deg)}50%{transform:translateX(8px) rotate(4deg)}}.scan{${ORIGIN('50% 50%')};animation:scan 2.4s ease-in-out infinite}`,
  nope: `@keyframes nope{0%,100%{transform:rotate(-12deg)}50%{transform:rotate(12deg)}}.nope{${ORIGIN('50% 100%')};animation:nope .6s ease-in-out infinite}`,
  float: `@keyframes float{0%,100%{transform:translateY(0);opacity:1}50%{transform:translateY(-7px);opacity:.55}}.float{animation:float 2.4s ease-in-out infinite}`,
  chatter: `@keyframes chatter{0%,100%{transform:translateX(-1.6px)}50%{transform:translateX(1.6px)}}.chatter{animation:chatter .3s linear infinite}`,
  ring: `@keyframes ring{0%,40%,100%{transform:rotate(0)}46%{transform:rotate(-9deg)}52%{transform:rotate(9deg)}58%{transform:rotate(-7deg)}64%{transform:rotate(7deg)}70%{transform:rotate(-3deg)}76%{transform:rotate(0)}}.ring{${ORIGIN('50% 100%')};animation:ring 2.4s linear infinite}`,
  flash: `@keyframes flash{0%,40%{opacity:0}46%,70%{opacity:1}76%,100%{opacity:0}}.flash{animation:flash 2.4s linear infinite}`,
  hop: `@keyframes hop{0%,40%,100%{transform:translateY(0) scale(1,1)}52%{transform:translateY(-14px) scale(.96,1.05)}64%{transform:translateY(0) scale(1.1,.9)}74%{transform:translateY(0) scale(1,1)}}.hop{${ORIGIN('50% 100%')};animation:hop 1.2s ease-in-out infinite}`,
  squash: `@keyframes squash{0%,40%,100%{transform:scale(1)}52%{transform:scale(.6)}64%{transform:scale(1.1)}74%{transform:scale(1)}}.squash{${ORIGIN('50% 50%')};animation:squash 1.2s ease-in-out infinite}`,
  tw: `@keyframes tw{0%,100%{opacity:.35;transform:scale(.7)}50%{opacity:1;transform:scale(1)}}.tw{${ORIGIN('50% 50%')};animation:tw 1.2s ease-in-out infinite}.tw2{${ORIGIN('50% 50%')};animation:tw 1.2s ease-in-out -.6s infinite}`,
  drop: `@keyframes drop{0%{transform:translateY(-4px);opacity:0}20%{opacity:1}100%{transform:translateY(10px);opacity:0}}.drop{animation:drop 1.2s ease-in infinite}.drop2{animation:drop 1.2s ease-in -.6s infinite}`,
  fall: `@keyframes fall{0%{transform:translateY(-6px) rotate(0);opacity:0}20%{opacity:1}100%{transform:translateY(10px) rotate(60deg);opacity:0}}.fall{${ORIGIN('50% 50%')};animation:fall 2.4s linear infinite}.fall2{${ORIGIN('50% 50%')};animation:fall 2.4s linear -1.2s infinite}`,
  rise: `@keyframes rise{0%{transform:translateY(4px);opacity:0}30%{opacity:1}100%{transform:translateY(-8px);opacity:0}}.rise{animation:rise 1.2s ease-out infinite}.rise2{animation:rise 1.2s ease-out -.6s infinite}`,
  flick: `@keyframes flick{0%,100%{transform:scale(1,.86)}50%{transform:scale(.94,1.08)}}.flick{${ORIGIN('50% 100%')};animation:flick .6s ease-in-out infinite}.flick2{${ORIGIN('50% 100%')};animation:flick .6s ease-in-out -.3s infinite}`,
  glit: `@keyframes glit{0%,18%{opacity:0;transform:translateX(0)}20%,34%{opacity:1;transform:translateX(-3px)}36%,62%{opacity:0;transform:translateX(0)}64%,72%{opacity:1;transform:translateX(3px)}74%,100%{opacity:0;transform:translateX(0)}}.glit{animation:glit 1.2s steps(1) infinite}.glit2{animation:glit 1.2s steps(1) -.6s infinite}`,
  blink: `@keyframes blink{0%,100%{opacity:1}50%{opacity:.2}}.blink{animation:blink .6s linear infinite}`,
  pop: `@keyframes pop{0%,100%{transform:scale(.78)}50%{transform:scale(1.1)}}.pop{${ORIGIN('50% 50%')};animation:pop 1.2s ease-in-out infinite}.pop2{${ORIGIN('50% 50%')};animation:pop 1.2s ease-in-out -.6s infinite}`,
  poke: `@keyframes poke{0%,100%{transform:translate(0,0)}50%{transform:translate(4px,-4px)}}.poke{animation:poke .6s ease-in-out infinite}`,
  stamp: `@keyframes stamp{0%,100%{transform:translateY(-7px) rotate(-10deg)}40%{transform:translateY(-7px) rotate(-10deg)}55%{transform:translateY(1px) rotate(0)}70%{transform:translateY(0) rotate(0)}}.stamp{${ORIGIN('50% 100%')};animation:stamp 1.2s ease-in-out infinite}`,
  drip: `@keyframes drip{0%,100%{transform:scaleY(1)}50%{transform:scaleY(1.2)}}.drip{${ORIGIN('50% 0%')};animation:drip 1.2s ease-in-out infinite}.drip2{${ORIGIN('50% 0%')};animation:drip 1.2s ease-in-out -.6s infinite}`,
  flip: `@keyframes flip{0%,40%{transform:rotate(0)}50%,90%{transform:rotate(180deg)}100%{transform:rotate(360deg)}}.flip{${ORIGIN('50% 50%')};animation:flip 4.8s ease-in-out infinite}`,
  beam: `@keyframes beam{0%,100%{opacity:1}50%{opacity:.15}}.beam{animation:beam .3s linear infinite}`,
};
const REFS = { tw2: 'tw', drop2: 'drop', fall2: 'fall', rise2: 'rise', flick2: 'flick', glit2: 'glit', pop2: 'pop', drip2: 'drip' };

/**
 * Les noms d'animation et de classe se PRÉFIXENT par sticker : une feuille de style embarquée vaut pour tout le
 * document qui l'accueille, et deux stickers posés côte à côte ne doivent pas se prêter leurs mouvements.
 */
function scoped(prefix, svg) {
  const names = new Set([...svg.matchAll(/@keyframes ([a-z][a-z0-9]*)\{/g), ...svg.matchAll(/\.([a-z][a-z0-9]*)\{/g)].map((m) => m[1]));
  return [...names].reduce(
    (out, n) =>
      out
        .replaceAll(`@keyframes ${n}{`, `@keyframes ${prefix}${n}{`)
        .replaceAll(`.${n}{`, `.${prefix}${n}{`)
        .replaceAll(`animation:${n} `, `animation:${prefix}${n} `)
        .replace(new RegExp(`class="${n}"`, 'g'), `class="${prefix}${n}"`),
    svg,
  );
}

/** Le CSS d'un dessin : les mouvements dont il porte la classe, et ceux propres au sticker. */
const cssFor = (body, own) => {
  const used = new Set([...body.matchAll(/class="([a-z0-9]+)"/g)].map((m) => REFS[m[1]] ?? m[1]));
  return [...used].flatMap((c) => (MOTION[c] ? [MOTION[c]] : [])).join('') + own.join('');
};

/* ------------------------------------------------------------------ les mascottes des packs */

const larmes = (cx, cy, r) => {
  const [left, right] = tears(cx, cy, r);
  return g('drop', left) + g('drop2', right);
};
/** La mascotte de chaque pack, centrée en (`cx`, `cy`), de rayon `r` : un fragment qui porte son mouvement. */
const MASCOTS = {
  rire: (cx, cy, r) => g('laugh', face(cx, cy, r, { eyes: 'rire', mouth: 'rire', blush: PINK })) + larmes(cx, cy, r),
  chat: (cx, cy, r) => g('roll', animal('chat', 'joie', cx, cy + r * 0.08, r / 68)) + larmes(cx, cy, r * 0.96),
  langue: (cx, cy, r) => g('wig', face(cx, cy, r, { eyes: 'clin', brows: 'moque', mouth: 'langue', blush: PINK })),
  violon: (cx, cy, r) =>
    g('bob', face(cx - r * 0.18, cy, r * 0.86, { eyes: 'plisse', brows: 'moque', mouth: 'moue', blush: PINK })) +
    g('saw', violin(cx + r * 0.78, cy + r * 0.3, r / 72)) +
    g('tw', note(cx + r * 1.02, cy - r * 0.62, r / 80)) +
    g('tw2', note(cx - r * 0.98, cy - r * 0.78, r / 96, '#db2777')),
  moustique: (cx, cy, r) => {
    const lines = `<path d="M${r1(cx - r * 1.05)} ${r1(cy - r * 0.3)}h${r1(r * 0.3)}M${r1(cx - r * 1.1)} ${r1(cy + r * 0.05)}h${r1(r * 0.36)}M${r1(cx - r * 1.0)} ${r1(cy + r * 0.4)}h${r1(r * 0.26)}" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`;
    return g('blink', lines) + g('buzz', mosquito(cx + r * 0.1, cy, r / 34));
  },
  loupe: (cx, cy, r) => g('scan', magnifier(cx - r * 0.2, cy - r * 0.2, r / 50)) + g('tw', spark(cx + r * 0.72, cy - r * 0.7, r * 0.16, '#fde68a')),
  stop: (cx, cy, r) => g('nope', stopHand(cx + r * 0.16, cy + r * 0.04, r / 48)),
  fantome: (cx, cy, r) => g('float', ghost(cx, cy + r * 0.02, r / 46)) + g('tw', spark(cx + r * 0.9, cy - r * 0.5, r * 0.14, '#c7d2fe')) + g('tw2', spark(cx - r * 0.92, cy + r * 0.2, r * 0.11, '#c7d2fe')),
  chaud: (cx, cy, r) => g('bob', face(cx, cy, r, { skin: '#fb923c', eyes: 'plisse', brows: 'colere', mouth: 'chaud', blush: RED })) + larmes(cx, cy - r * 0.3, r * 0.92),
  froid: (cx, cy, r) => g('chatter', face(cx, cy, r, { skin: '#bae6fd', eyes: 'rond', mouth: 'claque', blush: '#93c5fd' })) + g('tw', flake(cx + r * 1.0, cy - r * 0.62, r * 0.16)) + g('tw2', flake(cx - r * 1.0, cy - r * 0.2, r * 0.13)),
  grenouille: (cx, cy, r) => g('laugh', animal('grenouille', 'joie', cx, cy + r * 0.04, r / 64)) + larmes(cx, cy + r * 0.1, r),
};

/* ------------------------------------------------------------------ le contenant, dimensionné sur sa ligne */

const SAMPLE = { heure: '18:30', position: 'Paris', trajet: '2,4 km', rebours: 'J-3' };
const LEFT = 6;
const RIGHT = 234;
const TOP = 6;
const BOTTOM = 234;

/**
 * La boîte de la ligne (`x0`…`y1`, centrée en `cx`, `cy`), la taille de sa police et les marges de dessin de la peau.
 * `at` place la boîte : `bottom` la pose au bas de la toile, `top` en haut, sinon elle est centrée en `cy`.
 */
function sized(str, skin, { cx, cy, at, size, minW, maxW }) {
  const font = skin.digits !== undefined && /\d/.test(str) ? skin.digits : skin.font;
  const size0 = size * (skin.scale ?? 1);
  const swell = (n) => (skin.swell ? n * 0.07 : 0);
  const left = (skin.aside ?? 0) + skin.mx;
  const room = RIGHT - LEFT - left - skin.mx - skin.padX;
  const cap = Math.min(maxW, room / (1 + (skin.swell ? 0.14 : 0)));
  const drawn = Math.max(measure(str, font, size0), countedWidth(str, font, size0) ?? 0);
  const s = drawn > cap ? (size0 * cap) / drawn : size0;
  const tw = Math.min(drawn, cap);
  const w = Math.max(minW, tw + skin.padX);
  const h = Math.max(s * 0.74, Math.min(s, 45) * 1.2) + skin.padY;
  const mx0 = left + swell(w);
  const mx1 = skin.mx + swell(w);
  const tilt = Math.abs(Math.sin(((skin.rot ?? 0) * Math.PI) / 180)) * (w / 2 + skin.mx);
  const [my0, my1] = skin.my.map((m) => m + swell(h) + tilt);
  const x = Math.max(LEFT + mx0 + w / 2, Math.min(RIGHT - mx1 - w / 2, cx + (skin.aside ?? 0) / 2));
  const y = at === 'bottom' ? BOTTOM - my1 - h / 2 : at === 'top' ? TOP + my0 + h / 2 : Math.max(TOP + my0 + h / 2, Math.min(BOTTOM - my1 - h / 2, cy));
  return { cx: x, cy: y, w, h, x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2, size: s, font, top: y - h / 2 - my0, bottom: y + h / 2 + my1 };
}

/** Le contenant dans sa peau, sa ligne au milieu, penchés ensemble : le dessin, son CSS propre, et le cadre. */
function holder(p, kind, str, spec) {
  const skin = SKINS[p.skins[kind]];
  const b = sized(str, skin, spec);
  const rnd = prng(hash(`${p.pack}.${kind}`));
  const art = skin.draw(b, rnd, p);
  const text = `<path data-t="0" d="${line(str, b.font, b.size, { x: b.cx, cy: b.cy }).d}" fill="${skin.ink}"/>`;
  const rot = skin.rot ?? 0;
  const svg = `<g transform="rotate(${rot} ${r1(b.cx)} ${r1(b.cy)})">${art.back}${text}${art.front}</g>`;
  return { svg, css: art.css ? [art.css] : [], b, frame: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, rot, cx: b.cx, cy: b.cy } };
}

/* ------------------------------------------------------------------ les sortes */

const mascot = (p, cx, cy, r) => MASCOTS[p.mascot](cx, cy, r);
const ringLines = (cx, cy, r) =>
  g('flash', `<path d="M${r1(cx - r * 1.28)} ${r1(cy - r * 0.7)}q${r1(-r * 0.2)} ${r1(r * 0.36)} 0 ${r1(r * 0.7)}M${r1(cx - r * 1.5)} ${r1(cy - r * 0.92)}q${r1(-r * 0.3)} ${r1(r * 0.58)} 0 ${r1(r * 1.12)}M${r1(cx + r * 1.28)} ${r1(cy - r * 0.7)}q${r1(r * 0.2)} ${r1(r * 0.36)} 0 ${r1(r * 0.7)}M${r1(cx + r * 1.5)} ${r1(cy - r * 0.92)}q${r1(r * 0.3)} ${r1(r * 0.58)} 0 ${r1(r * 1.12)}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`);

/** Le texte : la mascotte en grand, le contenant sous elle. */
function texte(p) {
  const h = holder(p, 'texte', p.texte, { cx: 120, at: 'bottom', size: 34, minW: 96, maxW: 168 });
  const r = Math.min(52, (h.b.top - 14) / 2 - 4);
  return { body: mascot(p, 120, 10 + r + 4, r) + h.svg, h };
}

/** L'heure : le réveil sonne, la mascotte sursaute à côté. */
function heure(p) {
  const h = holder(p, 'heure', '18:30', { cx: 120, at: 'bottom', size: 36, minW: 100, maxW: 128 });
  const room = h.b.top - 10;
  const r = Math.min(32, room / 2.5);
  const cy = 10 + r * 1.3;
  return { body: ringLines(66, cy, r) + g('ring', alarm(66, cy, r, p.clock ?? RED)) + mascot(p, 172, cy + 4, Math.min(34, room / 2.3)) + h.svg, h };
}

/** La position : l'épingle saute sur son ombre, la mascotte la regarde. */
function position(p) {
  const h = holder(p, 'position', 'Paris', { cx: 120, at: 'bottom', size: 36, minW: 100, maxW: 140 });
  const tip = Math.min(126, h.b.top - 10);
  const pr = Math.min(22, (tip - 18) / 3.2);
  const mr = Math.min(36, (tip - 12) / 2.3);
  return { body: g('squash', shadow(154, tip + 2, pr)) + g('hop', pin(154, tip, pr, p.pinCol ?? RED)) + mascot(p, 70, tip - mr - 4, mr) + h.svg, h };
}

/** Le compte à rebours : le sablier se retourne, la mascotte trépigne, la page dit J-3. */
function rebours(p) {
  const h = holder(p, 'rebours', 'J-3', { cx: 170, cy: 134, size: 50, minW: 88, maxW: 96 });
  const sparks = g('tw', spark(110, 30, 7)) + g('tw2', spark(26, 212, 6, '#fda4af'));
  return { body: g('flip', hourglass(60, 128, 0.8, p.sand ?? '#facc15')) + mascot(p, 180, 48, 30) + sparks + h.svg, h };
}

/** Le trajet : la voiture file sur la route jusqu'à l'épingle, la mascotte la regarde partir. */
function trajet(p) {
  const h = holder(p, 'trajet', '2,4 km', { cx: 120, at: 'top', size: 32, minW: 100, maxW: 140 });
  const y = Math.max(150, h.b.bottom + 58);
  const s = 0.76;
  const from = 54;
  const to = 156;
  const cy = y - 15;
  const police = p.police === true;
  const ride = `<g class="drive">${car(from, cy, s, p.car ?? BLUE, police)}${police ? g('beam', beacon(from, cy, s)) : ''}</g>`;
  const css = `@keyframes drive{0%{transform:translateX(0);opacity:1}72%{transform:translateX(${to - from}px);opacity:1}82%{transform:translateX(${to - from}px);opacity:0}84%{transform:translateX(0);opacity:0}100%{transform:translateX(0);opacity:1}}.drive{animation:drive 4.8s ease-in-out infinite}`;
  const dust = g('rise', `<circle cx="${from - 40}" cy="${y - 4}" r="4" fill="#cbd5e1"/>`) + g('rise2', `<circle cx="${from - 48}" cy="${y - 10}" r="3" fill="#e2e8f0"/>`);
  const mr = Math.min(28, (BOTTOM - y - 22) / 2);
  return { body: road(18, 222, y) + g('squash', shadow(212, y - 2, 11)) + g('hop', pin(212, y - 4, 12, p.pinCol ?? RED)) + `<g class="drive">${dust}</g>` + ride + mascot(p, 52, y + 18 + mr, mr) + h.svg, h, css: [css] };
}

const DRAW = { texte, heure, position, rebours, trajet };

function drawn(p, kind) {
  const { body, h, css = [] } = DRAW[kind](p);
  const prefix = `q${hash(`${p.pack}${kind}`).toString(36).slice(0, 4)}`;
  return { svg: scoped(prefix, svgDoc({ css: cssFor(body, [...css, ...h.css]), body })), frame: h.frame };
}

/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
export const MOQUEURS = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => drawn(p, kind).svg]));
export const MOQUEURS_CADRES = Object.fromEntries(Object.keys(DRAW).map((kind) => [kind, (p) => drawn(p, kind).frame]));
