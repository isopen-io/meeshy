import '@/styles/kit-motion.css';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type TransitionEvent as ReactTransitionEvent } from 'react';

import { impact } from '@/lib/view/haptics';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { NOTIFICATIONS_GLYPHS } from '@/components/glyphs-notifications';
import {
  NOTIFICATION_SWIPE_OPEN_WIDTH,
  notificationSwipeCommits,
  notificationSwipeOffset,
  notificationSwipeProgress,
  notificationTwoActionOffset,
  notificationTwoActionRelease,
  readingDelta,
} from '@/lib/view/notification-swipe';
import { SWIPE_ACTION_ZONE } from '@/lib/view/swipe';

/**
 * **LA RANGÉE DE LA CLOCHE QU'ON GLISSE POUR LA VIDER** (#8960) — miroir du
 * glissement vers la gauche de la cloche iOS (#8958) : la rangée suit le doigt
 * vers la FIN de la ligne, une corbeille grandit dans l'espace libéré, et
 * relâcher au-delà du seuil (66 px) supprime la notification. En deçà, le
 * geste s'annule et la rangée revient au repos.
 *
 * **LE DÉFILEMENT GARDE LA MAIN** — `touch-action: pan-y`, et la loi pure
 * (`lib/view/notification-swipe.ts`) n'engage le glissé que s'il est trois
 * fois plus horizontal que vertical, au-delà de 22 px.
 *
 * **LE TOUCHER SEUL** — la souris et le clavier ont le menu de la rangée
 * (`notification-row-menu.tsx`), qui appelle le MÊME rappel.
 *
 * Un glissé qui a engagé la rangée AVALE le clic qui le suit : lâcher le doigt
 * sur la rangée ne doit pas l'ouvrir.
 *
 * **UNE SUPPRESSION, UN SEUL RENDU** (#21983) — l'enfant peut être une
 * fonction qui reçoit `leave` : « Supprimer » du menu fait partir la rangée
 * par la MÊME sortie que le glissé, puis supprime à la fin. Un appui posé dans
 * les gestes rapides (`data-notification-quick-actions`) ne démarre pas le
 * glissé.
 */

type Start = { readonly id: number; readonly x: number; readonly y: number; readonly direction: 'ltr' | 'rtl' };

const directionOf = (element: Element): 'ltr' | 'rtl' => {
  const view = element.ownerDocument.defaultView;
  if (view?.getComputedStyle(element).direction === 'rtl') return 'rtl';
  return element.closest('[dir="rtl"]') === null ? 'ltr' : 'rtl';
};

const reducedMotion = (): boolean =>
  typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SWALLOW_CLICK_MS = 400;

const SPRING_BACK = 'transform var(--motion-morph-duration) var(--motion-morph)';

const LEAVE_FALLBACK_MS = 720;

/** Supprimée, la rangée reste hors champ pendant que la liste la replie (`ExitPresence`) ; encore là après ce délai, l'hôte l'a gardée (suppression refusée) : elle revient. */
const HOST_KEPT_MS = REORDER_FLIP_DURATION_MS * 2 + 80;

const LEAVE = 'transform var(--motion-rise-duration) var(--motion-rise), opacity var(--motion-rise-duration) var(--motion-rise)';

export type SwipeMarkRead = { readonly label: string; readonly deleteLabel: string; readonly onMarkRead: () => void };

const ACTIONS_SELECTOR = '[data-notification-swipe-actions]';

const withinActions = (target: EventTarget | null): boolean => target instanceof Element && target.closest(ACTIONS_SELECTOR) !== null;

export function NotificationSwipe({
  onDelete,
  markRead,
  background,
  children,
}: {
  readonly onDelete: () => void;
  readonly markRead?: SwipeMarkRead | undefined;
  /** Le fond OPAQUE de la rangée pendant le glissé — il couvre la corbeille ; au repos, la rangée garde le sien. */
  readonly background: string;
  readonly children: ReactNode | ((leave: () => void) => ReactNode);
}) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [sign, setSign] = useState<1 | -1>(1);
  const [leaving, setLeaving] = useState(false);
  const [handedOver, setHandedOver] = useState(false);
  const [open, setOpen] = useState(false);
  const start = useRef<Start | null>(null);
  const engaged = useRef(false);
  const crossed = useRef(false);
  const current = useRef(0);
  const swallowClickUntil = useRef(0);
  const surface = useRef<HTMLDivElement | null>(null);

  const reset = useCallback(() => {
    start.current = null;
    engaged.current = false;
    crossed.current = false;
    current.current = 0;
    setDragging(false);
    setOpen(false);
    setOffset(0);
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (leaving || event.pointerType === 'mouse' || !event.isPrimary || withinActions(event.target)) return;
      if (event.target instanceof Element && event.target.closest('[data-notification-quick-actions]') !== null) return;
      if (open) {
        swallowClickUntil.current = Date.now() + SWALLOW_CLICK_MS;
        reset();
        return;
      }
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, direction: directionOf(event.currentTarget) };
    },
    [leaving, open, reset],
  );

  const twoActions = markRead !== undefined;
  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = start.current;
    if (origin === null || origin.id !== event.pointerId) return;
    const dx = readingDelta(event.clientX - origin.x, origin.direction);
    const dy = event.clientY - origin.y;
    const next = twoActions ? notificationTwoActionOffset(dx, dy) : notificationSwipeOffset(dx, dy);
    if (next === null) return;
    if (!engaged.current) {
      engaged.current = true;
      setDragging(true);
      setSign(origin.direction === 'rtl' ? -1 : 1);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    current.current = next;
    setOffset(next);
    const armed = twoActions ? notificationTwoActionRelease(next) === 'delete' : notificationSwipeCommits(next);
    if (armed && !crossed.current) impact('light');
    crossed.current = armed;
  }, [twoActions]);

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const origin = start.current;
      if (origin === null || origin.id !== event.pointerId) return;
      if (engaged.current) swallowClickUntil.current = Date.now() + SWALLOW_CLICK_MS;
      const outcome = !engaged.current
        ? 'close'
        : twoActions
          ? notificationTwoActionRelease(current.current)
          : notificationSwipeCommits(current.current)
            ? 'delete'
            : 'close';
      if (outcome === 'close') {
        reset();
        return;
      }
      start.current = null;
      engaged.current = false;
      setDragging(false);
      if (outcome === 'open') {
        current.current = -NOTIFICATION_SWIPE_OPEN_WIDTH;
        setOpen(true);
        setOffset(-NOTIFICATION_SWIPE_OPEN_WIDTH);
        return;
      }
      impact('medium');
      if (reducedMotion()) {
        reset();
        onDelete();
        return;
      }
      setLeaving(true);
    },
    [onDelete, reset, twoActions],
  );

  const markReadNow = useCallback(() => {
    impact('light');
    markRead?.onMarkRead();
    reset();
  }, [markRead, reset]);

  const leave = useCallback(() => {
    if (leaving) return;
    if (reducedMotion()) {
      onDelete();
      return;
    }
    const element = surface.current;
    setSign(element !== null && directionOf(element) === 'rtl' ? -1 : 1);
    setLeaving(true);
  }, [leaving, onDelete]);

  const finish = useCallback(() => {
    onDelete();
    setHandedOver(true);
  }, [onDelete]);

  useEffect(() => {
    if (!leaving || handedOver) return undefined;
    const timer = setTimeout(finish, LEAVE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [leaving, handedOver, finish]);

  useEffect(() => {
    if (!handedOver) return undefined;
    const timer = setTimeout(() => {
      setHandedOver(false);
      setLeaving(false);
      reset();
    }, HOST_KEPT_MS);
    return () => clearTimeout(timer);
  }, [handedOver, reset]);

  const onTransitionEnd = useCallback(
    (event: ReactTransitionEvent<HTMLDivElement>) => {
      if (!leaving || handedOver || event.target !== event.currentTarget || event.propertyName !== 'transform') return;
      finish();
    },
    [leaving, handedOver, finish],
  );

  const onClickCapture = useCallback((event: { readonly target: EventTarget | null; preventDefault: () => void; stopPropagation: () => void }) => {
    if (withinActions(event.target) || Date.now() > swallowClickUntil.current) return;
    swallowClickUntil.current = 0;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const revealed = offset !== 0;
  const armed = markRead === undefined ? notificationSwipeCommits(offset) : notificationTwoActionRelease(offset) === 'delete';
  return (
    <div
      ref={surface}
      data-notification-swipe
      {...(dragging ? { 'data-notification-swipe-active': '' } : {})}
      className="relative"
      /* Le rognage ne vit que PENDANT le glissé : au repos, le menu de la
         rangée doit pouvoir déborder. */
      style={{ touchAction: 'pan-y', ...(offset === 0 ? {} : { overflowX: 'clip' as const }) }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={leaving ? undefined : reset}
      onClickCapture={onClickCapture}
    >
      {revealed && markRead !== undefined && !armed && !leaving ? (
        <span data-notification-swipe-actions className="absolute inset-y-0 flex" style={{ insetInlineEnd: 0, pointerEvents: open ? 'auto' : 'none' }}>
          <button
            type="button"
            aria-label={markRead.label}
            data-notification-swipe-action="markRead"
            tabIndex={open ? 0 : -1}
            onClick={markReadNow}
            className="btn-press grid place-items-center text-ios-on-brand focus-visible:outline-2 focus-visible:-outline-offset-4"
            style={{ inlineSize: SWIPE_ACTION_ZONE, backgroundColor: 'var(--color-ios-brand)', outlineColor: 'var(--color-on-state)' }}
          >
            <GlyphSvg glyph={GLYPHS.envelopeOpen} size={20} />
          </button>
          <button
            type="button"
            aria-label={markRead.deleteLabel}
            data-notification-swipe-action="delete"
            tabIndex={open ? 0 : -1}
            onClick={leave}
            className="btn-press grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4"
            style={{ inlineSize: SWIPE_ACTION_ZONE, color: 'var(--color-on-state)', backgroundColor: 'var(--color-error)', outlineColor: 'var(--color-on-state)' }}
          >
            <GlyphSvg glyph={NOTIFICATIONS_GLYPHS.trash} size={20} />
          </button>
        </span>
      ) : revealed && (markRead === undefined || armed) ? (
        <span
          aria-hidden
          data-notification-swipe-indicator={armed ? 'armed' : 'tracking'}
          className="pointer-events-none absolute inset-y-0 grid items-center justify-items-end pe-6"
          style={{
            insetInlineEnd: 0,
            inlineSize: '100%',
            color: 'var(--color-on-state)',
            backgroundColor: 'var(--color-error)',
            opacity: armed ? 1 : 0.55 * notificationSwipeProgress(offset) + 0.35,
          }}
        >
          <span style={{ transform: `scale(${0.6 + 0.4 * notificationSwipeProgress(offset)})` }}>
            <GlyphSvg glyph={NOTIFICATIONS_GLYPHS.trash} size={18} />
          </span>
        </span>
      ) : null}
      <div
        data-notification-swipe-content
        {...(leaving ? { 'data-notification-swipe-leaving': '' } : {})}
        onTransitionEnd={onTransitionEnd}
        style={{
          /* Le décalage est dans le SENS DE LECTURE : en RTL, la rangée part
             vers la droite, sous le doigt. */
          transform: leaving ? `translateX(calc(${-sign} * 100%))` : offset === 0 ? undefined : `translateX(${offset * sign}px)`,
          ...(offset === 0 ? {} : { background }),
          ...(leaving ? { opacity: 0 } : {}),
          transition: dragging ? 'none' : leaving ? LEAVE : SPRING_BACK,
        }}
      >
        {typeof children === 'function' ? children(leave) : children}
      </div>
    </div>
  );
}
