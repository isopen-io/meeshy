import { lazy } from 'react';
import { useStore } from 'zustand/react';

import { OptionalChunk } from '@/components/optional-chunk';
import { CallScreen, isLivePhase, loadStateIcons } from '@/components/call-screen';
import { callActions } from '@/lib/calls/call-actions';
import { bannerShown, incomingFormOf } from '@/lib/calls/call-incoming-form';
import { bubbleOwnsEnd } from '@/lib/calls/call-reduced-ending';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { type CallView, useViewHold } from '@/lib/calls/use-pill-motion';

/**
 * **CE QUE LA COUCHE D'APPEL PEINT** (#6382) — l'écran plein, OU la pastille
 * flottante quand l'appel est réduit (`FloatingCallPillView.swift` : durée ou
 * état, micro, raccrocher, toucher pour revenir), le bandeau d'appel en
 * attente (`CallWaitingBannerView.swift`), et le refus « un appel est déjà en
 * cours ». Le son des pairs est monté ICI, hors de l'écran : réduire l'appel
 * ne le coupe pas.
 *
 * #8046 — la pastille se replie en BULLE déplaçable (bouton, ou glissement
 * horizontal franc comme sur iOS). La bulle et l'image dans l'image sont des
 * chunks FRÈRES montés par `call-layer.tsx`, pas des enfants : ils partagent
 * les éléments média avec cet écran sans l'importer. Ni la pastille ni la
 * bulle ne couvrent l'application : on navigue et on écrit dessous.
 */

/* Le SECOND appel (#17499) : le bandeau de celui qui arrive et le refus « un appel est déjà en cours » d'en composer un, dans un chunk préchargé par l'appel vivant (`call-screen.tsx` › PREFETCH). */
const SecondCallLayer = lazy(() => import('./call-waiting-banner').then((module) => ({ default: module.SecondCallLayer })));

/* La grande bannière d'un appel entrant au premier plan (#23184, `CallInAppBannerView.swift`) : son chunk, qui ne se charge que pour une sonnerie reçue onglet visible. */
const IncomingBanner = lazy(() => import('./call-incoming-banner'));

/* La pastille de l'appel réduit (`FloatingCallPillView.swift`) : son chunk, chargé dès que l'appel vit (`call-screen.tsx`), si bien que réduire ne l'attend pas. */
const CallPill = lazy(() => import('./call-floating-pill').then((module) => ({ default: module.CallPill })));

/** Ce que l'écran d'un appel sortant attend au plus la rangée des icônes d'état : au-delà, il se peint sans elle (#25500). */
export const STATE_ICONS_BUDGET_MS = 150;

/** Ce que l'attente bornée de la rangée reçoit : son plafond, et le chargeur du chunk (injectable pour le témoin du chunk qui ne vient pas). */
export type FirstRenderWait = { readonly budgetMs?: number; readonly loadIcons?: () => Promise<void> };

/**
 * Ce que l'overlay attend avant son premier rendu (#24632) : la rangée des icônes d'état, quand l'appel VIT déjà — un appel sortant se peint
 * « live » dès son premier rendu, sa rangée y compris. L'attente est BORNÉE (#25500) : sur un réseau lent, ou une requête pendue, l'écran
 * et Raccrocher se peignent au plus `budgetMs` plus tard, la rangée suit dans son `OptionalChunk` quand elle arrive. Chunk déjà là : aucun délai.
 * La sonnerie ne l'attend pas : elle ne la peint pas, et l'écran monté la précharge.
 */
export const readyForFirstRender = (call: ActiveCall | null, { budgetMs = STATE_ICONS_BUDGET_MS, loadIcons = loadStateIcons }: FirstRenderWait = {}): Promise<void> => {
  if (call === null || !isLivePhase(call.phase.kind)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, budgetMs);
    void loadIcons().then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
};

/** Ce que la couche montre pour cet appel : la sonnerie reprend toujours l'écran plein, la fin aussi — sauf celle d'un appel réduit en bulle, que la vignette dit elle-même (#24394) ; la bulle est un chunk frère (`call-layer.tsx`). */
const viewOf = (call: ActiveCall): CallView | null => {
  if (bubbleOwnsEnd(call)) return null;
  /* Onglet visible, la sonnerie est une bannière (#23184) : ni écran plein, et rangée elle reprend la pastille. */
  if (call.phase.kind === 'incoming' && incomingFormOf(call) === 'banner') return call.display === 'pill' ? 'pill' : null;
  const reduced = isLivePhase(call.phase.kind);
  if (reduced && call.display === 'pill') return 'pill';
  return reduced && call.display === 'bubble' ? null : 'screen';
};

/* Un toucher sur l'écran qui se contracte le rend au plein écran (P18.8, loi 17.11). */
const revive = (): void => callActions.expand();

/**
 * L'écran plein ou la pastille. Passer de l'un à l'autre se joue (S1.7, S2.1, `useViewHold`) : celui qui repart
 * reste monté le temps de son mouvement pendant que l'autre arrive ; l'écran rendu par la bulle s'en redéploie (P18.4).
 */
export function ActiveCallView({ call }: { readonly call: ActiveCall }) {
  const { screen, pill } = useViewHold(viewOf(call), revive);
  /* Ce que l'écran charge à part pour son premier rendu (la réponse d'un appel entrant, #17650) le retient ENTIER : jamais un portrait sans ses boutons. Le son des pairs, monté à côté, n'attend rien. */
  return (
    <>
      {bannerShown(call, incomingFormOf(call)) ? (
        <OptionalChunk>
          <IncomingBanner call={call} />
        </OptionalChunk>
      ) : null}
      {pill === null ? null : (
        <OptionalChunk>
          <CallPill call={call} motion={pill} />
        </OptionalChunk>
      )}
      {screen === null ? null : (
        <OptionalChunk>
          <CallScreen call={call} motion={screen} />
        </OptionalChunk>
      )}
    </>
  );
}

export function CallOverlay() {
  const call = useStore(callStore, (state) => state.call);
  const waiting = useStore(callStore, (state) => state.waiting);
  const notice = useStore(callStore, (state) => state.notice);
  return (
    <>
      {call === null ? null : <ActiveCallView call={call} />}
      {waiting === null && notice === null ? null : (
        <OptionalChunk>
          <SecondCallLayer waiting={waiting} busy={notice !== null} />
        </OptionalChunk>
      )}
    </>
  );
}
