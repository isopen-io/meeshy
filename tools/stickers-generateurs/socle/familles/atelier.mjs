// LE SOCLE DES NEUF PACKS DE L'ATELIER V6 (#24038) : le texte, l'heure, la position et le direct de `calendrier`,
// `meteo-fetes`, `lieux`, `monuments`, `duos`, `kawaii`, `droles`, `culture` et `geek`. Leur générateur vit hors du
// dépôt (#23804) : leur style est repris de leurs SVG. Chaque sticker pose les PERSONNAGES du pack, lus dans ses
// stickers (`atelier-kit.mjs` › `cast`) — le réveil du calendrier, le soleil à lunettes, le vélo de la grenouille, la
// tour Eiffel, le ballon des duos, le bubble tea, le pigeon, les masques, le canard en plastique… — avec leurs
// mouvements, puis le CONTENANT de la donnée dans la manière du pack (`atelier-contenants.mjs`) : il se dimensionne
// sur sa ligne et ne bouge pas, c'est ce que le client réécrit.
//
//   node tools/stickers-generateurs/socle/familles/atelier.mjs --inspecte <dossier/nom>   les éléments d'un sticker
//
// Le socle ne porte AUCUN mot figé hors de sa ligne : dans un pack écrit (`calendrier`), le même dessin vaut pour
// chaque langue.
import { fileURLToPath } from 'node:url';

import { hash, svgDoc } from '../kit.mjs';
import { CONTAINERS, datum, hold } from './atelier-contenants.mjs';
import { cast, source } from './atelier-kit.mjs';
import { MANNERS, SCENES } from './atelier-scenes.mjs';

const SAMPLE = { heure: '18:30', position: 'Paris', trajet: '2,4 km', rebours: 'J-3' };

/** Les mouvements que le socle ajoute : l'épingle qui saute, les étincelles, le trajet qui file. */
const MOTION = {
  hop: (n) => `@keyframes ${n}hop{0%,40%,100%{transform:translateY(0) scale(1,1)}52%{transform:translateY(-10px) scale(.96,1.05)}64%{transform:translateY(0) scale(1.08,.92)}74%{transform:translateY(0) scale(1,1)}}.${n}hop{transform-box:fill-box;transform-origin:50% 100%;animation:${n}hop 2s ease-in-out infinite}`,
  tw: (n) => `@keyframes ${n}tw{0%,100%{opacity:.35;transform:scale(.6)}50%{opacity:1;transform:scale(1.1)}}.${n}tw{transform-box:fill-box;transform-origin:50% 50%;animation:${n}tw 2s ease-in-out infinite}.${n}tw2{transform-box:fill-box;transform-origin:50% 50%;animation:${n}tw 2s ease-in-out -1s infinite}`,
  drive: (n, [a, b]) =>
    `@keyframes ${n}drive{0%{transform:translateX(${a}px);opacity:1}72%{transform:translateX(${b}px);opacity:1}82%{transform:translateX(${b}px);opacity:0}84%{transform:translateX(${a}px);opacity:0}100%{transform:translateX(${a}px);opacity:1}}.${n}drive{animation:${n}drive 3s ease-in-out infinite}`,
};

/** Un sticker : la scène du pack pour cette sorte. Rend le dessin et le cadre de sa ligne. */
function drawn(p, kind) {
  const scene = SCENES[p.pack][kind];
  const manner = MANNERS[p.pack];
  const n = `a${hash(`${p.pack}.${kind}`).toString(36).slice(0, 5)}`;
  const str = kind === 'texte' ? p.texte : SAMPLE[kind];
  const b = hold(str, { font: manner.font, size: manner.size, ...scene.box });
  const of = (v) => (typeof v === 'function' ? v(b) : v ?? 0);
  const casts = scene.cast.map((c, i) => cast(c.src, { drop: c.drop, k: c.k ?? 1, dx: of(c.dx), dy: of(c.dy), to: `${n}${i}`, cls: c.cls && `${n}${c.cls}` }));
  const extra = (list = []) => list.map((e) => (e.cls ? `<g class="${n}${e.cls}">${e.svg}</g>` : e.svg)).join('');
  const tilt = scene.tilt ?? 0;
  const container = CONTAINERS[scene.skin](b, { ...scene, tail: scene.tail?.(b) }) + datum(b, scene.ink ?? manner.ink);
  const body = `${extra(scene.under)}${casts.map((c) => c.art).join('')}${tilt ? `<g transform="rotate(${tilt} ${b.cx} ${b.cy})">${container}</g>` : container}${extra(scene.over)}`;
  const used = (cls) => body.includes(`class="${n}${cls}`);
  const css = [
    ...casts.map((c) => c.css),
    ...(used('hop') ? [MOTION.hop(n)] : []),
    ...(used('tw') ? [MOTION.tw(n)] : []),
    ...(used('drive') ? [MOTION.drive(n, scene.drive)] : []),
  ];
  const defs = casts.map((c) => c.defs).join('');
  return { svg: svgDoc({ css: css.join(''), defs, body }), frame: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, rot: tilt, cx: b.cx, cy: b.cy } };
}

const KINDS = ['texte', 'heure', 'position', 'trajet', 'rebours'];
/** Le dessin de chaque sorte, et le cadre de sa ligne de donnée (la boîte que le client ne doit jamais quitter). */
export const ATELIER = Object.fromEntries(KINDS.map((kind) => [kind, (p) => drawn(p, kind).svg]));
export const ATELIER_CADRES = Object.fromEntries(KINDS.map((kind) => [kind, (p) => drawn(p, kind).frame]));

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--inspecte') {
  process.argv.slice(3).forEach((name) => {
    const { els } = source(name);
    process.stdout.write(`${name}\n${els.map((el, i) => `  ${i} ${el.slice(0, 110)}`).join('\n')}\n`);
  });
}
