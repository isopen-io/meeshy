import { followDucking } from './interruption-duck';
import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * UN LECTEUR AUX CONTRÔLES NATIFS ENTRE AU COORDINATEUR (#9575) — le `<video
 * controls>` d'un commentaire ou d'un aperçu du plateau n'a pas de bouton à
 * nous : c'est le navigateur qui le lance. Sans ce relais, il jouait
 * par-dessus la tuile, la visionneuse ou un vocal, et rien ne l'arrêtait.
 *
 * Se pose en `ref` (`ref={coordinateNativeMedia}`) : une fonction de module,
 * donc stable d'un rendu à l'autre. Rien à défaire au démontage — un élément
 * retiré du document est mis en pause par le navigateur, et cette pause rend
 * l'exclusivité.
 *
 * Tant qu'il JOUE, il suit la baisse d'un appel qui sonne (#25901) ; en pause, il ne la suit plus, et rien ne le
 * retient au coordinateur.
 */
const coordinated = new WeakSet<HTMLMediaElement>();
const nativeKeys = { next: 0 };

export type NativeMediaCoordination = {
  /** Joue PAR-DESSUS le média en cours, qui reprend quand celui-ci se tait (le vocal d'un commentaire, #24200). */
  readonly over?: boolean | undefined;
};

export function coordinateNativeMedia(element: HTMLMediaElement | null, coordinator: MediaCoordinator = mediaCoordinator, { over = false }: NativeMediaCoordination = {}): void {
  if (element === null || coordinated.has(element)) return;
  coordinated.add(element);
  nativeKeys.next += 1;
  const key = `native#${nativeKeys.next}`;
  const take = over ? coordinator.claimOver : coordinator.claim;
  let unduck: (() => void) | null = null;
  const claim = (): void => {
    take(key, () => element.pause(), () => void (element.isConnected ? element.play().catch(() => undefined) : undefined));
    unduck ??= followDucking(element, coordinator);
  };
  const release = (): void => {
    coordinator.release(key);
    unduck?.();
    unduck = null;
  };
  element.addEventListener('play', claim);
  element.addEventListener('enterpictureinpicture', claim);
  element.addEventListener('pause', release);
  element.addEventListener('ended', release);
}
