import { useLayoutEffect } from 'react';
import { createStore } from 'zustand/vanilla';

/**
 * **CE QUE L'ÉCRAN D'APPEL ET LA COUCHE D'ENREGISTREMENT SE DISENT** (G1.1, #17536 ;
 * `CallChromeElement.recordingStatus` d'iOS) — les deux vivent dans des arbres séparés (la couche
 * d'enregistrement flotte au-dessus de l'écran comme de sa pastille).
 *
 * - `stowed` : l'écran d'appel le publie, la couche le lit. L'indicateur « Enregistrement en cours »
 *   et son bouton Arrêter repartent avec l'en-tête quand un toucher range tout, ou qu'un mode
 *   (Effets, Montage) l'a masqué ; la question d'accord, elle, ne se cache jamais (G1.6) : la pilule
 *   rangée, la couche la porte elle-même ;
 * - `journalReserve` : l'écran le publie, la couche et le pied des sous-titres le lisent (#17932). La place que la colonne du journal prend au bord
 *   de fin (0 : pas de colonne) — l'indicateur et la plaque hors pilule se centrent sur la scène qu'elle
 *   laisse, pas sur la fenêtre (W1.4, W1.21).
 */
export const callChromeStore = createStore<{ readonly stowed: boolean; readonly journalReserve: number }>(() => ({ stowed: false, journalReserve: 0 }));

/**
 * Publie l'état du chrome tant que l'écran d'appel vit ; il le rend quand il part. AVANT la peinture :
 * ce que la couche d'enregistrement centre et le « Journal » actif des sous-titres (#17932) changent dans
 * l'image même où la colonne s'ouvre.
 */
export function usePublishChrome(stowed: boolean, journalReserve = 0): void {
  useLayoutEffect(() => {
    callChromeStore.setState({ stowed, journalReserve });
    return () => callChromeStore.setState({ stowed: false, journalReserve: 0 });
  }, [stowed, journalReserve]);
}
