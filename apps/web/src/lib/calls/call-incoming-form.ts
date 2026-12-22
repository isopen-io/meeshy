import type { ActiveCall } from './call-store';

/**
 * **LA FORME D'UN APPEL ENTRANT** (#23184 ; iOS `CallInAppBannerRule.incomingRingingMode`) — au premier plan, la
 * grande bannière ; onglet masqué, le plein écran (la sonnerie est alors celle de la notification du worker,
 * `sw-push.js`). La forme se décide UNE fois, à l'arrivée de l'appel, et tient pendant qu'il sonne.
 *
 * Module minuscule, lu par la couche de présentation et par l'overlay : la bannière elle-même (`call-incoming-banner`)
 * vit dans son chunk.
 */

export type IncomingForm = 'banner' | 'full';

type Ringing = Pick<ActiveCall, 'callId' | 'conversationId' | 'phase' | 'display'>;

let decided: { readonly key: string; readonly form: IncomingForm } | null = null;

export const forgetIncomingForm = (): void => {
  decided = null;
};

const keyOf = (call: Ringing): string => call.callId ?? `conversation:${call.conversationId}`;

const tabVisible = (): boolean => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** `visible` : l'onglet est au premier plan. Sans appel qui sonne, la forme est le plein écran. */
export function incomingFormOf(call: Ringing | null, visible: boolean = tabVisible()): IncomingForm {
  if (call === null || call.phase.kind !== 'incoming') return 'full';
  const key = keyOf(call);
  if (decided?.key !== key) decided = { key, form: visible ? 'banner' : 'full' };
  return decided.form;
}

/** La bannière se montre pour une sonnerie à décrocher, tant qu'on ne l'a pas rangée. */
export const bannerShown = (call: Ringing | null, form: IncomingForm): boolean => call !== null && call.phase.kind === 'incoming' && call.display === 'full' && form === 'banner';

/** Rangée, la sonnerie reste dans le bandeau d'appel réduit ; le toucher y ramène la bannière. */
export const stowedRinging = (call: Ringing | null, form: IncomingForm): boolean => call !== null && call.phase.kind === 'incoming' && call.display === 'pill' && form === 'banner';
