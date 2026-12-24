import '@/styles/kit-anchored-sheet.css';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';

import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import {
  MEESHY_ANCHORED_SHEET,
  meeshySheetChrome,
  meeshySheetDetents,
  meeshySheetDragOffset,
  meeshySheetHandleOpacity,
  meeshySheetInitialDetent,
  meeshySheetIsExpanded,
  meeshySheetPredictedEnd,
  meeshySheetSettle,
  type MeeshyAnchoredSheetHeight,
  type MeeshyAnchoredSheetOutside,
  type MeeshyAnchoredSheetSurface,
} from './meeshy-anchored-sheet-metrics';
import { MeeshyGlassButton } from './meeshy-glass-button';

export * from './meeshy-anchored-sheet-metrics';

/** La variable que l'hôte lit pour réduire son contenu au-dessus de la feuille. */
export const MEESHY_SHEET_FOOTPRINT_VAR = '--kit-sheet-footprint';

type SheetName = { readonly title: string; readonly accessibilityLabel?: string | undefined } | { readonly title?: undefined; readonly accessibilityLabel: string };

type SheetLook = {
  readonly height?: MeeshyAnchoredSheetHeight | undefined;
  readonly maximumFraction?: number | undefined;
  readonly surface?: MeeshyAnchoredSheetSurface | undefined;
  readonly showsHandle?: boolean | undefined;
  readonly isDragDismissEnabled?: boolean | undefined;
  /** Le nom du ✕ ; absent, la feuille n'en porte pas. */
  readonly closeLabel?: string | undefined;
  /** Au bord de fin de l'en-tête, à la place du ✕. */
  readonly trailing?: ReactNode;
  readonly outside?: MeeshyAnchoredSheetOutside | undefined;
  readonly scrim?: boolean | undefined;
  readonly children?: ReactNode;
};

export type MeeshyAnchoredSheetProps = SheetName &
  SheetLook & {
    /** Le chemin unique de ✕, du glissé, du toucher hors feuille, d'Échap et du retour. */
    readonly onDismiss: () => void;
    readonly open?: boolean | undefined;
    readonly maxWidth?: number | undefined;
    readonly restoreFocusTo?: HTMLElement | (() => HTMLElement | null) | null | undefined;
    readonly backEntry?: boolean | undefined;
    readonly footprintHost?: RefObject<HTMLElement | null> | undefined;
    readonly onFootprintChange?: ((px: number) => void) | undefined;
    readonly data?: Readonly<Record<`data-${string}`, string>> | undefined;
  };

type GripHandlers = {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
};

export type MeeshyAnchoredSheetFaceProps = SheetName &
  SheetLook & {
    readonly titleId?: string | undefined;
    /** L'indice du cran courant, dans la liste ordonnée. */
    readonly detent?: number | undefined;
    readonly onDetentChange?: ((index: number) => void) | undefined;
    readonly onClose?: (() => void) | undefined;
    readonly grip?: GripHandlers | undefined;
  };

const px = (value: number): string => `${value}px`;

const detentsOf = (height: MeeshyAnchoredSheetHeight): readonly number[] => (typeof height === 'object' && 'detents' in height ? [...height.detents].sort((a, b) => a - b) : []);

const partOf = (height: MeeshyAnchoredSheetHeight): number | null => {
  if (height === 'content') return null;
  return 'fraction' in height ? height.fraction : Math.max(0, ...height.detents);
};

const CLOSE_GLYPH = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M3 3l10 10M13 3L3 13" />
  </svg>
);

const FaceHandle = ({ label, detent, count, onDetentChange }: { readonly label: string | null; readonly detent: number; readonly count: number; readonly onDetentChange: ((index: number) => void) | undefined }) => {
  const bar = <span className="kit-sheet__bar" />;
  if (label === null) {
    return (
      <div className="kit-sheet__handle" data-kit-sheet-handle="" aria-hidden="true">
        {bar}
      </div>
    );
  }
  const expanded = meeshySheetIsExpanded(detent, count);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    onDetentChange?.(Math.max(0, Math.min(count - 1, detent + step)));
  };
  return (
    <button type="button" className="kit-sheet__handle" data-kit-sheet-handle="" aria-label={label} aria-expanded={expanded} onClick={() => onDetentChange?.(expanded ? 0 : detent + 1)} onKeyDown={onKeyDown}>
      {bar}
    </button>
  );
};

/** La feuille sans sa fenêtre : ce que le `<dialog>` porte, et ce que le catalogue montre en tuile. */
export function MeeshyAnchoredSheetFace({
  title,
  titleId,
  height = 'content',
  maximumFraction = MEESHY_ANCHORED_SHEET.tall,
  surface = 'theme',
  showsHandle = true,
  isDragDismissEnabled = true,
  closeLabel,
  trailing,
  outside = 'dismisses',
  scrim = false,
  detent = 0,
  onDetentChange,
  onClose,
  grip,
  children,
}: MeeshyAnchoredSheetFaceProps) {
  const detents = detentsOf(height);
  const part = partOf(height);
  const hasTrailing = trailing !== undefined && trailing !== null && trailing !== false;
  const chrome = meeshySheetChrome({
    title: title !== undefined,
    trailing: hasTrailing,
    closeLabel: closeLabel !== undefined,
    showsHandle,
    drag: isDragDismissEnabled,
    detents: detents.length > 1,
    outside,
    scrim,
  });
  const measure = MEESHY_ANCHORED_SHEET;
  const style = {
    '--kit-sheet-maximum': maximumFraction,
    '--kit-sheet-reserved': px(measure.reservedAbove),
    ...(part === null ? {} : { '--kit-sheet-part': part }),
    '--kit-sheet-handle-width': px(measure.handle.width),
    '--kit-sheet-handle-height': px(measure.handle.height),
    '--kit-sheet-handle-opacity': meeshySheetHandleOpacity(surface),
    '--kit-sheet-shadow-y': px(measure.shadow.y),
    '--kit-sheet-shadow-blur': px(measure.shadow.radius * 2),
    '--kit-sheet-shadow-opacity': measure.shadow.opacity,
    '--kit-sheet-header': px(measure.headerMinHeight),
    '--kit-sheet-bottom': px(measure.bottomMargin),
  } as CSSProperties;
  const draggable = isDragDismissEnabled && (chrome.handle || chrome.header);
  return (
    <div className="kit-sheet__face" data-kit-sheet-face="" data-surface={surface} {...(part === null ? {} : { 'data-sized': '' })} style={style}>
      {chrome.handle || chrome.header ? (
        <div className="kit-sheet__grip" data-kit-sheet-grip="" {...(draggable ? { 'data-draggable': '', ...grip } : {})}>
          {chrome.handle ? (
            <FaceHandle label={chrome.adjustable && typeof height === 'object' && 'detents' in height ? height.handleLabel : null} detent={detent} count={detents.length} onDetentChange={onDetentChange} />
          ) : null}
          {chrome.header ? (
            <div className="kit-sheet__header" data-kit-sheet-header="">
              {title === undefined ? (
                <span style={{ flex: 1 }} />
              ) : (
                <h2 id={titleId} className="kit-sheet__title">
                  {title}
                </h2>
              )}
              {trailing}
              {chrome.close && closeLabel !== undefined ? (
                <MeeshyGlassButton label={closeLabel} glyph={CLOSE_GLYPH} kind="soft" size={36} tone={surface === 'dark' ? 'deep' : 'theme'} onPress={() => onClose?.()} data={{ 'data-kit-sheet-close': '' }} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="kit-sheet__body" data-kit-sheet-body="">
        {children}
      </div>
    </div>
  );
}

/**
 * LA FEUILLE ANCRÉE (K15) — opaque, en bas de l'écran, au-dessus du clavier ; elle PUBLIE sa place au
 * repos pour que l'hôte réduise son contenu au-dessus d'elle. `dismisses` : une modale native (le
 * navigateur tient le focus, Échap et l'inertie du reste). `passesThrough` : un panneau vivant.
 */
export function MeeshyAnchoredSheet({ open = true, ...props }: MeeshyAnchoredSheetProps) {
  return open ? <OpenSheet {...props} /> : null;
}

const DRAG_SLOP = 6;

type Drag = { readonly pointer: number; readonly startY: number; readonly lastY: number; readonly lastAt: number; readonly velocity: number; readonly isMoving: boolean };

const availableHeight = (): number => window.visualViewport?.height ?? window.innerHeight;

function OpenSheet({ onDismiss, maxWidth, restoreFocusTo, backEntry = true, footprintHost, onFootprintChange, data, ...look }: Omit<MeeshyAnchoredSheetProps, 'open'>) {
  const { height = 'content', maximumFraction = MEESHY_ANCHORED_SHEET.tall, outside = 'dismisses', scrim = false, title, accessibilityLabel } = look;
  const name: SheetName = title === undefined ? { accessibilityLabel: accessibilityLabel ?? '' } : { title };
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isModal = outside === 'dismisses';
  const detents = detentsOf(height);
  const [detent, setDetent] = useState(() => (typeof height === 'object' && 'detents' in height ? meeshySheetInitialDetent(height.detents, height.initial) : 0));
  const drag = useRef<Drag | null>(null);
  const gone = useRef(false);
  const restore = useRef(restoreFocusTo ?? null);
  const pressedOutside = useRef(false);
  const { leave } = useDialogExit(ref, { kind: 'bottom' });

  const dismissed = useRef(onDismiss);
  useEffect(() => {
    dismissed.current = onDismiss;
  });
  const dismiss = useCallback(() => {
    if (gone.current) return;
    gone.current = true;
    dismissed.current();
  }, []);
  useBackDismiss(dismiss, { history: backEntry, escape: !isModal });

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    gone.current = false;
    if (!dialog.open) {
      if (isModal) dialog.showModal();
      else dialog.show();
    }
    return () => {
      gone.current = true;
      if (dialog.open) dialog.close();
    };
  }, [isModal]);
  /* Le navigateur rend déjà le focus à ce qui a ouvert la feuille ; l'hôte n'en désigne un autre que si ce bouton est parti. */
  useEffect(
    () => () => {
      const target = typeof restore.current === 'function' ? restore.current() : restore.current;
      target?.focus();
    },
    [],
  );

  const restsNow = (): readonly number[] => {
    const rests = meeshySheetDetents(detents, availableHeight(), maximumFraction);
    return rests.length > 0 ? rests : [ref.current?.offsetHeight ?? 0];
  };
  const drop = detents.length > 1 ? `calc(${cssRest(detents[detents.length - 1] ?? 0, maximumFraction)} - ${cssRest(detents[detent] ?? 0, maximumFraction)})` : '0px';

  /* La place se publie au repos : à l'ouverture, au changement de cran, de contenu ou de fenêtre — jamais sous le doigt. */
  const publish = useRef(onFootprintChange);
  useEffect(() => {
    publish.current = onFootprintChange;
  });
  const published = useRef(0);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    const send = (measured: number) => {
      const next = Math.round(measured);
      if (next > 0) footprintHost?.current?.style.setProperty(MEESHY_SHEET_FOOTPRINT_VAR, px(next));
      if (published.current === next) return;
      published.current = next;
      publish.current?.(next);
    };
    const measure = () => send(detents.length > 1 ? (meeshySheetDetents(detents, availableHeight(), maximumFraction)[detent] ?? 0) : dialog.offsetHeight);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(dialog);
    return () => observer?.disconnect();
  }, [detent, detents.join(), maximumFraction, footprintHost]);
  useLayoutEffect(
    () => () => {
      if (published.current === 0) return;
      published.current = 0;
      footprintHost?.current?.style.removeProperty(MEESHY_SHEET_FOOTPRINT_VAR);
      publish.current?.(0);
    },
    [footprintHost],
  );

  const settleTo = (dialog: HTMLDialogElement) => {
    dialog.removeAttribute('data-dragging');
    dialog.style.removeProperty('translate');
  };

  const grip: GripHandlers = {
    onPointerDown: (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      drag.current = { pointer: event.pointerId, startY: event.clientY, lastY: event.clientY, lastAt: event.timeStamp, velocity: 0, isMoving: false };
    },
    onPointerMove: (event) => {
      const current = drag.current;
      const dialog = ref.current;
      if (current === null || dialog === null || current.pointer !== event.pointerId) return;
      const travel = event.clientY - current.startY;
      if (!current.isMoving && Math.abs(travel) < DRAG_SLOP) return;
      if (!current.isMoving) {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dialog.setAttribute('data-dragging', '');
      }
      const elapsed = event.timeStamp - current.lastAt;
      const velocity = elapsed > 0 ? ((event.clientY - current.lastY) / elapsed) * 1000 : current.velocity;
      drag.current = { ...current, lastY: event.clientY, lastAt: event.timeStamp, velocity, isMoving: true };
      const rests = restsNow();
      const room = (rests[rests.length - 1] ?? 0) - (rests[detent] ?? rests[0] ?? 0);
      dialog.style.setProperty('translate', `0 ${meeshySheetDragOffset(travel, room)}px`);
    },
    onPointerUp: (event) => {
      const current = drag.current;
      const dialog = ref.current;
      drag.current = null;
      if (current === null || dialog === null || !current.isMoving) return;
      const translation = event.clientY - current.startY;
      /* Un doigt posé immobile avant de se lever n'a plus de vitesse. */
      const velocity = event.timeStamp - current.lastAt > 100 ? 0 : current.velocity;
      const settlement = meeshySheetSettle({ translation, predictedEnd: meeshySheetPredictedEnd(translation, velocity), index: detent, rests: restsNow() });
      if (settlement.kind === 'dismiss') {
        leave();
        return;
      }
      settleTo(dialog);
      setDetent(settlement.index);
    },
    onPointerCancel: () => {
      drag.current = null;
      if (ref.current !== null) settleTo(ref.current);
    },
  };

  const onBackdropDown = (event: PointerEvent<HTMLDialogElement>) => {
    pressedOutside.current = event.target === event.currentTarget;
  };
  /* L'appui ET le relâcher hors de la feuille : une sélection de texte qui finit sur le voile ne ferme rien. */
  const onBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (isModal && pressedOutside.current && event.target === event.currentTarget) leave();
    pressedOutside.current = false;
  };

  return (
    <dialog
      ref={ref}
      className="kit-sheet"
      data-kit-sheet=""
      {...(scrim && isModal ? { 'data-scrim': '' } : {})}
      {...(title === undefined ? { 'aria-label': accessibilityLabel } : { 'aria-labelledby': titleId })}
      {...data}
      onClose={dismiss}
      onPointerDown={onBackdropDown}
      onClick={onBackdropClick}
      style={
        {
          ...DIALOG_MOTION_STYLE,
          '--kit-sheet-ms': `${MEESHY_ANCHORED_SHEET.durationMs}ms`,
          '--kit-sheet-drop': drop,
          ...(maxWidth === undefined ? {} : { '--kit-sheet-max-width': `${maxWidth}px` }),
        } as CSSProperties
      }
    >
      <MeeshyAnchoredSheetFace {...look} {...name} titleId={titleId} detent={detent} onDetentChange={setDetent} onClose={leave} grip={grip} />
    </dialog>
  );
}

const ROOM = '(100dvh - var(--keyboard-inset, 0px))';

/** Le miroir CSS de la hauteur d'un cran : la fenêtre change, la feuille suit sans rendu. */
const cssRest = (part: number, maximumFraction: number): string =>
  `max(0px, min(${ROOM} * ${part}, ${ROOM} * ${maximumFraction}, ${ROOM} - ${MEESHY_ANCHORED_SHEET.reservedAbove}px))`;
