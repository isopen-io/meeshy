import { lazy, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { OptionalChunk } from '@/components/optional-chunk';
import { bannerHandoffStore, bubbleHandoffStore } from '@/lib/calls/call-bubble-handoff';
import { CALL_LAYER_Z } from '@/lib/calls/call-presentation';
import { callRecordingStore } from '@/lib/calls/call-recording-store';
import { bannerShown, callStore, incomingFormOf, type ActiveCall, type CallStoreState } from '@/lib/calls/call-store';
import { useCallPresentation } from '@/lib/calls/use-call-presentation';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { LAYER_MOTION_MS, useLayerPresence } from '@/lib/view/dialog-exit';
import { createCarrier } from '@/lib/view/top-modal-host';

import { CallOverlayRescue, RetriedChunk, retryableView, type RetryableView } from './call-layer';

/**
 * **L'ÉTAGE DE L'APPEL, À LA DEMANDE** (#25590) — la coquille (`call-layer.tsx`)
 * ne garde que ses abonnements aux magasins, le secours, la frontière qui se
 * retente et le son des pairs ; l'étage, sa
 * présentation (`useCallPresentation` et la vue de conversation qu'elle lit)
 * et les écrans qu'il accueille vivent ici, dans un chunk que le pont d'appel
 * charge dès qu'une socket peut porter un appel (`warmCallStage`).
 */
/* Avec lui, le catalogue de ses contrôles (#8433, #8438, #8439, #8437) — les
   ajouter aux catalogues d'interface les porterait au-delà de leur plafond.
   Son CHARGEUR aussi est à la demande (#17650) : l'étage n'en paie que
   l'`import()`, jamais le code. */
const loadCallControlsCatalog = () => import('@/lib/i18n-call-controls-catalog').then((catalog) => catalog.loadCallControlsCatalog(currentInterfaceLanguage()));
const callOverlay = retryableView(() =>
  Promise.all([import('./call-overlay'), loadCallControlsCatalog()]).then(async ([module]) => {
    await module.readyForFirstRender(callStore.getState().call);
    return { default: module.CallOverlay };
  }),
);

/* #8046 — la bulle et l'image dans l'image sont des FRÈRES de l'écran, pas
   ses enfants : un chunk chargé par un autre chunk à la demande ne peut
   pas en partager les modules sans l'importer statiquement (budgets.json ›
   dynamic_only). Chargés d'ici, leurs modules communs (éléments média,
   glyphes) forment un chunk partagé. */
/* La vignette arrive avec ses mots : la pilule de bord lit le catalogue des contrôles d'appel (#24348). */
const CallBubbleLayer = lazy(() => Promise.all([import('./call-bubble'), loadCallControlsCatalog()]).then(([module]) => module));
const CallPipLayer = lazy(() => import('./call-pip-window'));
/**
 * **LA GRANDE BANNIÈRE D'UN APPEL ENTRANT AU PREMIER PLAN** (#23184, `CallInAppBannerView.swift`) — elle aussi une SŒUR
 * de l'écran : un `import()` écrit dans `call-overlay.tsx` allongerait la liste de préchargement de `call_overlay`
 * (`budgets.json`). Onglet visible, elle est la SEULE surface de réponse d'une sonnerie (l'écran se tait, `viewOf`) :
 * ce n'est pas un chrome optionnel. Son chunk vient donc AVEC le catalogue des contrôles qu'elle lit au premier rendu
 * (`translateCallControls` lève sans lui), dans une frontière qui se retente avec « Refuser » en secours, comme
 * l'écran (#25499, #25559) ; et l'étage la précharge dès qu'il est là (`warmIncomingBanner`).
 */
type BannerModule = { readonly default: ComponentType<{ readonly call: ActiveCall }> };
type BannerLoaders = { readonly loadBanner?: () => Promise<BannerModule>; readonly loadCatalog?: () => Promise<unknown> };

const ringingBanner = (state: CallStoreState): ActiveCall | null => (bannerShown(state.call, incomingFormOf(state.call)) ? state.call : null);

export function incomingBannerView({ loadBanner = () => import('./call-incoming-banner'), loadCatalog = loadCallControlsCatalog }: BannerLoaders = {}): RetryableView {
  return retryableView(() =>
    Promise.all([loadBanner(), loadCatalog()]).then(([{ default: Banner }]) => ({
      default: function StagedIncomingBanner() {
        const ringingCall = useStore(callStore, ringingBanner);
        /* Décrochée, la carte reste le temps de la relève (#24401). */
        const held = useStore(bannerHandoffStore, (state) => state.held?.call ?? null);
        const call = ringingCall ?? held;
        return call === null ? null : <Banner call={call} />;
      },
    })),
  );
}

const callIncomingBanner = incomingBannerView();

/** Appelé quand l'étage est chargé (`call-layer.tsx`) : la bannière est là avant la première sonnerie ; un échec s'oublie, la sonnerie retentera. */
export const warmIncomingBanner = (): Promise<unknown> => callIncomingBanner.preload().catch(() => callIncomingBanner.forget());
/* La note d'après-appel (#8072) : son chunk, chargé quand une note est
   demandée, avec le catalogue comme la bannière « Reprendre ». */
const CallFeedbackLayer = lazy(() =>
  Promise.all([import('./call-feedback-layer'), loadInterfaceCatalog(currentInterfaceLanguage())]).then(([module]) => module),
);

/* L'enregistrement d'un appel (#8064, #24229) : la question de consentement
   et le mot de fin dans la plaque, l'indicateur « en cours », dans leur chunk, chargé quand
   une demande existe — il survit à l'écran pour dire que le fichier est
   déposé. */
const CallRecordingLayer = lazy(() =>
  /* La plaque hors pilule lit le mot « Fermer » des contrôles (#24229). */
  Promise.all([import('./call-recording-layer'), import('@/lib/i18n-call-recording-catalog').then((catalog) => catalog.loadCallRecordingCatalog(currentInterfaceLanguage())), loadCallControlsCatalog()]).then(([module]) => module),
);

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
   dedans s'y peignait par-dessus, et aucun de ses boutons ne répondait. Et
   dans la modale du dessus quand l'appel est réduit (#25924).
   L'HÔTE DU PLEIN ÉCRAN (U2.9) est le `div` posé dans le `<dialog>` : un `<dialog>` ne peut pas être
   l'élément plein écran (Fullscreen API), et la scène seule laisserait hors de lui la pilule, ses
   sous-titres et la carte d'accord. Il n'a pas de boîte à lui — ses enfants sont `fixed` — et ne prend
   le viewport qu'une fois plein écran. */
/* Le PORTEUR (#25924) : sur `<body>` d'emblée, pour que l'étage ne naisse jamais hors du document, puis
   déplacé — lui seul, l'étage n'est jamais remonté — dans la modale du dessus tant que l'appel est réduit. */
const bodyCarrier = (): HTMLElement | undefined => {
  if (typeof document === 'undefined') return undefined;
  const carrier = createCarrier();
  document.body.appendChild(carrier);
  return carrier;
};

function CallStage({ children }: { readonly children: ReactNode }) {
  const layer = useRef<HTMLDialogElement | null>(null);
  const [carrier] = useState(bodyCarrier);
  useCallPresentation(layer, carrier);
  const stage = (
    <dialog ref={layer} open data-call-stage="" className="backdrop:bg-transparent" style={LAYER_STYLE}>
      <div data-call-fullscreen-host="">{children}</div>
    </dialog>
  );
  return carrier === undefined ? stage : createPortal(stage, carrier);
}

type StageProps = { readonly screen?: RetryableView; readonly incomingBanner?: RetryableView; readonly bannerLateAfterMs?: number; readonly bannerRetryMs?: number };

/**
 * L'étage lit les magasins lui-même : la coquille ne décide que de le monter. Tant que la bannière est la surface de
 * réponse, l'écran se tait (`viewOf`) et son secours aussi (#25902) : la bannière porte déjà les deux gestes, et son
 * propre secours tient sa place quand elle tarde — deux « Refuser » s'empileraient au même point.
 */
export default function CallStageLayer({ screen = callOverlay, incomingBanner = callIncomingBanner, bannerLateAfterMs = 1000, bannerRetryMs }: StageProps = {}) {
  const active = useStore(callStore, (state) => state.call !== null || state.waiting !== null || state.notice !== null);
  const hasCall = useStore(callStore, (state) => state.call !== null);
  const bubble = useStore(callStore, (state) => state.call?.display === 'bubble');
  const held = useStore(bubbleHandoffStore, (state) => state.held !== null);
  const banner = useStore(callStore, (state) => ringingBanner(state) !== null);
  const handing = useStore(bannerHandoffStore, (state) => state.held !== null);
  const rating = useLayerPresence(useStore(callStore, (state) => state.feedback !== null && state.call === null) ? true : null, LAYER_MOTION_MS * 2).value !== null;
  const recording = useStore(callRecordingStore, (state) => state.view.kind !== 'idle' || state.notice !== null);
  return (
    <CallStage>
      {active ? <RetriedChunk view={screen} lateAfterMs={1000} rescue={banner ? null : <CallOverlayRescue />} /> : null}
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
      {banner || handing ? (
        <RetriedChunk view={incomingBanner} lateAfterMs={bannerLateAfterMs} {...(bannerRetryMs === undefined ? {} : { retryMs: bannerRetryMs })} rescue={<CallOverlayRescue />} />
      ) : null}
      {hasCall ? (
        <OptionalChunk>
          <CallPipLayer />
          {bubble || held ? <CallBubbleLayer /> : null}
        </OptionalChunk>
      ) : null}
    </CallStage>
  );
}
