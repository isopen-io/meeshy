// LES CONTENANTS DE L'ATELIER V6 (#24038) : la pièce qui porte la ligne de donnée, une par manière de pack, relue
// dans leurs stickers — la pilule de couleur du calendrier, l'étiquette organique des duos, la plaque vissée des lieux
// et sa route, la plaque de laiton des monuments, la page à anneaux, le ticket et le cartel de la culture, l'écran du
// geek, l'étiquette pastel du kawaii, la pancarte des drôles. Chacune se DIMENSIONNE sur sa ligne (`hold`) et ne bouge
// pas : c'est ce que le client réécrit.
import { countedWidth, line, measure, r1 } from '../kit.mjs';
import { INK, SW, ell, halo, ink, paint, poly, rr } from './atelier-kit.mjs';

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
 * Un contenant dimensionné sur sa ligne, centré en (`cx`, `cy`) : sa boîte, la taille de sa ligne. Sa hauteur loge
 * la zone que le relevé en tire (1,2 fois la taille) ; sa largeur suit le texte, entre `minW` et `maxW` + `padX`, et
 * la boîte reste entre `lo` et `hi`.
 */
export function hold(str, { cx, cy, font, size, minW = 70, maxW = 160, padX = 30, padY = 6, lo = 14, hi = 226 }) {
  const f = fitted(str, font, size, Math.min(maxW, hi - lo - padX));
  const w = Math.min(hi - lo, Math.max(minW, f.w + padX));
  const h = f.size * 1.32 + padY;
  const x = Math.max(lo + w / 2, Math.min(hi - w / 2, cx));
  return { x0: x - w / 2, y0: cy - h / 2, x1: x + w / 2, y1: cy + h / 2, cx: x, cy, w, h, size: f.size, font, str };
}

/**
 * La ligne de donnée, marquée `data-t` : ses couches (contour puis encre) d'un même tracé. Sa ligne de base se pose
 * à 0,32 fois la taille sous le centre du contenant : c'est là que la mise en page partagée centre la zone qu'elle en
 * tire (`STICKER_TEXT_BASELINE` − la demi-hauteur de ligne), quelle que soit la hauteur de capitale que la police
 * déclare.
 */
export function datum(b, layers) {
  const { d } = line(b.str, b.font, b.size, { x: b.cx, y: b.cy + 0.32 * b.size, maxW: b.w - 10 });
  return layers.map((attrs) => `<path data-t="0" d="${d}" ${attrs}/>`).join('');
}
export const solid = (color) => [`fill="${color}"`];
export const outlined = (color, w = 5) => [`fill="none" stroke="${INK}" stroke-width="${w}" stroke-linejoin="round"`, `fill="${color}"`];

/** Des formes fusionnées : un seul liseré, les traits, puis les aplats — la jonction d'une bulle et de sa queue ne se voit pas. */
const merged = (ds, fill) => `${halo(ds)}${ds.map((d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${SW}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}${ds.map((d) => `<path d="${d}" fill="${fill}"/>`).join('')}`;

const tailTo = (b, [tx, ty], width = 22) => {
  const up = ty < b.cy;
  const edge = up ? b.y0 + 4 : b.y1 - 4;
  const at = Math.max(b.x0 + 16 + width / 2, Math.min(b.x1 - 16 - width / 2, tx));
  return poly([at - width / 2, edge], [tx, ty], [at + width / 2, edge]);
};

/** L'étiquette organique des duos : la pilule qui se bombe, comme celles des heures et des lieux du pack. */
const organic = (b) => {
  const { x0, y0, x1, y1 } = b;
  const m = (y0 + y1) / 2;
  const bulge = Math.min(6, b.h * 0.16);
  return `M${r1(x0 + 6)} ${r1(y1 - 2)}Q${r1(x0 - 4)} ${r1(m)} ${r1(x0 + 8)} ${r1(y0 + 3)}Q${r1((x0 + x1) / 2)} ${r1(y0 - bulge)} ${r1(x1 - 8)} ${r1(y0 + 3)}Q${r1(x1 + 4)} ${r1(m)} ${r1(x1 - 6)} ${r1(y1 - 2)}Q${r1((x0 + x1) / 2)} ${r1(y1 + bulge)} ${r1(x0 + 6)} ${r1(y1 - 2)}Z`;
};

/**
 * Les contenants, par manière. Chacun rend son dessin pour la boîte `b` ; `o.fill` est sa couleur, `o.tail` la pointe
 * de sa queue quand il parle.
 */
export const CONTAINERS = {
  /** La pilule pleine du calendrier, son texte blanc. */
  pill: (b, o) => (o.tail ? merged([rr(b.x0, b.y0, b.w, b.h, b.h / 2), tailTo(b, o.tail)], o.fill) : merged([rr(b.x0, b.y0, b.w, b.h, b.h / 2)], o.fill)),
  /** L'étiquette organique des duos. */
  organic: (b, o) => merged(o.tail ? [organic(b), tailTo(b, o.tail)] : [organic(b)], o.fill),
  /** La bulle arrondie (lieux, monuments, météo, kawaii, geek). */
  bubble: (b, o) => merged([rr(b.x0, b.y0, b.w, b.h, Math.min(o.r ?? 14, b.h / 2)), tailTo(b, o.tail)], o.fill),
  /** Le badge blanc de la météo (celui des températures). */
  badge: (b, o) => merged([rr(b.x0, b.y0, b.w, b.h, 9)], o.fill),
  /** Le panneau des lieux : le cadre de couleur, le fond blanc. */
  panneau: (b, o) => `${merged([rr(b.x0 - 5, b.y0 - 5, b.w + 10, b.h + 10, 10)], o.frame)}${paint(rr(b.x0, b.y0, b.w, b.h, 6), o.fill, 2.4)}`,
  /** La plaque vissée des lieux : blanche, une vis à chaque bout. */
  plate: (b, o) =>
    `${merged([rr(b.x0, b.y0, b.w, b.h, 9)], o.fill)}${[b.x0 + 9, b.x1 - 9].map((x) => `${paint(ell(x, b.cy, 3.4), '#ffffff', 3.4)}`).join('')}`,
  /** La route des lieux : l'asphalte, ses deux lignes pointillées. */
  road: (b, o) =>
    `${merged([rr(b.x0, b.y0, b.w, b.h, 10)], o.fill)}${[b.y0 + 6, b.y1 - 6].map((y) => `<path d="M${r1(b.x0 + 14)} ${r1(y)}L${r1(b.x1 - 14)} ${r1(y)}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="7 7"/>`).join('')}`,
  /** La plaque de laiton des monuments : un filet clair, quatre rivets. */
  plaque: (b, o) =>
    `${merged([rr(b.x0, b.y0, b.w, b.h, 6)], o.fill)}<path d="${rr(b.x0 + 5, b.y0 + 5, b.w - 10, b.h - 10, 3)}" fill="none" stroke="${o.line}" stroke-width="2.2"/>${[
      [b.x0 + 9, b.y0 + 9], [b.x1 - 9, b.y0 + 9], [b.x0 + 9, b.y1 - 9], [b.x1 - 9, b.y1 - 9],
    ].map(([x, y]) => `<path d="${ell(x, y, 2.2)}" fill="${o.rivet}"/>`).join('')}`,
  /**
   * La page à anneaux (le compte à rebours) : la feuille blanche, sa bande de couleur et ses deux anneaux ; la ligne
   * s'écrit dans la feuille, sous la bande.
   */
  page: (b, o) => {
    const band = 26;
    const top = b.y0 - band;
    return `${halo([rr(b.x0, top, b.w, b.y1 - top, 12)])}${paint(rr(b.x0, top, b.w, b.y1 - top, 12), '#ffffff')}${paint(`M${r1(b.x0)} ${r1(top + band)}L${r1(b.x0)} ${r1(top + 12)}Q${r1(b.x0)} ${r1(top)} ${r1(b.x0 + 12)} ${r1(top)}L${r1(b.x1 - 12)} ${r1(top)}Q${r1(b.x1)} ${r1(top)} ${r1(b.x1)} ${r1(top + 12)}L${r1(b.x1)} ${r1(top + band)}Z`, o.fill)}${[b.x0 + 24, b.x1 - 24].map((x) => `${halo([rr(x - 4, top - 12, 8, 22, 4)], 8)}${paint(rr(x - 4, top - 12, 8, 22, 4), INK, 2)}`).join('')}`;
  },
  /** Le ticket de la culture : crème, deux encoches, un filet pointillé. */
  ticket: (b, o) => {
    const { x0, y0, x1, y1 } = b;
    const m = (y0 + y1) / 2;
    const n = 7;
    const d = `M${r1(x0 + 6)} ${r1(y0)}L${r1(x1 - 6)} ${r1(y0)}Q${r1(x1)} ${r1(y0)} ${r1(x1)} ${r1(y0 + 6)}L${r1(x1)} ${r1(m - n)}A${n} ${n} 0 0 0 ${r1(x1)} ${r1(m + n)}L${r1(x1)} ${r1(y1 - 6)}Q${r1(x1)} ${r1(y1)} ${r1(x1 - 6)} ${r1(y1)}L${r1(x0 + 6)} ${r1(y1)}Q${r1(x0)} ${r1(y1)} ${r1(x0)} ${r1(y1 - 6)}L${r1(x0)} ${r1(m + n)}A${n} ${n} 0 0 0 ${r1(x0)} ${r1(m - n)}L${r1(x0)} ${r1(y0 + 6)}Q${r1(x0)} ${r1(y0)} ${r1(x0 + 6)} ${r1(y0)}Z`;
    return `${merged([d], o.fill)}<path d="${rr(x0 + 12, y0 + 5, b.w - 24, b.h - 10, 3)}" fill="none" stroke="${o.line}" stroke-width="1.8" stroke-dasharray="4 3"/>`;
  },
  /** Le cartel de musée : la carte blanche, son filet doré. */
  cartel: (b, o) => `${merged([rr(b.x0, b.y0, b.w, b.h, 4)], o.fill)}<path d="${rr(b.x0 + 4, b.y0 + 4, b.w - 8, b.h - 8, 2)}" fill="none" stroke="${o.line}" stroke-width="2"/>`,
  /** L'écran du geek : le boîtier, la dalle sombre, ses reflets. */
  screen: (b, o) =>
    `${merged([rr(b.x0 - 6, b.y0 - 6, b.w + 12, b.h + 12, 12)], o.case)}${paint(rr(b.x0, b.y0, b.w, b.h, 7), o.fill, 3)}${ink(`M${r1(b.x0 + 7)} ${r1(b.y0 + 9)}L${r1(b.x0 + 7)} ${r1(b.y0 + 5)}L${r1(b.x0 + 13)} ${r1(b.y0 + 5)}`, 2.2, o.glint)}${[0, 1, 2].map((i) => `<path d="${ell(b.x1 - 4 - i * 6, b.y1 + 3, 1.6)}" fill="${['#ef4444', '#facc15', '#22c55e'][i]}"/>`).join('')}`,
  /** La pancarte des drôles : la planche, ses deux clous. */
  sign: (b, o) =>
    `${merged([rr(b.x0, b.y0, b.w, b.h, 8)], o.fill)}${ink(`M${r1(b.x0 + 8)} ${r1(b.y1 - 6)}L${r1(b.x1 - 8)} ${r1(b.y1 - 6)}`, 2.4, o.line)}${[b.x0 + 7, b.x1 - 7].map((x) => `<path d="${ell(x, b.y0 + 7, 2.2)}" fill="${INK}"/>`).join('')}`,
};
