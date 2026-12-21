/**
 * LA LECTURE D'UN SVG AUTONOME AVANT SON TOURNAGE (#22855) — dans la page,
 * comme `page-export.ts`. Un sticker du catalogue n'est pas décrit par un
 * moteur : c'est un fichier, avec son `<style>` embarqué. Tout ce que le
 * tournage doit savoir se LIT donc dans le document rendu :
 *
 * - `expandUses` déplie chaque `<use>` en la pièce qu'il désigne, pour que
 *   l'export voie des formes et non des renvois ;
 * - `describeScene` rend la boîte de vue, la découpe blanche (relue dans le
 *   filtre du dessin, jamais recopiée d'un préréglage) et le rythme : la durée
 *   d'une boucle sans couture, l'entrée qui la précède, l'instant où tous les
 *   départs décalés sont passés.
 */
import type { DieCut } from './page-export';

export type SceneFacts = {
  readonly box: { readonly x: number; readonly y: number; readonly size: number };
  readonly square: boolean;
  readonly scene: string;
  readonly dieCut: DieCut | null;
  /** Les périodes des gestes sans fin, en secondes. */
  readonly periods: readonly number[];
  /** La fin du dernier geste fini (une entrée), en secondes ; 0 quand il n'y en a pas. */
  readonly entrance: number;
  /** L'instant où le dernier geste sans fin a commencé, en secondes. */
  readonly settled: number;
};

const SVG = 'http://www.w3.org/2000/svg';
const MOVING = ['transform', 'opacity', 'strokeDashoffset', 'strokeDasharray', 'strokeWidth', 'stroke', 'fill', 'translate', 'rotate', 'scale'];
const PLACEMENT = new Set(['href', 'xlink:href', 'x', 'y', 'width', 'height']);

export function expandUses(): number {
  let expanded = 0;
  for (let pass = 0; pass < 8; pass += 1) {
    const uses = Array.from(document.querySelectorAll('svg use'));
    if (uses.length === 0) return expanded;
    for (const use of uses) {
      const href = use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '';
      const target = href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
      if (target === null) throw new Error(`renvoi introuvable : ${href}`);
      const group = document.createElementNS(SVG, 'g');
      Array.from(use.attributes)
        .filter((a) => !PLACEMENT.has(a.name))
        .forEach((a) => group.setAttribute(a.name, a.value));
      const x = parseFloat(use.getAttribute('x') ?? '0');
      const y = parseFloat(use.getAttribute('y') ?? '0');
      if (x !== 0 || y !== 0) group.setAttribute('transform', `${use.getAttribute('transform') ?? ''} translate(${x} ${y})`.trim());
      const copy = target.cloneNode(true) as Element;
      copy.removeAttribute('id');
      group.appendChild(copy);
      use.replaceWith(group);
      expanded += 1;
    }
  }
  throw new Error('renvois <use> imbriqués sur plus de huit niveaux');
}

/**
 * LE TREMBLÉ NE SE FILME PAS (#22859). Un dessin fait main « bout » : une
 * animation change son filtre de déplacement trois fois par seconde. Lottie
 * n'a pas de filtre de déplacement. La pièce est donc calmée — `filter: none`,
 * ce que le web montre déjà sous « Réduire les animations » — et le film garde
 * tout le reste : le balancement, la découpe, l'ombre. Le nombre de pièces
 * calmées est rendu, pour que la perte se compte.
 */
export function calmFilters(): number {
  const targets = new Set<Element>();
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || effect.target === null) continue;
    if (effect.getKeyframes().some((frame) => 'filter' in frame)) targets.add(effect.target);
  }
  targets.forEach((target) => (target as SVGElement).style.setProperty('filter', 'none', 'important'));
  return targets.size;
}

const hexOf = (css: string): readonly [number, number, number] => {
  const parts = (css.match(/rgba?\(([^)]+)\)/)?.[1] ?? '0,0,0').split(/[\s,/]+/).filter(Boolean).map(Number);
  return [0, 1, 2].map((i) => Math.round(((parts[i] ?? 0) / 255) * 1000) / 1000) as unknown as readonly [number, number, number];
};

/**
 * La découpe d'un sticker : `feMorphology` qui dilate la silhouette, un fond
 * de papier, puis une ombre décalée. Les quatre nombres du film Lottie se
 * déduisent de ceux du filtre — la dilatation plus l'étalement de son flou
 * donne le liseré, l'écart-type de l'ombre son adoucissement.
 */
function dieCutOf(filter: Element): DieCut | null {
  const grow = filter.querySelector('feMorphology[operator="dilate"]');
  const floods = Array.from(filter.querySelectorAll('feFlood'));
  const blurs = Array.from(filter.querySelectorAll('feGaussianBlur'));
  const drop = filter.querySelector('feOffset');
  const keepsArt = Array.from(filter.querySelectorAll('feMergeNode')).some((node) => node.getAttribute('in') === 'SourceGraphic');
  const [paper, ink] = floods;
  if (grow === null || paper === undefined || ink === undefined || drop === null || blurs.length < 2 || !keepsArt) return null;
  const number = (el: Element, name: string, fallback = 0): number => parseFloat(el.getAttribute(name) ?? '') || fallback;
  const alpha = filter.querySelector('feFuncA');
  return {
    paper: hexOf(getComputedStyle(paper).floodColor),
    ink: hexOf(getComputedStyle(ink).floodColor),
    outline: Math.round((number(grow, 'radius') + 0.75 * number(blurs[0] as Element, 'stdDeviation')) * 100) / 100,
    minCutOpacity: 0.2,
    shadow: { opacity: number(ink, 'flood-opacity', 1), distance: number(drop, 'dy'), softness: 4 * number(blurs[1] as Element, 'stdDeviation') },
    threshold: { slope: alpha === null ? 5 : number(alpha, 'slope', 5), intercept: alpha === null ? -0.9 : parseFloat(alpha.getAttribute('intercept') ?? '-0.9') },
  };
}

/** `defs` est un élément graphique pour le DOM, et ne dessine rien : il ne compte pas parmi les enfants de la scène. */
const UNDRAWN = new Set(['defs', 'symbol', 'clippath', 'mask', 'marker', 'pattern', 'lineargradient', 'radialgradient']);

export function describeScene(): SceneFacts {
  const svg = document.querySelector('svg');
  if (!(svg instanceof SVGSVGElement)) throw new Error('aucun <svg> dans la page');
  const view = svg.viewBox.baseVal;
  const drawn = Array.from(svg.children).filter((child) => child instanceof SVGGraphicsElement && !UNDRAWN.has(child.tagName.toLowerCase()));
  const [only] = drawn;
  const filterId = drawn.length === 1 && only !== undefined ? (only.getAttribute('filter') ?? '').match(/#([^")]+)/)?.[1] : undefined;
  const filter = filterId === undefined ? null : document.getElementById(filterId);
  const dieCut = filter === null ? null : dieCutOf(filter);
  const scene = dieCut === null ? 'svg' : 'svg > g[filter]';
  const root = document.querySelector(scene) as Element;

  const periods: number[] = [];
  let entrance = 0;
  let settled = 0;
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || effect.target === null || !root.contains(effect.target)) continue;
    if (!effect.getKeyframes().some((frame) => MOVING.some((property) => property in frame))) continue;
    const timing = effect.getComputedTiming();
    const duration = typeof timing.duration === 'number' ? timing.duration : 0;
    if (duration <= 0) continue;
    const delay = Math.max(0, timing.delay ?? 0);
    if (timing.iterations === Infinity) {
      periods.push((duration * (timing.direction === 'alternate' || timing.direction === 'alternate-reverse' ? 2 : 1)) / 1000);
      settled = Math.max(settled, delay / 1000);
    } else {
      entrance = Math.max(entrance, (delay + duration * (timing.iterations ?? 1)) / 1000);
    }
  }
  return {
    box: { x: view.x, y: view.y, size: view.width },
    square: Math.abs(view.width - view.height) < 0.01,
    scene,
    dieCut,
    periods: [...new Set(periods.map((value) => Math.round(value * 1000) / 1000))],
    entrance,
    settled,
  };
}
