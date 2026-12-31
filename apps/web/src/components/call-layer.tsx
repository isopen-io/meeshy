import { createElement, lazy, useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { OptionalChunk } from '@/components/optional-chunk';
import { callBackPromptStore } from '@/lib/calls/call-back-prompt';
import { callEngineFailureStore } from '@/lib/calls/call-engine-failure-store';
import { CALL_LAYER_Z } from '@/lib/calls/call-presentation';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { callRescueName } from '@/lib/calls/call-rescue-name';
import { callResumeGate } from '@/lib/calls/call-resume-gate';
import { setCallStageWarm } from '@/lib/calls/call-stage-warm';
import { callStore } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { maybeDrivingStore } from '@/lib/motion/maybe-driving-store';

/** Une couche dont la raison vient de disparaître reste montée au-delà de son fondu : elle finit de repartir, puis on la démonte (#18314). */
export const LAYER_HOLD_MS = 400;

/** Sans `useLayerPresence`, qui amène sa feuille de style et la sortie des modales dans la première peinture : la couche joue son départ elle-même, l'hôte ne fait que l'attendre. */
function useHeld(wanted: boolean): boolean {
  const [held, setHeld] = useState(wanted);
  useEffect(() => {
    if (wanted) {
      setHeld(true);
      return undefined;
    }
    const timer = setTimeout(() => setHeld(false), LAYER_HOLD_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  return wanted || held;
}

/**
 * **LA COUCHE D'APPEL** (#6382) — montée par la coquille sur TOUTES les
 * routes, comme `CallPresentationLayer.swift` au-dessus de la racine iOS : un
 * appel survit à la navigation, et un appel entrant s'affiche où que l'on
 * soit. Elle ne pèse que ses abonnements aux magasins, le secours et la
 * frontière qui se retente (#25590) : l'étage et l'écran d'appel sont des
 * chunks à part, l'étage chargé dès qu'une socket peut porter un appel,
 * l'écran quand un appel existe.
 */
/**
 * Une vue dans un `lazy()` qui peut OUBLIER son échec (#25499) : `lazy()` garde le rejet de son `import()` jusqu'au
 * rechargement. `forget` ne se joue qu'une fois l'échec rendu (`RetriedChunk`) — oublier pendant le rendu relancerait
 * l'`import()` dans le rejeu, sans fin (#24632) — et la tentative suivante, dans le même appel (#25559), lit un `lazy()`
 * neuf. `preload` la charge d'avance : une fois là, la vue se rend au premier rendu, sans passer par `Suspense` (#25590).
 * Le composant servi est fixé au montage : passer de `lazy()` au module chargé en cours de vie remonterait la vue.
 */
export type RetryableView = { View: ComponentType; readonly forget: () => void; readonly preload: () => Promise<unknown> };

export function retryableView(load: () => Promise<{ readonly default: ComponentType }>): RetryableView {
  let loaded: ComponentType | null = null;
  let pending: Promise<{ readonly default: ComponentType }> | null = null;
  const preload = () => {
    pending ??= load().then((module) => {
      loaded = module.default;
      return module;
    });
    return pending;
  };
  const viewOf = (): ComponentType => {
    const Lazy = lazy(preload);
    return function RetryableViewHost() {
      const [served] = useState<ComponentType>(() => loaded ?? Lazy);
      return createElement(served);
    };
  };
  const view: RetryableView = {
    View: viewOf(),
    forget: () => {
      pending = null;
      view.View = viewOf();
    },
    preload,
  };
  return view;
}

/**
 * **LE SECOURS DE L'ÉCRAN D'APPEL** (#25499, #25559) — l'écran sort d'un chunk, le moteur d'un autre : si le premier ne vient
 * pas (onglet ouvert avant un déploiement, coupure brève), la sonnerie joue et le micro d'un appel sortant reste ouvert
 * sans qu'un bouton se peigne. La coquille tient donc UN contrôle, sans icône ni catalogue — son nom vient de
 * `callRescueName` (#25902) : Refuser tant que ça sonne, Raccrocher sinon. Un seul geste, `hangup`, que le moteur rend
 * en refus sur une sonnerie (`engine-raccrocher-une-sonnerie.test.ts`). Les actions sont lues au toucher — c'est leur module qui a chargé le
 * moteur, il est là.
 */
export function CallOverlayRescue() {
  const call = useStore(callStore, (state) => state.call);
  const waiting = useStore(callStore, (state) => state.waiting);
  if (call === null && waiting === null) return null;
  const language = currentInterfaceLanguage();
  const label = callRescueName(language, call === null || call.phase.kind === 'incoming' ? 'decline' : 'hangup');
  const press = () => void import('@/lib/calls/call-actions').then(({ callActions }) => (call === null ? callActions.declineWaiting() : callActions.hangup()));
  return (
    <button
      type="button"
      data-call-rescue=""
      aria-label={label}
      onClick={press}
      className="btn-press fixed left-1/2 min-h-11 -translate-x-1/2 rounded-full px-6 text-body font-semibold"
      style={{ background: 'var(--ios-error-strong)', color: 'var(--color-ios-on-brand)', bottom: 'calc(1.5rem + var(--safe-bottom))' }}
    >
      {label}
    </button>
  );
}

/** Une fois rendu — jamais pendant le rendu (#24632) — joue `start`, puis `run` après `ms`. */
function Timer({ ms, run, start }: { readonly ms: number; readonly run: () => void; readonly start?: () => void }) {
  useEffect(() => {
    start?.();
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  }, [ms, run, start]);
  return null;
}

type Timing = { readonly lateAfterMs?: number; readonly retryMs?: number };

/**
 * **UNE VUE À LA DEMANDE QUI SE RETENTE TANT QU'ELLE EST MONTÉE** (#25559) — l'échec d'un `import()` (ou de la vue
 * elle-même) ne dure pas tout l'appel : l'échec rendu, la vue est oubliée, et `retryMs` plus tard sa frontière est
 * remontée ; l'appel suivant part, lui aussi, d'un `import()` neuf. `rescue` tient la place de la vue quand elle a levé
 * et quand elle tarde au-delà de `lateAfterMs` — la frontière est alors remontée sur le même `import()` en vol, qu'elle
 * attend avec le secours affiché. Il se retire quand la vue est peinte.
 */
export function RetriedChunk({ view, retryMs = 3000, lateAfterMs = 0, rescue = null }: Timing & { readonly view: RetryableView; readonly rescue?: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const next = useCallback(() => setAttempt((value) => value + 1), []);
  return (
    <OptionalChunk
      key={attempt}
      fallback={attempt === 0 ? <Timer ms={lateAfterMs} run={next} /> : rescue}
      failed={
        <>
          <Timer ms={retryMs} run={next} start={view.forget} />
          {rescue}
        </>
      }
    >
      <view.View />
    </OptionalChunk>
  );
}

/** L'étage (#25590), chargé à la connexion du socket par le pont d'appel ; il précharge la bannière d'un appel entrant (#23184). */
const callStage = retryableView(() =>
  import('./call-stage-layer').then((module) => {
    void module.warmIncomingBanner();
    return module;
  }),
);

/* Le secours quand l'ÉTAGE tarde ou ne vient pas : posé hors de `#root`, au-dessus de tout, comme l'étage. */
function StageRescue() {
  const rescue = (
    <div data-call-stage-rescue="" style={{ position: 'fixed', zIndex: CALL_LAYER_Z }}>
      <CallOverlayRescue />
    </div>
  );
  return typeof document === 'undefined' ? rescue : createPortal(rescue, document.body);
}

/* Le son des pairs (#25559) : à côté de l'écran, jamais dedans — un écran qui tarde ne rend pas l'appel muet. Dans SA
   frontière, qui se retente, et hors de l'étage (#25590) : un étage qui tarde ne le retient pas non plus. */
const peerAudio = retryableView(() => import('./call-peer-audio'));

/* « Reprendre l'appel » (#3586) — son propre chunk, chargé APRÈS la première
   peinture : la coquille n'en paie que l'`import()`. Monté sur toutes les
   routes, il peut précéder l'écran qui charge le catalogue : il l'attend
   avec son chunk, comme les menus flottants. Et il passe après le contenu de
   la route, sauf appel vivant ici (#25659, `callResumeGate`). */
const CallResumeBanner = lazy(() =>
  callResumeGate().then(() => Promise.all([import('./call-resume-banner'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module)),
);

/* « Appeler » d'un rappel qui attend son geste (#8199) : son chunk, chargé
   quand un onglet ouvert à froid n'a pas pu composer sans toucher. */
const CallBackPromptLayer = lazy(() =>
  Promise.all([import('./call-back-prompt-layer'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* « Peut-être au volant » (#18754, ACT-02) : son chunk, chargé quand un appel attend l'avertissement — il charge
   son catalogue lui-même, la coquille n'en paie qu'un `import()`. */
const MaybeDrivingLayer = lazy(() => import('./maybe-driving-layer'));

/* « L'appel n'a pas pu démarrer · Réessayer » (#25560) : son chunk et son catalogue partent avec l'étage, à la connexion
   du socket — la coupure qui retient le moteur retiendrait aussi un chunk cherché à l'échec, et l'échec se tairait. Une
   vue qui se RETENTE, comme l'étage : un `lazy()` garderait son rejet jusqu'au rechargement, le défaut même qu'elle dit. */
const callEngineFailure = retryableView(() =>
  Promise.all([import('./call-engine-failure-layer'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);
setCallStageWarm(() => Promise.all([callStage.preload(), callEngineFailure.preload().catch(() => undefined)]));

/**
 * « REPRENDRE L'APPEL » DANS LA PILE DU HAUT (#9279) — la coquille l'empile
 * AU-DESSUS du mini-lecteur, comme `FloatingCallPillView` puis
 * `MiniAudioPlayerBar` dans le `VStack` de `CallPresentationLayer` iOS : posés
 * chacun en `fixed` au même sommet, ils se chevauchaient.
 */
export function CallResumeSlot() {
  return (
    <OptionalChunk>
      <CallResumeBanner />
    </OptionalChunk>
  );
}

export function CallLayer({ stage = callStage, engineFailure = callEngineFailure }: { readonly stage?: RetryableView; readonly engineFailure?: RetryableView }) {
  const active = useStore(callStore, (state) => state.call !== null || state.waiting !== null || state.notice !== null);
  const hasCall = useStore(callStore, (state) => state.call !== null);
  const rating = useHeld(useStore(callStore, (state) => state.feedback !== null && state.call === null));
  const recording = useStore(callRecordingStore, (state) => state.view.kind !== 'idle' || state.notice !== null);
  const callingBack = useHeld(useStore(callBackPromptStore, (state) => state.request !== null));
  const maybeDriving = useStore(maybeDrivingStore, (state) => state.held !== null);
  const engineFailed = useStore(callEngineFailureStore, (state) => state.retry !== null);
  const staged = active || recording || rating || hasCall;
  return (
    <>
      {callingBack ? (
        <OptionalChunk>
          <CallBackPromptLayer />
        </OptionalChunk>
      ) : null}
      {maybeDriving ? (
        <OptionalChunk>
          <MaybeDrivingLayer />
        </OptionalChunk>
      ) : null}
      {engineFailed ? <RetriedChunk view={engineFailure} /> : null}
      {staged ? <RetriedChunk view={stage} lateAfterMs={1000} rescue={<StageRescue />} /> : null}
      {hasCall ? <RetriedChunk view={peerAudio} /> : null}
    </>
  );
}
