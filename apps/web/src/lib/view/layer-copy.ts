import { LAYER_MOTION_MS } from './layer-presence';
import { prefersReducedMotion } from './reduced-motion';

/** Le verre se lit sur ses attributs (`glass-kit.css`) ; tout le reste désignerait une seconde couche vivante. */
const MARKER = /^(id|role|tabindex|aria-.*|data-(?!glass).*)$/;

const stripMarkers = (node: Element): void =>
  [...node.attributes].filter(({ name }) => MARKER.test(name)).forEach(({ name }) => node.removeAttribute(name));

type LeaveOptions = {
  /** Ce que la copie ne porte pas. */
  readonly drop?: string;
  /** La classe de la copie, quand celle de la couche désignerait encore la vivante. */
  readonly className?: string;
  /** Un bloc du flux : sa copie se fixe où il était, avec l'accent qu'il héritait. Déjà effacé, il ne reparaît pas. */
  readonly inPlace?: boolean;
};

const px = (value: number): string => `${value}px`;

function pinWhereItWas(layer: HTMLElement, copy: HTMLElement, accent: string): void {
  const { left, top, width, height } = layer.getBoundingClientRect();
  Object.assign(copy.style, { position: 'fixed', left: px(left), top: px(top), width: px(width), height: px(height), margin: '0', zIndex: '31' });
  if (accent !== '') copy.style.setProperty('--accent', accent);
}

/**
 * LA COUCHE SE FERME TOUT DE SUITE, SA COPIE S'EFFACE (#18324) — ce qui l'a refermée peut ouvrir la suivante, l'entrée
 * d'historique est rendue, et le geste d'après atteint l'écran. Une COPIE muette et inerte joue le fondu de sortie
 * (`.layer-leaving-copy`, `sheet-motion.css`), puis s'en va. Sous « Réduire les animations », aucune copie.
 */
export function leaveAsCopy(layer: HTMLElement | null | undefined, options: LeaveOptions = {}): void {
  if (layer === null || layer === undefined || !layer.isConnected || prefersReducedMotion()) return;
  const inherited = options.inPlace === true ? getComputedStyle(layer) : null;
  if (inherited?.opacity === '0') return;
  const copy = layer.cloneNode(true) as HTMLElement;
  if (options.drop !== undefined) copy.querySelectorAll(options.drop).forEach((node) => node.remove());
  [copy, ...copy.querySelectorAll('*')].forEach(stripMarkers);
  if (options.className !== undefined) copy.className = options.className;
  if (inherited !== null) pinWhereItWas(layer, copy, inherited.getPropertyValue('--accent').trim());
  copy.classList.add('layer-leaving-copy');
  copy.setAttribute('aria-hidden', 'true');
  copy.setAttribute('inert', '');
  copy.style.setProperty('--dialog-fade-ms', `${LAYER_MOTION_MS}ms`);
  document.body.append(copy);
  setTimeout(() => copy.remove(), LAYER_MOTION_MS);
}
