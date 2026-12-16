// LE KIT DU SOCLE DE MEE ET MEO (#24039, #24024) : ce que partagent les dessins du socle des cinq packs de Mee et Meo
// — le colibri même des packs (`apps/web/src/lib/mee/art.ts`, le dessin que la feuille, la bulle et les films servent),
// leurs accessoires (`props.ts`), leurs compositions (`kit.ts`), leurs mouvements (`motion.ts`) et leur découpe
// d'autocollant (`render.ts` : contour blanc de 3,2, ombre douce). Rien n'est redessiné ici : un accessoire ou une
// pose retouchés dans le web le sont aussi dans le socle au prochain `build.mjs`.
//
// Le dessin de Mee vit en TypeScript ; Node le lit tel quel (types effacés), mais ses imports internes n'ont pas
// d'extension : un crochet de résolution leur rend `.ts`, pour ces seuls fichiers.
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { countedWidth, hash, line, measure, r1, REPO, svgDoc } from '../kit.mjs';

const MEE = join(REPO, 'apps/web/src/lib/mee');
const MEE_URL = pathToFileURL(`${MEE}/`).href;

if (typeof registerHooks === 'function') {
  registerHooks({
    resolve(specifier, context, next) {
      const parent = context.parentURL ?? '';
      if (parent.startsWith(MEE_URL) && /^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)) {
        const url = new URL(`${specifier}.ts`, parent);
        if (existsSync(fileURLToPath(url))) return next(url.href, context);
      }
      return next(specifier, context);
    },
  });
}

const art = await import(pathToFileURL(join(MEE, 'art.ts')).href);
const props = await import(pathToFileURL(join(MEE, 'props.ts')).href);
const kit = await import(pathToFileURL(join(MEE, 'kit.ts')).href);
const motion = await import(pathToFileURL(join(MEE, 'motion.ts')).href);

export const { INK, MEE_PALETTES, PAPER, bird, heartPath, placed } = art;
export const { P, at } = props;
export const { many, hearts, sparkles, sunAt } = kit;
const { motionCss } = motion;

/** La police des lignes de donnée : une ronde très grasse, la main du bandeau des Instants de Mee (« system-ui 900 »). */
export const FONT = 'baloo2-800';

/** La découpe d'autocollant de Mee (`render.ts`), sur la toile de 240 du catalogue. */
const CUT =
  '<filter id="cut" filterUnits="userSpaceOnUse" x="0" y="0" width="240" height="240" color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="dilate" radius="3.2" result="grown"/><feGaussianBlur in="grown" stdDeviation="1.6" result="soft"/><feComponentTransfer in="soft" result="cut"><feFuncA type="linear" slope="5" intercept="-0.9"/></feComponentTransfer><feFlood flood-color="#ffffff"/><feComposite in2="cut" operator="in" result="paper"/><feGaussianBlur in="cut" stdDeviation="2.4" result="haze"/><feOffset in="haze" dy="2.2" result="drop"/><feFlood flood-color="#1c1941" flood-opacity=".26"/><feComposite in2="drop" operator="in" result="shadow"/><feMerge><feMergeNode in="shadow"/><feMergeNode in="paper"/><feMergeNode in="SourceGraphic"/></feMerge></filter>';

/** Le personnage principal d'un pack et, pour le duo, son partenaire. */
export const lead = (p) => (p.cast === 'meo' ? 'meo' : 'mee');
export const crestOf = (c) => MEE_PALETTES[c].crest;
export const heartOf = (c) => MEE_PALETTES[c].heartB;

/** L'identifiant des dégradés d'un dessin : propre au pack et à la sorte, stable d'un passage à l'autre. */
export const uidOf = (p, kind) => `m${hash(`${p.pack}.${kind}`).toString(36).slice(0, 5)}`;

/**
 * Un colibri posé : la boîte de 140 de `art.ts`, coin haut-gauche en (`x`, `y`), à l'échelle `k`, retourné s'il
 * regarde vers la gauche. Le rôle `b<n>` porte le mouvement du corps ; `wl<n>`, `wr<n>` et `e<n>` sont dans le dessin.
 */
export function hummingbird(c, pose, { x, y, k = 1, n = 1, uid, flip = false }) {
  const transform = flip ? `translate(${r1(x + 140 * k)} ${r1(y)}) scale(${-k} ${k})` : `translate(${r1(x)} ${r1(y)}) scale(${k})`;
  return placed(transform, bird(c, pose, n, uid), `b${n}`);
}

/** Une ombre au sol, comme sous les personnages de Mee. */
export const shadow = (x, y, w = 34) => `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(w)}" ry="5" fill="${INK}" opacity=".12"/>`;

/**
 * La taille d'une ligne qui tient dans `maxText`, et la largeur qu'elle occupe : la plus grande du dessin et de celle
 * que sa zone COMPTE (`countedWidth`), pour que le contenant tienne aussi le texte que le client y réécrira.
 */
export function fitted(str, size, maxText) {
  const w = Math.max(measure(str, FONT, size), countedWidth(str, FONT, size) ?? 0);
  const s = w > maxText ? (size * maxText) / w : size;
  return { s, w: Math.min(w, maxText) };
}

/** La ligne de donnée : un tracé dans la police du bandeau, marqué `data-t`, que le relevé relit. */
export const datum = (str, size, o) => `<path data-t="0" d="${line(str, FONT, size, o).d}" fill="${o.fill ?? INK}"/>`;

/**
 * Un CONTENANT de Mee qui se dimensionne sur sa ligne — la pancarte (`sign`), la bulle (`speech`), le bandeau des
 * Instants (`band`) : fond clair, contour encre de 2,4, coins ronds. Sa largeur suit le texte entre `minW` et `maxW`,
 * au-delà de quoi la ligne se réduit ; il reste dans la toile (`lo`, `hi`) en glissant, jamais en coupant. Il ne bouge
 * pas : sa ligne est celle que le client réécrit, à l'arrêt. Rend le dessin, la ligne et le cadre (la boîte).
 */
export function holder(str, { cx, cy, size = 28, minW = 100, maxW = 196, padX = 34, padY = 26, fill = PAPER, ink = INK, rx = null, lo = 14, hi = 226, under = '', tail = null }) {
  const { s, w } = fitted(str, size, maxW - padX);
  const width = Math.max(minW, w + padX);
  const height = s * 0.74 + padY;
  const x = Math.max(lo + width / 2, Math.min(hi - width / 2, cx));
  const box = { x0: x - width / 2, y0: cy - height / 2, x1: x + width / 2, y1: cy + height / 2 };
  const radius = rx ?? Math.min(17, height / 2);
  const card = `<rect x="${r1(box.x0)}" y="${r1(box.y0)}" width="${r1(width)}" height="${r1(height)}" rx="${r1(radius)}" fill="${fill}" stroke="${INK}" stroke-width="2.4"/>`;
  const tailSvg = tail === null ? '' : speechTail(box, tail, fill);
  return { svg: `${under}${card}${tailSvg}`, text: datum(str, s, { x, cy, fill: ink }), frame: { ...box, rot: 0, cx: x, cy } };
}

/**
 * La pointe d'une bulle de Mee (`speech`) : partie du bord bas, entre `from` et `from + base`, vers `to` ; un pan du
 * fond recouvre le contour à sa racine, si bien que bulle et pointe ne font qu'un trait.
 */
function speechTail(box, { at: from, base = 18, to }, fill) {
  const a = [Math.max(box.x0 + 14, Math.min(box.x1 - 14 - base, from)), box.y1];
  const b = [a[0] + base, box.y1];
  const d = `M${r1(a[0])} ${r1(a[1] - 1.2)}L${r1(to[0])} ${r1(to[1])}L${r1(b[0])} ${r1(b[1] - 1.2)}Z`;
  return `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><rect x="${r1(a[0] + 2.2)}" y="${r1(box.y1 - 3.4)}" width="${r1(base - 4.4)}" height="4.6" fill="${fill}"/>`;
}

/** Un petit pictogramme posé sur le bord gauche d'un contenant, comme l'épingle du bandeau d'un Instant de lieu. */
export const onRim = (frame, inner, k = 0.55, dy = -4) => at(frame.x0 + 4, frame.cy + dy, inner, { s: k });

/**
 * Le dessin complet : la découpe de Mee, puis la scène sous sa classe racine (`mee-s`), dont `motion` (les gestes de
 * `motion.ts`, rôle par rôle) et `extra` (des images clés propres au socle) règlent le mouvement.
 */
export function meeDoc({ body, motion: m, extra = '' }) {
  const root = 'mee-s';
  return svgDoc({ css: motionCss(root, m) + extra, defs: CUT, body: `<g filter="url(#cut)"><g class="${root}">${body}</g></g>` });
}

/** Une boucle de vol le long d'une route : des images clés de translation, relatives au premier point. */
export function routeKeyframes(name, points, { hold = 0.12 } = {}) {
  const [x0, y0] = points[0];
  const span = 1 - hold;
  const steps = points.map(([x, y], i) => `${Math.round((i / (points.length - 1)) * span * 100)}%{transform:translate(${r1(x - x0)}px,${r1(y - y0)}px)}`).join('');
  const [xl, yl] = points.at(-1);
  return `@keyframes ${name}{${steps}100%{transform:translate(${r1(xl - x0)}px,${r1(yl - y0)}px)}}`;
}

/** Les points d'une courbe de Bézier cubique, pour qu'un vol suive la route dessinée. */
export const bezier = ([p0, p1, p2, p3], n = 8) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const u = 1 - t;
    return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]);
  });
