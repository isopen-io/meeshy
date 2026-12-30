import { LAYER_MOTION_MS } from './layer-presence';
import { prefersReducedMotion } from './reduced-motion';

/** Le verre se lit sur ses attributs (`glass-kit.css`) ; tout le reste désignerait une seconde couche vivante. */
const MARKER = /^(id|role|tabindex|aria-.*|data-(?!glass).*)$/;

const stripMarkers = (node: Element): void =>
  [...node.attributes].filter(({ name }) => MARKER.test(name)).forEach(({ name }) => node.removeAttribute(name));

/**
 * LA COUCHE SE FERME TOUT DE SUITE, SA COPIE S'EFFACE (#18324) — ce qui l'a refermée peut ouvrir la suivante, l'entrée
 * d'historique est rendue, et le geste d'après atteint l'écran. Une COPIE muette et inerte joue le fondu de sortie
 * (`.layer-leaving-copy`, `sheet-motion.css`), sans `drop`, puis s'en va. Sous « Réduire les animations », aucune copie.
 */
export function leaveAsCopy(layer: HTMLElement | null | undefined, options: { readonly drop?: string; readonly className?: string } = {}): void {
  if (layer === null || layer === undefined || !layer.isConnected || prefersReducedMotion()) return;
  const copy = layer.cloneNode(true) as HTMLElement;
  if (options.drop !== undefined) copy.querySelectorAll(options.drop).forEach((node) => node.remove());
  [copy, ...copy.querySelectorAll('*')].forEach(stripMarkers);
  if (options.className !== undefined) copy.className = options.className;
  copy.classList.add('layer-leaving-copy');
  copy.setAttribute('aria-hidden', 'true');
  copy.setAttribute('inert', '');
  copy.style.setProperty('--layer-exit-ms', `${LAYER_MOTION_MS}ms`);
  document.body.append(copy);
  setTimeout(() => copy.remove(), LAYER_MOTION_MS);
}
