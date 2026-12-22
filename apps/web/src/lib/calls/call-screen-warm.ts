import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * **L'ÉCRAN D'UN APPEL SORTANT PART AU TOUCHER** (#25561) — le chunk de l'écran (`call_overlay`) et le catalogue de ses
 * contrôles ne partaient qu'APRÈS le moteur et l'écriture de l'appel dans le magasin : deux allers-retours en série sur
 * réseau lent, là où l'écran iOS paraît au toucher. `callActions.start / startAnyway / join` les demandent ici, dans le
 * geste, EN PARALLÈLE du moteur ; la couche d'appel (`call-layer.tsx`) importe les mêmes modules, le navigateur ne les
 * charge qu'une fois. Un échec se tait : la couche retente à son rendu et, si le chunk ne vient pas, son secours reste.
 * Les chargeurs ne se PARTAGENT pas avec la couche : un module commun ferait exporter deux noms par le module d'entrée
 * (+0,04 Ko de première peinture, mesuré, sous un plafond tenu à 0,05 Ko près). La jumelle est gardée : le témoin
 * `call-screen-warm.test.ts` rougit dès qu'un module attendu par l'écran manque ici.
 */
export type CallScreenLoaders = {
  readonly loadScreen: () => Promise<unknown>;
  readonly loadCatalog: () => Promise<unknown>;
};

const DEFAULT_LOADERS: CallScreenLoaders = {
  loadScreen: () => import('@/components/call-overlay'),
  loadCatalog: () => import('@/lib/i18n-call-controls-catalog').then((catalog) => catalog.loadCallControlsCatalog(currentInterfaceLanguage())),
};

const quietly = (load: () => Promise<unknown>): void => {
  try {
    void load().catch(() => undefined);
  } catch {
    /* un chargeur qui lève synchrone ne retient pas l'appel */
  }
};

export function warmCallScreen({ loadScreen, loadCatalog }: CallScreenLoaders = DEFAULT_LOADERS): void {
  quietly(loadScreen);
  quietly(loadCatalog);
}
