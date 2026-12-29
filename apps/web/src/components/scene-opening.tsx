import { createContext, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';

import { internalPathOf } from '@/lib/links/internal-link';
import { openLink } from '@/lib/links/open-link';
import { publicWebOrigin } from '@/lib/links/public-origin';
import { CLAIMS_GESTURE_ATTRIBUTE } from '@/lib/view/shortcut-scope';
import { isAppPath } from '@/routes/app-paths';
import { navigate } from '@/routes/route-table';

/**
 * **CE QU'UN LECTEUR FAIT DES OBJETS POSÉS** (#25082, #26804, #26805, #26806,
 * miroir `SceneContentReach` d'iOS) — deux questions, posées une fois par l'hôte :
 *
 * | portée | s'ouvre au toucher | une publication posée compte son impression |
 * |---|---|---|
 * | `none` — composeur, aperçu, page voisine montée d'avance | non | non |
 * | `shown` — une tuile du fil : la toucher ouvre la scène | non | oui |
 * | `open` — un lecteur | oui | oui |
 *
 * `none` par défaut : un hôte qui ne dit rien ne pose rien d'activable et ne
 * compte rien.
 *
 * L'objet garde son geste pour lui : la scène en dessous fait pause, avance ou
 * s'ouvre au toucher, et ce geste-là n'est pas le sien.
 */
export type SceneReach = 'none' | 'shown' | 'open';

export const SceneReachContext = createContext<SceneReach>('none');

const TARGET_SIDE = 44;

const stop = (event: SyntheticEvent): void => event.stopPropagation();

const stopActivation = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
};

/** L'objet s'enfonce sous le doigt, comme tout ce qui s'ouvre dans l'application. */
export const SCENE_OPENING_PRESS = 'btn-press pointer-events-auto relative block';

/** Ce que tout lien posé sur une scène porte, qu'il mène dehors ou dans l'application. */
export const sceneOpeningProps = {
  [CLAIMS_GESTURE_ATTRIBUTE]: '',
  draggable: false,
  onPointerDown: stop,
  onPointerMove: stop,
  onPointerUp: stop,
  onKeyDown: stopActivation,
} as const;

/**
 * La cible de 44 px, comptée APRÈS l'échelle de l'objet : un lien réduit de
 * moitié garde une cible entière sous le doigt.
 */
export function SceneOpeningTarget({ scale }: { readonly scale: number }) {
  const side = Math.round((TARGET_SIDE / Math.max(scale, 0.05)) * 100) / 100;
  const style: CSSProperties = { minWidth: `${side}px`, minHeight: `${side}px` };
  return <span data-scene-hit aria-hidden className="absolute top-1/2 left-1/2 block size-full -translate-x-1/2 -translate-y-1/2" style={style} />;
}

const origins = (): readonly string[] => [publicWebOrigin(window.location.origin), window.location.origin];

/** Un lien vers une ADRESSE — déjà passée par `isSafeSceneLinkUrl` : un lien Meeshy reste dans l'application, le reste sort. */
export function SceneAddressLink({ href, label, scale, children }: { readonly href: string; readonly label: string; readonly scale: number; readonly children: ReactNode }) {
  const inApp = internalPathOf(href, { origins: origins(), isAppPath });
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    event.stopPropagation();
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openLink(href, { origins: origins(), navigate, openOutside: (url) => void window.open(url, '_blank', 'noopener,noreferrer') });
  };
  return (
    <a {...sceneOpeningProps} className={SCENE_OPENING_PRESS} href={inApp ?? href} aria-label={label} onClick={open} {...(inApp === null ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
      {children}
      <SceneOpeningTarget scale={scale} />
    </a>
  );
}
