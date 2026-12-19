import { useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { VIEWER_TAP_SLOP_PX, type ViewerSwipeBinding } from '@/components/viewer-chrome-gestures';
import { DRAG_SLOP_PX, HOLD_THRESHOLD_MS, classifyTapZone, decideTouchDown, decideTouchUp, isDoubleTap, isDrag } from '@/lib/stories/gesture';
import { screenGestureYields } from '@/lib/view/shortcut-scope';
import { impact } from '@/lib/view/haptics';

/**
 * **LES GESTES DU LECTEUR DE STORY** (§ 5.0 de la spécification #7114) —
 * EXTRAITS de `routes/story.tsx` (1 000 lignes, « on extrait d'abord, on
 * ajoute ensuite », CLAUDE.md § budget). EXTRACTION PURE : le comportement
 * des trois bandes de geste (appui posé = pause, relâchement ne reprend pas,
 * tap suivant reprend sans naviguer) est INCHANGÉ, prouvé par les gates
 * navigateur déjà verts (`check-story-scene.mjs` § appui long, tap latéral,
 * double-tap) ; le BALAYAGE commun des plein écrans (#8879,
 * `viewer-chrome-gestures.ts`) est relayé exactement aux points où l'hôte
 * l'appelait — après la cession du doigt, jamais avant.
 *
 * **L'APPUI LONG EST UNE BASCULE** (directive porteur du 2026-12-05, #21966,
 * `docs/product/meeshy-reader-modele.md` § « Les deux gestes du lecteur de
 * stories ») : il fige et masque le chrome ; le relâchement ne relance pas ;
 * un SECOND appui long relance, comme un toucher de bord. Le toucher de bord
 * qui relance n'arme PAS le minuteur — tenu, il refigeait la story 450 ms
 * après l'avoir relancée. Et le doigt sorti de la tolérance (24) n'est plus
 * un appui : c'est un glissé, qui a son propre effet.
 */
type GestureState = {
  startX: number;
  startY: number;
  startTime: number;
  holdTimer: number | null;
  holdFired: boolean;
  resumedThisGesture: boolean;
  /** Le geste a été AVALÉ par `dismissLayer` (#7114) — ni pause, ni
   * navigation, ni balayage ne doit en sortir au relâchement. */
  dismissedThisGesture: boolean;
  /** Le geste a ouvert la loupe d'un objet (#23000) — le relâchement ne navigue pas. */
  zoomedThisGesture: boolean;
  /** La scène touchée, relevée au toucher : React remet `currentTarget` à nul
   * après la distribution, et le minuteur de l'appui long en a besoin. */
  root: HTMLDivElement | null;
  /** Le toucher qui a ouvert le geste, rendu au balayage quand la loupe s'ouvre. */
  down: ReactPointerEvent<HTMLDivElement> | null;
  /** Les doigts posés : un second doigt sur un objet zoomable ouvre la loupe. */
  pointers: Map<number, { readonly x: number; readonly y: number }>;
};

/** La demande d'ouverture de la loupe : la scène touchée et le point désigné. */
export type StoryZoomRequest = { readonly root: HTMLElement; readonly point: { readonly x: number; readonly y: number } };

type PointerHandler = (e: ReactPointerEvent<HTMLDivElement>) => void;

export type StoryGestureHandlers = {
  readonly onPointerDown: PointerHandler;
  readonly onPointerUp: PointerHandler;
  readonly onPointerMove: PointerHandler;
  readonly onPointerCancel: PointerHandler;
  readonly onPointerLeave: () => void;
};

export function useStoryGestures(params: {
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly advance: (direction: 'previous' | 'next') => void;
  readonly setChromeHidden: (hidden: boolean) => void;
  /** L'appui long vient de FIGER la story (jamais quand il la relance). */
  readonly onHoldPause?: () => void;
  /** La cession du doigt (`screenGestureYields`) — une couche de SAISIE
   * ouverte (le fil de commentaires) réclame TOUT le geste, où qu'il tombe. */
  readonly layerOpen: boolean;
  /** Le balayage commun (glisser vers le bas ferme, à l'horizontale change de
   * story) — `useViewerSwipe`, relayé ici pour que la scène n'ait qu'UN jeu
   * de gestionnaires. */
  readonly swipe: ViewerSwipeBinding['handlers'];
  /**
   * **« UN TOUCHER N'IMPORTE OÙ LES REFERME »** (`StoryViewerView.swift:1582-1592`,
   * miroir `dismissActiveReaderFeature()`) — appelé AVANT toute
   * classification de zone. Rend `true` ⇒ le geste est AVALÉ (ni pause, ni
   * navigation, aucun minuteur d'appui long, aucun balayage) : c'est le cas
   * de la barre rapide des langues (#7114), qui n'est pas une couche de
   * SAISIE (`layerOpen` ne la couvre pas) mais doit tout de même absorber le
   * tap qui la ferme.
   */
  readonly dismissLayer: () => boolean;
  /**
   * **LA LOUPE** (#23000) — un appui long ou un pincement sur un objet posé
   * l'ouvre en grand, la story en pause. Rend `true` ⇒ un objet zoomable était
   * sous le doigt et la loupe s'ouvre : ni pause d'appui long, ni chrome
   * masqué, ni navigation au relâchement. Ailleurs, les gestes sont inchangés.
   */
  readonly zoomAt?: (request: StoryZoomRequest) => boolean;
}): StoryGestureHandlers {
  const { paused, pause, resume, advance, layerOpen, swipe, dismissLayer } = params;
  const latest = useRef(params);
  latest.current = params;

  const gestureRef = useRef<GestureState>({
    startX: 0,
    startY: 0,
    startTime: 0,
    holdTimer: null,
    holdFired: false,
    resumedThisGesture: false,
    dismissedThisGesture: false,
    zoomedThisGesture: false,
    root: null,
    down: null,
    pointers: new Map(),
  });
  const lastCenterTapRef = useRef(-Infinity);

  /* LA FEUILLE RÉCLAME LE GESTE COMME ELLE RÉCLAME LA TOUCHE (#7112, D-91) :
     la loi vit à UN seul endroit, avec sa jumelle du clavier
     (`lib/view/shortcut-scope.ts`). */
  const yields = (e: ReactPointerEvent<HTMLDivElement>): boolean => screenGestureYields({ target: e.target, layerOpen });

  const clearHoldTimer = () => {
    const g = gestureRef.current;
    if (g.holdTimer !== null) {
      clearTimeout(g.holdTimer);
      g.holdTimer = null;
    }
  };

  /* UN SECOND DOIGT SUR UN OBJET ZOOMABLE OUVRE LA LOUPE (#23000) : le premier
     doigt désigne l'objet, le second dit « pincer ». Le geste entier est alors
     consommé — ni balayage, ni appui long, ni navigation. */
  const pinchOpensZoom = (e: ReactPointerEvent<HTMLDivElement>, g: GestureState): boolean => {
    const first = g.pointers.values().next().value;
    if (first === undefined || g.zoomedThisGesture) return false;
    const opened = latest.current.zoomAt?.({ root: e.currentTarget, point: first }) === true;
    if (!opened) return false;
    g.zoomedThisGesture = true;
    clearHoldTimer();
    swipe.onPointerCancel(e);
    return true;
  };

  const onPointerDown: PointerHandler = (e) => {
    if (yields(e)) return;
    const g = gestureRef.current;
    if (e.isPrimary !== false) {
      g.pointers.clear();
      g.zoomedThisGesture = false;
    } else if (g.zoomedThisGesture || pinchOpensZoom(e, g)) {
      return;
    }
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    g.root = e.currentTarget;
    g.down = e;
    if (dismissLayer()) {
      g.dismissedThisGesture = true;
      return;
    }
    g.dismissedThisGesture = false;
    swipe.onPointerDown(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const zone = classifyTapZone((e.clientX - rect.left) / rect.width);
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.startTime = performance.now();
    g.holdFired = false;
    g.resumedThisGesture = decideTouchDown({ zone, isPaused: paused }) === 'resume';
    if (g.resumedThisGesture) {
      resume();
      return;
    }
    g.holdTimer = window.setTimeout(() => {
      g.holdTimer = null;
      g.holdFired = true;
      const now = latest.current;
      const { root, down } = g;
      if (root !== null && now.zoomAt?.({ root, point: { x: g.startX, y: g.startY } }) === true) {
        g.zoomedThisGesture = true;
        if (down !== null) swipe.onPointerCancel(down);
        return;
      }
      if (now.paused) return now.resume();
      now.pause();
      now.setChromeHidden(true);
      now.onHoldPause?.();
    }, HOLD_THRESHOLD_MS);
  };

  const onPointerUp: PointerHandler = (e) => {
    const g = gestureRef.current;
    clearHoldTimer();
    g.pointers.delete(e.pointerId);
    if (yields(e)) return;
    if (g.zoomedThisGesture) return;
    if (g.dismissedThisGesture) {
      g.dismissedThisGesture = false;
      return;
    }
    swipe.onPointerUp(e);
    if (g.holdFired || g.resumedThisGesture) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const zone = classifyTapZone((e.clientX - rect.left) / rect.width);
    const moved = isDrag(Math.hypot(e.clientX - g.startX, e.clientY - g.startY));
    const elapsedMs = performance.now() - g.startTime;
    const action = decideTouchUp({ zone, holdActive: false, moved, elapsedMs });

    if (action === 'previous') return advance('previous');
    if (action === 'next') return advance('next');
    if (zone === 'center' && !moved) {
      const now = performance.now();
      if (isDoubleTap(now - lastCenterTapRef.current)) {
        lastCenterTapRef.current = -Infinity;
        impact('medium');
        if (paused) resume();
        else pause();
      } else {
        lastCenterTapRef.current = now;
      }
    }
  };

  /* LE DOIGT PARTI À L'HORIZONTALE TOURNE LE CUBE (#11198) : l'appui long ne
     se déclenche plus sous lui — il figerait la story et masquerait le chrome
     au milieu de la rotation. Seuil : celui où le balayage fige son axe. */
  const onPointerMove: PointerHandler = (e) => {
    const g = gestureRef.current;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const travelled = Math.hypot(dx, dy);
    if (travelled > DRAG_SLOP_PX || (travelled > VIEWER_TAP_SLOP_PX && Math.abs(dx) > Math.abs(dy))) clearHoldTimer();
    swipe.onPointerMove(e);
  };

  const onPointerCancel: PointerHandler = (e) => {
    clearHoldTimer();
    swipe.onPointerCancel(e);
  };

  return { onPointerDown, onPointerUp, onPointerMove, onPointerCancel, onPointerLeave: clearHoldTimer };
}
