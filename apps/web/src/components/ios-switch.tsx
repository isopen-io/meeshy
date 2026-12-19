import '@/styles/kit-motion.css';
import '@/styles/ios-switch.css';
import type { CSSProperties } from 'react';

/**
 * **L'INTERRUPTEUR D'iOS** (`Toggle` de SwiftUI) — 51 × 31, pastille blanche,
 * piste à la couleur d'accent quand il est ouvert. Purement visuel (`aria-hidden`) :
 * le bouton `role="switch"` qui le porte dit l'état au lecteur d'écran et tient la
 * cible de 44 px. Seule source du dessin (#10622) : les réglages, la création
 * de communauté et les liens de partage le consomment, et
 * `ios-switch-single-source.test.ts` refuse toute copie. Le dessin vit dans
 * `styles/ios-switch.css` : la pastille glisse en `transform` et la teinte
 * paraît en `opacity`, au ressort `--motion-morph` (#21807).
 */
export function IosSwitch({ checked, tint = 'var(--color-ios-brand)' }: { readonly checked: boolean; readonly tint?: string }) {
  const style = { '--switch-tint': tint } as CSSProperties;
  return (
    <span aria-hidden="true" className="ios-switch" data-ios-switch {...(checked ? { 'data-on': '' } : {})} style={style}>
      <span className="ios-switch__tint" />
      <span className="ios-switch__thumb" />
    </span>
  );
}
