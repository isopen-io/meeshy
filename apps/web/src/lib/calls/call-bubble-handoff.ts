import { createStore } from 'zustand/vanilla';

import type { Frame, ReducedShape } from './call-reduced-form';
import { callStore, type ActiveCall } from './call-store';

/**
 * **LE RELAIS DE LA VIGNETTE À L'ÉCRAN D'APPEL** (#24334 ; `CallFormHandoff.swift` d'iOS, #24322) — rouvert
 * depuis la bulle, l'écran grandit depuis elle en partant transparent : démontée à l'instant, elle laissait
 * voir la liste nue. `held` nomme l'appel dont la vignette reste à sa place, sous l'écran, jusqu'à ce qu'il
 * se soit posé (`releaseBubble`, appelé par l'arrivée de l'écran) ; la replier de nouveau, raccrocher ou
 * changer d'appel la rend aussi.
 */
export const bubbleHandoffStore = createStore<{ readonly held: string | null }>(() => ({ held: null }));

export const releaseBubble = (): void => {
  if (bubbleHandoffStore.getState().held !== null) bubbleHandoffStore.setState({ held: null });
};

/**
 * **ET CELUI DE LA BANNIÈRE** (#24324) — le cadre où le doigt a lâché la bannière étirée, que l'écran d'appel prend en
 * s'ouvrant, une fois. Posé ICI et non lu au DOM : sous Preact, la bannière est déjà retirée quand l'écran se rend.
 */
let releasedBanner: string | null = null;

export const leaveBanner = (clip: string): void => {
  releasedBanner = clip;
};

export const takeBanner = (): string | null => {
  const clip = releasedBanner;
  releasedBanner = null;
  return clip;
};

/**
 * **ET CELUI DU BOUTON VERT** (#24401, `CallBannerAnswerHandoff` d'iOS) — décroché, l'appel n'a plus de sonnerie à
 * montrer, mais la carte reste, muette, tant que la forme réduite n'est pas partie de son cadre ; son verre s'efface
 * alors. Une forme qui ne vient pas (chunk perdu, appel refusé) ne la retient pas au-delà de `HOLD_MS`.
 */
const HOLD_MS = 2000;

/**
 * **LE CADRE QU'UNE FORME LAISSE À CELLE QUI ARRIVE** (#24161) — bannière, bandeau, vignette. Écrit ICI et non dans la
 * loi `call-reduced-form.ts` : la bannière l'importerait, et `call_overlay` précharge au plus juste (measure-weight).
 */
let leftFrom: { readonly to: ReducedShape; readonly frame: Frame; readonly at: number; readonly callId: string | undefined } | null = null;

/** La forme qui part laisse son cadre à celle qui arrive : elle en partira au ressort. `callId` borne le cadre à son appel (#24401). */
export const leaveForm = (to: ReducedShape, frame: Frame, at: number = Date.now(), callId?: string): void => {
  leftFrom = { to, frame, at, callId };
};

/** Le cadre laissé pour CETTE forme, une fois ; un geste oublié ou celui d'un autre appel est périmé. */
export function takeForm(to: ReducedShape, now: number = Date.now(), callId?: string): Frame | null {
  if (leftFrom === null || leftFrom.to !== to) return null;
  const { frame, at, callId: left } = leftFrom;
  leftFrom = null;
  return now - at > HOLD_MS || (left !== undefined && left !== callId) ? null : frame;
}

export const bannerHandoffStore = createStore<{ readonly held: { readonly call: ActiveCall; readonly arrived: boolean } | null }>(() => ({ held: null }));

let holding: ReturnType<typeof setTimeout> | null = null;

const stopHoldTimer = (): void => {
  if (holding !== null) clearTimeout(holding);
  holding = null;
};

export const releaseBannerHold = (): void => {
  stopHoldTimer();
  if (bannerHandoffStore.getState().held !== null) bannerHandoffStore.setState({ held: null });
};

export const holdBanner = (call: ActiveCall): void => {
  stopHoldTimer();
  holding = setTimeout(releaseBannerHold, HOLD_MS);
  bannerHandoffStore.setState({ held: { call, arrived: false } });
};

/** La forme réduite de `callId` a paru : le verre peut se fondre. `HOLD_MS` borne encore le fondu (onglet caché, animation perdue). */
export const bannerFormArrived = (callId: string | null): void => {
  const { held } = bannerHandoffStore.getState();
  if (held === null || held.arrived || held.call.callId !== callId) return;
  stopHoldTimer();
  holding = setTimeout(releaseBannerHold, HOLD_MS);
  bannerHandoffStore.setState({ held: { ...held, arrived: true } });
};

const alive = (call: ActiveCall): boolean => call.phase.kind !== 'incoming' && call.phase.kind !== 'ended';

callStore.subscribe(({ call }, { call: before }) => {
  if (call?.callId !== before?.callId) releasedBanner = null;
  const reopened = before !== null && before.display !== 'full' && call?.display === 'full';
  if (call === null || call.callId !== before?.callId || call.phase.kind === 'ended' || reopened) releaseBannerHold();
  if (call === null || call.display !== 'full' || !alive(call)) return releaseBubble();
  if (before?.callId === call.callId && before.display === 'bubble' && alive(before)) return bubbleHandoffStore.setState({ held: call.callId });
  if (bubbleHandoffStore.getState().held !== call.callId) releaseBubble();
});
