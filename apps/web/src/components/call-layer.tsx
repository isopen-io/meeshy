import { createElement, lazy, useEffect, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { OptionalChunk } from '@/components/optional-chunk';
import { callBackPromptStore } from '@/lib/calls/call-back-prompt';
import { CALL_LAYER_Z } from '@/lib/calls/call-presentation';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { setCallStageWarm } from '@/lib/calls/call-stage-warm';
import { callStore } from '@/lib/calls/call-store';
import { isInterfaceCatalogLoaded, loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { maybeDrivingStore } from '@/lib/motion/maybe-driving-store';

import type { CallStageLayerProps } from './call-stage-layer';

/**
 * **LA COUCHE D'APPEL** (#6382) — montée par la coquille sur TOUTES les
 * routes, comme `CallPresentationLayer.swift` au-dessus de la racine iOS : un
 * appel survit à la navigation, et un appel entrant s'affiche où que l'on
 * soit. Elle ne pèse que ses abonnements aux magasins (#25590) : l'étage et
 * l'écran d'appel sont des chunks à part, l'étage chargé dès qu'une socket peut
 * porter un appel, l'écran quand un appel existe.
 */
/**
 * Une vue dans un `lazy()` qui peut OUBLIER son échec (#25499) : `lazy()` garde le rejet de son `import()` jusqu'au
 * rechargement. `forget` ne se joue qu'une fois l'échec rendu (au montage du secours) — oublier pendant le rendu
 * relancerait l'`import()` dans le rejeu, sans fin (#24632) — et l'appel suivant retente. `preload` la charge d'avance :
 * une fois là, la vue se rend au premier rendu, sans passer par `Suspense` (#25590).
 */
type NoProps = Record<never, never>;
export type RetryableView<P extends object = NoProps> = { View: ComponentType<P>; readonly forget: () => void; readonly preload: () => Promise<unknown> };

export function retryableView<P extends object = NoProps>(load: () => Promise<{ readonly default: ComponentType<NoInfer<P>> }>): RetryableView<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<{ readonly default: ComponentType<P> }> | null = null;
  const preload = () => {
    pending ??= load().then((module) => {
      loaded = module.default;
      return module;
    });
    return pending;
  };
  const viewOf = (): ComponentType<P> => {
    const Lazy = lazy(preload);
    return (props: P) => createElement(loaded ?? Lazy, props);
  };
  const view: RetryableView<P> = {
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
 * **LE SECOURS DE L'ÉCRAN D'APPEL** (#25499) — l'écran sort d'un chunk, le moteur d'un autre : si le premier ne vient
 * pas (onglet ouvert avant un déploiement, coupure brève), la sonnerie joue et le micro d'un appel sortant reste ouvert
 * sans qu'un bouton se peigne. La coquille tient donc UN contrôle, sans icône ni catalogue d'appel : Refuser tant que
 * ça sonne, Raccrocher sinon. Les actions sont lues au toucher — c'est leur module qui a chargé le moteur, il est là.
 */
export function CallOverlayRescue({ forget }: { readonly forget: () => void }) {
  useEffect(forget, [forget]);
  const call = useStore(callStore, (state) => state.call);
  const waiting = useStore(callStore, (state) => state.waiting);
  if (call === null && waiting === null) return null;
  const language = currentInterfaceLanguage();
  const label = isInterfaceCatalogLoaded(language) ? translate(language, call === null || call.phase.kind === 'incoming' ? 'call.decline' : 'call.hangup') : undefined;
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
      {label ?? '\u2715'}
    </button>
  );
}

/** L'étage (#25590), chargé à la connexion du socket par le pont d'appel. */
const callStage = retryableView<CallStageLayerProps>(() => import('./call-stage-layer'));
setCallStageWarm(callStage.preload);

/* Le secours quand l'ÉTAGE ne vient pas : posé hors de `#root`, au-dessus de tout, comme l'étage. */
function StageRescue({ forget }: { readonly forget: () => void }) {
  const rescue = (
    <div data-call-stage-rescue="" style={{ position: 'fixed', zIndex: CALL_LAYER_Z }}>
      <CallOverlayRescue forget={forget} />
    </div>
  );
  return typeof document === 'undefined' ? rescue : createPortal(rescue, document.body);
}

/* « Reprendre l'appel » (#3586) — son propre chunk, chargé APRÈS la première
   peinture : la coquille n'en paie que l'`import()`. Monté sur toutes les
   routes, il peut précéder l'écran qui charge le catalogue : il l'attend
   avec son chunk, comme les menus flottants. */
const CallResumeBanner = lazy(() =>
  Promise.all([import('./call-resume-banner'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* « Appeler » d'un rappel qui attend son geste (#8199) : son chunk, chargé
   quand un onglet ouvert à froid n'a pas pu composer sans toucher. */
const CallBackPromptLayer = lazy(() =>
  Promise.all([import('./call-back-prompt-layer'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* « Peut-être au volant » (#18754, ACT-02) : son chunk, chargé quand un appel attend l'avertissement — il charge
   son catalogue lui-même, la coquille n'en paie qu'un `import()`. */
const MaybeDrivingLayer = lazy(() => import('./maybe-driving-layer'));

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

export function CallLayer({ stage = callStage }: { readonly stage?: RetryableView<CallStageLayerProps> }) {
  const active = useStore(callStore, (state) => state.call !== null || state.waiting !== null || state.notice !== null);
  const hasCall = useStore(callStore, (state) => state.call !== null);
  const bubble = useStore(callStore, (state) => state.call?.display === 'bubble');
  const rating = useStore(callStore, (state) => state.feedback !== null && state.call === null);
  const recording = useStore(callRecordingStore, (state) => state.view.kind !== 'idle' || state.notice !== null);
  const callingBack = useStore(callBackPromptStore, (state) => state.request !== null);
  const maybeDriving = useStore(maybeDrivingStore, (state) => state.held !== null);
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
      {staged ? (
        <OptionalChunk failed={<StageRescue forget={stage.forget} />}>
          <stage.View active={active} recording={recording} rating={rating} hasCall={hasCall} bubble={bubble} />
        </OptionalChunk>
      ) : null}
    </>
  );
}
