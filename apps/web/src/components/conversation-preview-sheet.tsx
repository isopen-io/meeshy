import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { translateNotificationRow } from '@/lib/i18n-notification-row-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { SHEET_MOTION_CURVE, SHEET_MOTION_MS } from '@/lib/view/dialog-exit';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';

/**
 * **LA FEUILLE DE L'APERÇU D'UNE CONVERSATION** (#8821, jumelle de la
 * `.sheet(item: $notificationPreviewConversation)` iOS, `RootViewLayers`) —
 * ouverte en tirant la bannière vers le bas, elle pose le FIL lui-même
 * (`routes/thread.tsx` en aperçu : il défile, sous son en-tête complet en
 * verre, sans chevron retour) par-dessus l'écran courant, qu'on ne quitte pas.
 *
 * Elle se ferme par le geste INVERSE (la poignée tirée vers le bas), en
 * touchant hors d'elle, par la croix, Échap ou le retour arrière ; « agrandir »,
 * dans l'en-tête du fil à la place de la loupe (#9031), ouvre la conversation
 * complète.
 *
 * Sur un ordinateur (≥ 768 px, #10070), elle ne prend plus toute la hauteur :
 * 85 % de l'écran, centrée, l'écran courant visible au-dessus et au-dessous.
 *
 * POSÉE SUR `document.body`, et `#root` rendu INERTE tant qu'elle vit : le
 * clavier ne s'échappe pas vers l'écran recouvert. Pas de `<dialog>` modal :
 * la couche supérieure du navigateur recouvrirait les menus que le fil pose
 * lui-même sur `document.body` (menu du message, actions d'une rangée). À
 * `z-index` 30 — celui des menus flottants de la coquille, qu'elle recouvre
 * par l'ordre du document —, ces menus, montés APRÈS elle, restent au-dessus.
 *
 * **ET `#root` DEVIENT SON PROPRE CONTEXTE D'EMPILEMENT tant qu'elle vit**
 * (#10539). Le lecteur de stories est une ROUTE peinte à `z-index` 200 dans
 * `#root` : l'aperçu, à 30, s'ouvrait DESSOUS. Le monter au-dessus de 200 le
 * ferait passer devant les menus que son propre fil pose sur `<body>` (40, 50).
 * `isolation: isolate` enferme les étages de l'écran recouvert dans `#root`,
 * qui se peint alors tout entier sous l'aperçu — sans toucher à un seul
 * `z-index`. Les couches posées sur `<body>` (visionneuse, feuilles), elles,
 * sont refermées avant l'ouverture (`previewNotificationConversation`).
 */

/** Au-delà de 96 px tirés vers le bas, la poignée ferme l'aperçu ; en deçà, la feuille revient. */
export const previewSheetDragOutcome = (translationY: number): 'close' | 'none' => (translationY > 96 ? 'close' : 'none');

const CORNER = 22;

/* EFFETS DE MISE EN PAGE (#11108, jumelle de #11100) : Preact diffère le
   nettoyage d'un `useEffect` démonté à l'après-peinture — la feuille quittait
   le DOM en laissant `#root` INERTE et isolé, le focus au `<body>`. L'inertie
   et le focus se posent et se lèvent dans le commit qui insère et retire la
   feuille. `useInertBackdrop` est appelé AVANT `useFocusInside` : au démontage,
   l'inertie tombe d'abord, et le focus peut revenir sur ce qui a ouvert. Une
   feuille qui REDESCEND (#18324) ne tient plus la page : l'une et l'autre se
   lèvent dès le début de la sortie, le geste suivant atteint l'écran dessous. */
function useInertBackdrop(holding: boolean): void {
  useLayoutEffect(() => {
    if (!holding) return undefined;
    const root = document.getElementById('root');
    if (root === null) return;
    const held = root.hasAttribute('inert');
    root.style.isolation = 'isolate';
    if (!held) root.setAttribute('inert', '');
    return () => {
      root.style.isolation = '';
      if (!held) root.removeAttribute('inert');
    };
  }, [holding]);
}

function useFocusInside(body: { readonly current: HTMLElement | null }, holding: boolean): void {
  useLayoutEffect(() => {
    if (!holding) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    body.current?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [body, holding]);
}

function useEnterAnimation(panel: { readonly current: HTMLElement | null }): void {
  useEffect(() => {
    const element = panel.current;
    if (element === null || typeof element.animate !== 'function') return;
    const reduced = prefersReducedMotion();
    element.animate(
      reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }],
      { duration: reduced ? 180 : SHEET_MOTION_MS, easing: reduced ? 'ease-out' : SHEET_MOTION_CURVE },
    );
  }, [panel]);
}

/** LA SORTIE (#18324) : la feuille redescend de là où le doigt l'a laissée, son voile fond avec elle. */
function useExitAnimation(leaving: boolean, panel: { readonly current: HTMLElement | null }, scrim: { readonly current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    if (!leaving) return undefined;
    const options: KeyframeAnimationOptions = { duration: SHEET_MOTION_MS, easing: SHEET_MOTION_CURVE, fill: 'forwards' };
    const from = panel.current?.style.transform ?? '';
    const played = [
      panel.current?.animate?.([{ transform: from === '' ? 'translateY(0)' : from }, { transform: 'translateY(100%)' }], options),
      scrim.current?.animate?.([{ opacity: scrim.current.style.opacity }, { opacity: 0 }], options),
    ];
    played.forEach((animation) => void animation?.finished.catch(() => undefined));
    return () => played.forEach((animation) => animation?.cancel());
  }, [leaving, panel, scrim]);
}

function capture(event: PointerEvent<HTMLElement>): void {
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    /* Un pointeur synthétique (lecteur d'écran, témoin) n'a pas de capture : le geste reste suivi par l'élément. */
  }
}

export function ConversationPreviewSheet({
  conversationId,
  leaving = false,
  onClose,
  children,
}: {
  readonly conversationId: string;
  /** Fermée par son hôte, elle joue sa sortie avant de partir. */
  readonly leaving?: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const language = currentInterfaceLanguage();
  const panel = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const dragFrom = useRef<number | null>(null);
  const scrim = useRef<HTMLDivElement | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  /* Rouverte pendant sa sortie, elle repart de sa place, pas de là où le doigt l'avait laissée. */
  useEffect(() => {
    if (!leaving) setDragY(0);
  }, [leaving]);

  useBackDismiss(onClose, { escape: true, active: !leaving });
  useInertBackdrop(!leaving);
  useFocusInside(body, !leaving);
  useEnterAnimation(panel);
  useExitAnimation(leaving, panel, scrim);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragFrom.current = event.clientY;
    setDragging(true);
    capture(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null) return;
    setDragY(Math.max(0, event.clientY - dragFrom.current));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    setDragging(false);
    if (from !== null && previewSheetDragOutcome(event.clientY - from) === 'close') onClose();
    else setDragY(0);
  };

  const disc = 'grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2';
  const discStyle: CSSProperties = { color: 'var(--color-ios-on-brand)', outlineColor: 'var(--color-ios-brand)' };
  const discFace = (child: ReactNode) => (
    <span className="glass glass-touch grid size-8 place-items-center rounded-full" style={{ color: 'var(--color-ios-ink)' }}>
      {child}
    </span>
  );

  const sheet = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translateNotificationRow(language, 'notifications.preview.label')}
      data-conversation-preview={conversationId}
      data-leaving={leaving ? '' : undefined}
      inert={leaving || undefined}
      className="fixed inset-0"
      style={{ zIndex: 30 }}
    >
      <div
        ref={scrim}
        data-preview-scrim
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundColor: 'var(--color-scrim)',
          backdropFilter: 'blur(6px)',
          WebkitBackdropFilter: 'blur(6px)',
          opacity: dragY === 0 ? 1 : Math.max(0.3, 1 - dragY / 400),
        }}
        onClick={onClose}
      />
      <div
        ref={panel}
        data-preview-panel=""
        className="absolute inset-x-0 bottom-0 mx-auto flex w-full flex-col sm:bottom-4 md:bottom-[7.5dvh]"
        style={{
          top: 'var(--preview-top, calc(var(--safe-top) + 6px))',
          maxWidth: 640,
          transform: dragY === 0 ? undefined : `translateY(${dragY}px)`,
          transition: dragging ? 'none' : `transform ${SHEET_MOTION_MS}ms ${SHEET_MOTION_CURVE}`,
        }}
      >
        <div className="flex shrink-0 items-center px-2">
          <button
            type="button"
            data-preview-close
            aria-label={translateNotificationRow(language, 'notifications.preview.close')}
            onClick={onClose}
            className={disc}
            style={discStyle}
          >
            {discFace(<GlyphSvg glyph={GLYPHS.x} size={13} />)}
          </button>
          {/* LA POIGNÉE — la zone qu'on tire vers le bas, et sa barre qui le dit sans mot. */}
          <div
            data-preview-grabber
            aria-hidden="true"
            className="grid h-11 flex-1 cursor-grab place-items-center"
            style={{ touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={() => {
              dragFrom.current = null;
              setDragging(false);
              setDragY(0);
            }}
          >
            <span className="rounded-full" style={{ width: 40, height: 5, backgroundColor: 'var(--color-on-media-2)' }} />
          </div>
          {/* « Agrandir » vit dans l'en-tête du fil, à la place de la loupe
              (#9031) ; ce gabarit garde la poignée centrée. */}
          <span aria-hidden="true" className="size-11 shrink-0" />
        </div>
        {/*
          LE CORPS — le fil y est monté tel quel. `--safe-top: 0px` : la
          feuille commence sous l'encoche, l'en-tête du fil n'a donc pas à la
          réserver (`pt-safe` en dérive). `tabIndex={-1}` : le focus y entre à
          l'ouverture sans ajouter d'arrêt de tabulation.
        */}
        <div
          ref={body}
          tabIndex={-1}
          className="relative min-h-0 flex-1 overflow-hidden outline-none sm:rounded-b-[22px]"
          style={
            {
              '--safe-top': '0px',
              borderTopLeftRadius: CORNER,
              borderTopRightRadius: CORNER,
              backgroundColor: 'var(--color-ios-surface)',
              boxShadow: '0 -12px 40px -12px var(--color-scrim)',
            } as CSSProperties
          }
        >
          {children}
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
