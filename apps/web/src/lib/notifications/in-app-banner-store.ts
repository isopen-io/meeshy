import { createStore } from 'zustand/vanilla';

import type { NotificationRecord } from './record';

/**
 * L'ÉTAT DE LA BANNIÈRE IN-APP (#8727) — seul ce que la coquille lit avant le premier pixel (`shell.tsx`) ;
 * la loi de la bannière (quand elle descend, se retire, se tait) reste dans `in-app-banner.ts`, qui le
 * réexporte, hors de la première peinture (#21663).
 */
type BannerState = {
  /** La bannière À L'ÉCRAN. */
  readonly current: NotificationRecord | null;
  /** La bannière retirée de la vue mais encore MONTÉE, le temps qu'une réécriture la reprenne (#19244). */
  readonly withdrawn: NotificationRecord | null;
  readonly dismiss: () => void;
};

export const inAppBannerStore = createStore<BannerState>((set) => ({
  current: null,
  withdrawn: null,
  dismiss: () => set({ current: null, withdrawn: null }),
}));
