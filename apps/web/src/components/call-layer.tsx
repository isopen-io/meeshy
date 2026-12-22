import { lazy, useEffect, useCallback, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { OptionalChunk } from '@/components/optional-chunk';
import { callBackPromptStore } from '@/lib/calls/call-back-prompt';
import { CALL_LAYER_Z } from '@/lib/calls/call-presentation';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { useCallPresentation } from '@/lib/calls/use-call-presentation';
import { callStore } from '@/lib/calls/call-store';
import { isInterfaceCatalogLoaded, loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { maybeDrivingStore } from '@/lib/motion/maybe-driving-store';

/**
 * **LA COUCHE D'APPEL** (#6382) — montée par la coquille sur TOUTES les
 * routes, comme `CallPresentationLayer.swift` au-dessus de la racine iOS : un
 * appel survit à la navigation, et un appel entrant s'affiche où que l'on
 * soit. Elle ne pèse qu'un abonnement au magasin ; l'écran d'appel est un
 * chunk à part, chargé quand un appel existe.
 */
/* Avec lui, le catalogue de ses contrôles (#8433, #8438, #8439, #8437) — les
   ajouter aux catalogues d'interface les porterait au-delà de leur plafond.
   Son CHARGEUR aussi est à la demande (#17650) : la coquille, sur toutes les
   routes, n'en paie que l'`import()`, jamais le code. */
const loadCallControlsCatalog = () => import('@/lib/i18n-call-controls-catalog').then((catalog) => catalog.loadCallControlsCatalog(currentInterfaceLanguage()));
/**
 * L'écran lui-même, dans un `lazy()` qui peut OUBLIER son échec (#25499) : `lazy()` garde le rejet de son `import()`
 * jusqu'au rechargement. `forget` ne se joue qu'une fois l'échec rendu (`ChunkFailed`) — oublier pendant le rendu
 * relancerait l'`import()` dans le rejeu, sans fin (#24632) — et la tentative suivante, dans le même appel (#25559),
 * lit un `lazy()` neuf.
 */
export type RetryableView = { View: ComponentType; readonly forget: () => void };

export function retryableView(load: () => Promise<{ readonly default: ComponentType }>): RetryableView {
  const view: RetryableView = {
    View: lazy(load),
    forget: () => {
      view.View = lazy(load);
    },
  };
  return view;
}

const callOverlay = retryableView(() =>
  Promise.all([import('./call-overlay'), loadCallControlsCatalog()]).then(async ([module]) => {
    await module.readyForFirstRender(callStore.getState().call);
    return { default: module.CallOverlay };
  }),
);

/**
 * **LE SECOURS DE L'ÉCRAN D'APPEL** (#25499, #25559) — l'écran sort d'un chunk, le moteur d'un autre : si le premier ne vient
 * pas (onglet ouvert avant un déploiement, coupure brève), la sonnerie joue et le micro d'un appel sortant reste ouvert
 * sans qu'un bouton se peigne. La coquille tient donc UN contrôle, sans icône ni catalogue d'appel : Refuser tant que
 * ça sonne, Raccrocher sinon. Les actions sont lues au toucher — c'est leur module qui a chargé le moteur, il est là.
 */
function CallOverlayRescue() {
  const call = useStore(callStore, (state) => state.call);
  const waiting = useStore(callStore, (state) => state.waiting);
  if (call === null && waiting === null) return null;
  const ringing = call === null || call.phase.kind === 'incoming';
  const language = currentInterfaceLanguage();
  const label = isInterfaceCatalogLoaded(language) ? translate(language, ringing ? 'call.decline' : 'call.hangup') : undefined;
  const press = () =>
    void import('@/lib/calls/call-actions').then(({ callActions }) => (call === null ? callActions.declineWaiting() : ringing ? callActions.decline() : callActions.hangup()));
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

/** Posé après l'écran, DANS la frontière : ses effets ne jouent qu'une fois l'écran réellement peint. */
function ScreenShown({ onShown }: { readonly onShown: () => void }) {
  useEffect(onShown, [onShown]);
  return null;
}

/**
 * Rendu à la place d'une vue qui a levé : oublie l'échec (une fois rendu, #24632), l'annonce et fixe la prochaine
 * tentative — à l'échéance, ou dès le retour du réseau.
 */
function ChunkFailed({ forget, onFailed, retryIn, retry }: { readonly forget: () => void; readonly onFailed?: (() => void) | undefined; readonly retryIn: number; readonly retry: () => void }) {
  useEffect(() => {
    forget();
    onFailed?.();
    const timer = setTimeout(retry, retryIn);
    window.addEventListener('online', retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', retry);
    };
  }, [forget, onFailed, retryIn, retry]);
  return null;
}

const RETRY_CEILING_MS = 15000;

/**
 * **UNE VUE À LA DEMANDE QUI SE RETENTE TANT QU'ELLE EST MONTÉE** (#25559) — l'échec d'un `import()` ne dure pas tout
 * l'appel : chaque tentative remonte une frontière neuve, `retryMs` doublé jusqu'à 15 s, ou aussitôt le réseau revenu.
 * `children` vivent dans la même frontière, après la vue.
 */
function RetriedChunk({ view, retryMs, onFailed, children }: { readonly view: RetryableView; readonly retryMs: number; readonly onFailed?: () => void; readonly children?: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return (
    <OptionalChunk key={attempt} failed={<ChunkFailed forget={view.forget} onFailed={onFailed} retryIn={Math.min(retryMs * 2 ** attempt, RETRY_CEILING_MS)} retry={retry} />}>
      <view.View />
      {children}
    </OptionalChunk>
  );
}

/**
 * L'écran d'appel, ou son secours quand son chunk tarde ou ne vient pas. `overlay` : la vue servie (injectable pour le
 * témoin). Le secours paraît au rejet, si l'`import()` n'a rien rendu après `lateAfterMs`, ou si l'écran déjà peint
 * tombe ; il reste monté pendant les tentatives suivantes et se retire quand l'écran est peint — l'appel n'est jamais
 * raccroché pour autant.
 */
export function CallOverlaySlot({ overlay = callOverlay, lateAfterMs = 1000, retryMs = 3000 }: { readonly overlay?: RetryableView; readonly lateAfterMs?: number; readonly retryMs?: number }) {
  const [rescued, setRescued] = useState(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setRescued(true), lateAfterMs);
    return () => clearTimeout(timer);
  }, [shown, lateAfterMs]);
  const onShown = useCallback(() => {
    setShown(true);
    setRescued(false);
  }, []);
  const onFailed = useCallback(() => {
    setShown(false);
    setRescued(true);
  }, []);
  return (
    <>
      <RetriedChunk view={overlay} retryMs={retryMs} onFailed={onFailed}>
        <ScreenShown onShown={onShown} />
      </RetriedChunk>
      {rescued && !shown ? <CallOverlayRescue /> : null}
    </>
  );
}

/* Le son des pairs (#25559) : à côté de l'écran, jamais dedans — un écran qui tarde ne rend pas l'appel muet. Dans SA
   frontière, qui se retente : ni l'image dans l'image ni la bulle ne le retiennent, et une coupure ne le coupe pas
   jusqu'à la fin de l'appel. `view` : injectable pour le témoin. */
const peerAudio = retryableView(() => import('./call-peer-audio').then((module) => ({ default: module.CallPeerAudio })));

export function CallPeerAudioSlot({ view = peerAudio, retryMs = 3000 }: { readonly view?: RetryableView; readonly retryMs?: number }) {
  return <RetriedChunk view={view} retryMs={retryMs} />;
}

/* #8046 — la bulle et l'image dans l'image sont des FRÈRES de l'écran, pas
   ses enfants : un chunk chargé par un autre chunk à la demande ne peut
   pas en partager les modules sans l'importer statiquement (budgets.json ›
   dynamic_only). Chargés d'ici, leurs modules communs (éléments média,
   glyphes) forment un chunk partagé. */
const CallBubbleLayer = lazy(() => import('./call-bubble').then((module) => ({ default: module.CallBubbleLayer })));
const CallPipLayer = lazy(() => import('./call-pip-window').then((module) => ({ default: module.CallPipLayer })));
/* « Reprendre l'appel » (#3586) — son propre chunk, chargé APRÈS la première
   peinture : la coquille n'en paie que l'`import()`. Monté sur toutes les
   routes, il peut précéder l'écran qui charge le catalogue : il l'attend
   avec son chunk, comme les menus flottants. */
const CallResumeBanner = lazy(() =>
  Promise.all([import('./call-resume-banner'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* La note d'après-appel (#8072) : son chunk, chargé quand une note est
   demandée, avec le catalogue comme la bannière « Reprendre ». */
const CallFeedbackLayer = lazy(() =>
  Promise.all([import('./call-feedback-layer'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* L'enregistrement d'un appel (#8064) : la question de consentement,
   l'indicateur « en cours » et le mot de fin, dans leur chunk, chargé quand
   une demande existe — il survit à l'écran pour dire que le fichier est
   déposé. */
const CallRecordingLayer = lazy(() =>
  Promise.all([import('./call-recording-layer'), import('@/lib/i18n-call-recording-catalog').then((catalog) => catalog.loadCallRecordingCatalog(currentInterfaceLanguage()))]).then(([module]) => module),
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
 * **L'ÉTAGE DE L'APPEL** (#8727, jumelle de `CallWindowPresenter` iOS, #8725) —
 * un `<dialog>` NON modal, ouvert par son attribut (aucun focus volé), qui
 * n'occupe aucune surface : ses enfants sont `fixed`. Il porte l'appel
 * au-dessus de tout ce qui vit dans la page (`CALL_LAYER_Z`, au-dessus de la
 * visionneuse de médias), et `useCallPresentation` le rouvre en modale quand
 * une feuille modale couvrirait l'écran d'appel.
 */
const LAYER_STYLE: CSSProperties = {
  position: 'fixed',
  inset: 0,
  width: 0,
  height: 0,
  maxWidth: 'none',
  maxHeight: 'none',
  margin: 0,
  padding: 0,
  border: 0,
  overflow: 'visible',
  background: 'transparent',
  color: 'inherit',
  zIndex: CALL_LAYER_Z,
};

/* HORS de `#root`, par un portail : la visionneuse de médias et le menu de
   message rendent `#root` INERTE le temps de leur ouverture — un appel monté
   dedans s'y peignait par-dessus, et aucun de ses boutons ne répondait.
   L'HÔTE DU PLEIN ÉCRAN (U2.9) est le `div` posé dans le `<dialog>` : un `<dialog>` ne peut pas être
   l'élément plein écran (Fullscreen API), et la scène seule laisserait hors de lui la pilule, ses
   sous-titres et la carte d'accord. Il n'a pas de boîte à lui — ses enfants sont `fixed` — et ne prend
   le viewport qu'une fois plein écran. */
function CallStage({ children }: { readonly children: ReactNode }) {
  const layer = useRef<HTMLDialogElement | null>(null);
  useCallPresentation(layer);
  const stage = (
    <dialog ref={layer} open data-call-stage="" className="backdrop:bg-transparent" style={LAYER_STYLE}>
      <div data-call-fullscreen-host="">{children}</div>
    </dialog>
  );
  return typeof document === 'undefined' ? stage : createPortal(stage, document.body);
}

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

export function CallLayer() {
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
        <CallStage>
          <StagedLayers active={active} recording={recording} rating={rating} hasCall={hasCall} bubble={bubble} />
        </CallStage>
      ) : null}
    </>
  );
}

function StagedLayers({
  active,
  recording,
  rating,
  hasCall,
  bubble,
}: {
  readonly active: boolean;
  readonly recording: boolean;
  readonly rating: boolean;
  readonly hasCall: boolean;
  readonly bubble: boolean;
}) {
  return (
    <>
      {active ? (
        <CallOverlaySlot />
      ) : null}
      {recording ? (
        <OptionalChunk>
          <CallRecordingLayer />
        </OptionalChunk>
      ) : null}
      {rating ? (
        <OptionalChunk>
          <CallFeedbackLayer />
        </OptionalChunk>
      ) : null}
      {hasCall ? <CallPeerAudioSlot /> : null}
      {hasCall ? (
        <OptionalChunk>
          <CallPipLayer />
          {bubble ? <CallBubbleLayer /> : null}
        </OptionalChunk>
      ) : null}
    </>
  );
}
