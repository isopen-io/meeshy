import '@/styles/kit-motion.css';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type TransitionEvent } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { attachmentSrc } from '@/lib/api/media-url';
import { answerWellnessCheck } from '@/lib/inactivity/wellness-answer';
import { translateNotificationRow } from '@/lib/i18n-notification-row-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { notificationAccent } from '@/lib/notifications/categories';
import { bannerActions, bannerAudio } from '@/lib/notifications/content-detail';
import { inAppBannerStore } from '@/lib/notifications/in-app-banner';
import { BANNER_LIFETIME_MS, bannerPresentation, bannerSwipeOutcome, type BannerPresentation } from '@/lib/notifications/in-app-banner-view';
import { previewNotificationConversation } from '@/lib/notifications/open-target';
import type { NotificationRecord } from '@/lib/notifications/record';
import { notificationTarget } from '@/lib/notifications/target';
import { initialsOf } from '@/lib/view/conversation';
import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { useTopModalHost } from '@/lib/view/top-modal-host';
import { markNotificationReadAction } from '@/lib/view/use-notifications';

import { meeshyMotionRecipe } from './kit/meeshy-motion';
import { PeerAvatar } from './peer-avatar';
import { GlyphSvg } from './glyph';
import { GLYPHS } from './glyphs';
import { milestoneGlyph } from './milestone-glyph';
import { preloadConversationPreview } from './conversation-preview-chunks';
import { NotificationTypeGlyphView, notificationBadgeKey } from './notification-category-glyph';
import { CONTENT_GLYPHS, GameMedallion, MilestoneMedallion, TargetLink, type SurfaceProps } from './notification-row';

/**
 * **LA BANNIÈRE IN-APP, EN RELIEF** (#8727, jumelle de `NotificationToastView`
 * iOS, #8723 — directive porteur 2026-09-29 : « un design plus sexy avec du
 * relief »). Une plaque de verre posée sur un voile DENSE (le texte reste
 * lisible sur une photo, correction qu'iOS a payée), bordée d'un reflet en
 * haut qui vire à l'accent du type en bas, détachée de l'écran par deux
 * ombres — une large et douce (la hauteur), une courte teintée (le contact).
 * L'avatar porte la pastille du TYPE, la ligne de titre porte l'heure, et
 * l'aperçu ne paraît qu'UNE fois (`bannerPresentation`).
 *
 * Gestes : toucher ouvre (et marque lue) ; balayer vers le HAUT ferme ; tirer
 * vers le BAS — ou Flèche bas au clavier — ouvre la conversation en APERÇU
 * (#8821, `conversation-preview-sheet.tsx`) ; la croix et Échap ferment au
 * clavier ; survoler ou focaliser suspend le départ.
 * Elle part seule après 7 s. Entrée sur le ressort « travel » du kit, retour
 * du tirage sur « morph », sortie vers le haut sur « rise » ; sous « réduire
 * les animations », des fondus.
 */

const SPRING_BACK = 'transform var(--motion-morph-duration) var(--motion-morph), opacity var(--motion-morph-duration) var(--motion-morph)';
const LEAVE = 'transform var(--motion-rise-duration) var(--motion-rise), opacity var(--motion-rise-duration) var(--motion-rise)';
const LEAVE_FALLBACK_MS = 720;

const CARD_RADIUS = 22;

/** Le pied des gestes et du vocal (#8860) — À LA DEMANDE : une bannière sans geste ne le télécharge pas (`budgets.json` › `notification_toast`). */
const BannerDetailFooter = lazy(() => import('./notification-banner-detail').then((module) => ({ default: module.BannerDetailFooter })));
const THUMB = 30;

const timeFormat = (language: InterfaceLanguage) => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });

function Leading({ notification, banner, accent }: { readonly notification: NotificationRecord; readonly banner: BannerPresentation; readonly accent: string }) {
  if (banner.milestone !== null) return <MilestoneMedallion glyph={milestoneGlyph(banner.milestone)} accent={accent} />;
  if (banner.game) return <GameMedallion accent={accent} />;
  const avatar = notification.actor?.avatar ?? null;
  return (
    <span className="relative shrink-0" style={{ filter: 'drop-shadow(0 2px 4px var(--color-scrim-soft))' }}>
      <PeerAvatar presenceKey={notification.actor?.id} initials={initialsOf(notification.actor?.displayName ?? banner.headline)} color={accent} size={44} {...(avatar === null ? {} : { src: avatar })} />
      <span
        data-banner-type-badge={notificationBadgeKey(notification.type)}
        aria-hidden="true"
        className="absolute grid place-items-center rounded-full text-ios-on-brand"
        style={{
          right: -3,
          bottom: -3,
          width: 20,
          height: 20,
          backgroundImage: `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 78%, var(--color-media-backdrop)))`,
          boxShadow: '0 0 0 2px var(--color-ios-surface)',
        }}
      >
        <NotificationTypeGlyphView type={notification.type} size={10} />
      </span>
    </span>
  );
}

/** La case du contenu visé : sa vignette, ou son icône teintée — la même case, jamais deux dispositions. */
/** La vignette du contenu visé : celle du POST, ou celle d'une VIDÉO envoyée en message (#8860). */
const thumbnailOf = (notification: NotificationRecord): string | undefined =>
  notification.metadata.postThumbnailUrl ?? notification.context.contentDetail?.videoThumbnailUrl;

function ContentTile({ notification, banner, accent }: { readonly notification: NotificationRecord; readonly banner: BannerPresentation; readonly accent: string }) {
  const thumbnail = thumbnailOf(notification);
  if (thumbnail === undefined && banner.content === null) return null;
  const box = { width: THUMB, height: THUMB, borderRadius: 8, flexShrink: 0 } as const;
  if (thumbnail !== undefined) {
    return <img src={attachmentSrc(thumbnail)} alt="" aria-hidden="true" decoding="async" className="object-cover" style={{ ...box, backgroundColor: `color-mix(in srgb, ${accent} 13%, transparent)` }} />;
  }
  return (
    <span aria-hidden="true" className="grid place-items-center" style={{ ...box, color: accent, backgroundColor: `color-mix(in srgb, ${accent} 16%, transparent)` }}>
      <GlyphSvg glyph={CONTENT_GLYPHS[banner.content ?? 'post']} size={14} />
    </span>
  );
}

function useEnterAnimation(key: string) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof element.animate !== 'function') return;
    const reduced = prefersReducedMotion();
    const travel = meeshyMotionRecipe('travel', reduced);
    element.animate(
      reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateY(-110%) scale(0.96)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
      { duration: travel.durationMs, easing: travel.easing },
    );
  }, [key]);
  return ref;
}

export function NotificationBanner({
  notification,
  onDismiss,
  withdrawn = false,
}: {
  readonly notification: NotificationRecord;
  readonly onDismiss: () => void;
  /** Retirée de la vue, encore montée : une réécriture du même id la reprend en place (#19244). */
  readonly withdrawn?: boolean;
}) {
  const language = currentInterfaceLanguage();
  const receivedAt = useMemo(() => new Date(), [notification.id]);
  const banner = useMemo(() => bannerPresentation(notification, { language, now: receivedAt }), [notification, language, receivedAt]);
  const accent = notificationAccent(notification.type);
  const target = notificationTarget(notification);
  const [held, setHeld] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [touching, setTouching] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const dragged = useRef(false);
  const previewArmed = useRef(false);
  const left = useRef(false);
  const card = useEnterAnimation(notification.id);
  const finishLeave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    onDismiss();
  }, [onDismiss]);
  const leave = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(finishLeave, LEAVE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [leaving, finishLeave]);
  const onTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (!leaving || event.target !== event.currentTarget) return;
    if (event.propertyName === 'transform' || event.propertyName === 'opacity') finishLeave();
  };

  useEffect(() => {
    if (held || playing) return;
    const handle = setTimeout(leave, BANNER_LIFETIME_MS);
    return () => clearTimeout(handle);
  }, [held, playing, notification.id, leave]);

  /* UN SEUL ÉCHAP, UNE SEULE COUCHE (#18330) : la bannière est peinte au-dessus de tout, la modale ouverte comprise ;
     elle prend la frappe avant ce qu'elle recouvre et l'arrête là — l'annuler retient aussi la fermeture native d'un
     `<dialog>`. Partie ou retirée de la vue, elle n'en prend plus aucune. */
  const answersEscape = !leaving && !withdrawn;
  useEffect(() => {
    if (!answersEscape) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [answersEscape, leave]);

  /* L'APERÇU (#8821) — tirer vers le bas, ou Flèche bas au clavier, ouvre la
     conversation en aperçu sans quitter l'écran. Sans conversation (un post
     aimé, un badge), rien ne s'annonce : aucun geste ne promet ce qu'il ne
     fait pas. */
  const previewId = notification.context.conversationId;
  const openPreview = () => {
    if (previewId === undefined) return;
    previewNotificationConversation(previewId);
    leave();
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (leaving) return;
    dragFrom.current = event.clientY;
    dragged.current = false;
    previewArmed.current = false;
    setTouching(true);
    if (previewId !== undefined) void preloadConversationPreview();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null) return;
    const delta = event.clientY - dragFrom.current;
    if (Math.abs(delta) > 6 && !dragged.current) {
      dragged.current = true;
      /* Le geste CAPTURE le pointeur dès qu'il glisse : à la souris, la carte
         résiste au tirage et le curseur la quitte — relâché dessous, le
         `pointerup` n'aurait atteint personne. Pas avant : capturé dès l'appui,
         le clic d'un simple toucher viserait la carte, plus le lien. */
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* Un pointeur synthétique n'a pas toujours de capture : le geste reste suivi par la carte. */
      }
    }
    /* Vers le haut la carte suit le doigt ; vers le bas elle résiste — elle
       dit qu'elle s'ouvre, elle ne descend pas. */
    setDragY(delta < 0 ? delta : previewId === undefined ? 0 : Math.min(18, delta * 0.25));
    const arms = previewId !== undefined && bannerSwipeOutcome(delta) === 'preview';
    if (arms && !previewArmed.current) impact('light');
    previewArmed.current = arms;
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    setTouching(false);
    if (from === null) return;
    const outcome = bannerSwipeOutcome(event.clientY - from);
    if (outcome === 'dismiss') {
      leave();
      return;
    }
    setDragY(0);
    if (outcome === 'preview') openPreview();
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' || previewId === undefined) return;
    event.preventDefault();
    openPreview();
  };

  const open = () => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    /* « Tout va bien ? » (#18738) : la toucher, c'est répondre « Je vais bien ». */
    void answerWellnessCheck(notification);
    void markNotificationReadAction(notification.id);
    leave();
  };

  const time = timeFormat(language).format(receivedAt);
  const hasFooter = bannerActions(notification).length > 0 || bannerAudio(notification) !== null;
  const actionDone = () => {
    void markNotificationReadAction(notification.id);
    leave();
  };
  const surface: SurfaceProps = {
    className: `flex w-full items-center gap-3 pt-3 ${hasFooter ? 'pb-2.5' : 'pb-4'} ps-3.5 pe-12 text-start focus-visible:outline-2 focus-visible:-outline-offset-2`,
    style: { outlineColor: 'var(--color-ios-brand)', borderRadius: CARD_RADIUS },
    onClick: open,
    /* Un LIEN se glisse nativement à la souris : Chromium lance son
       glisser-déposer et annule le geste (`pointercancel`) — ni le balayage
       ni le tirage n'aboutissaient jamais au pointeur. */
    draggable: false,
    ...(previewId === undefined
      ? {}
      : { 'aria-keyshortcuts': 'ArrowDown', 'aria-description': translateNotificationRow(language, 'notifications.banner.previewHint') }),
    children: (
      <>
        <Leading notification={notification} banner={banner} accent={accent} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span data-banner-headline className="min-w-0 flex-1 truncate text-secondary font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
              {banner.headline}
            </span>
            <span className="shrink-0 text-chip font-medium tabular-nums" style={{ color: 'var(--color-ios-ink-2)' }}>
              {time}
            </span>
          </span>
          {banner.context === null ? null : (
            <span data-banner-context={banner.context.scope} className="flex min-w-0 items-center gap-1.5 text-chip font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
              <span aria-hidden="true" className="grid shrink-0 place-items-center" style={{ color: accent }}>
                <GlyphSvg glyph={banner.context.scope === 'direct' ? GLYPHS.user : GLYPHS.users} size={12} />
              </span>
              <span className="truncate">{banner.context.text}</span>
            </span>
          )}
          {banner.body === null && banner.content === null && thumbnailOf(notification) === undefined ? null : (
            <span className="flex min-w-0 items-center gap-2">
              <ContentTile notification={notification} banner={banner} accent={accent} />
              {banner.body === null ? null : (
                <span data-banner-body className="line-clamp-2 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                  {banner.body}
                </span>
              )}
            </span>
          )}
        </span>
      </>
    ),
  };

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={translateNotificationRow(language, 'notifications.banner.label')}
      data-in-app-banner={notification.id}
      hidden={withdrawn}
      aria-hidden={withdrawn ? 'true' : undefined}
      className="pointer-events-none fixed inset-x-0 flex justify-center px-2"
      style={{ top: 'calc(env(safe-area-inset-top) + 8px)', zIndex: 1050 }}
    >
      <div
        ref={card}
        data-banner-card
        {...(leaving ? { 'data-banner-leaving': '' } : {})}
        onTransitionEnd={onTransitionEnd}
        className="glass-prominent pointer-events-auto relative w-full"
        style={{
          maxWidth: 440,
          borderRadius: CARD_RADIUS,
          touchAction: 'none',
          transform: leaving ? (prefersReducedMotion() ? undefined : 'translateY(-110%)') : dragY === 0 ? undefined : `translateY(${dragY}px)`,
          opacity: leaving ? 0 : dragY === 0 ? 1 : Math.max(0.35, 1 + dragY / 120),
          transition: leaving ? LEAVE : touching ? 'none' : SPRING_BACK,
          backgroundImage: `linear-gradient(180deg, color-mix(in srgb, ${accent} 10%, transparent), transparent 70%)`,
          boxShadow: `0 16px 36px -10px var(--color-scrim), 0 2px 6px color-mix(in srgb, ${accent} 26%, transparent)`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onKeyDown={onKeyDown}
        onPointerCancel={() => {
          dragFrom.current = null;
          setTouching(false);
          setDragY(0);
        }}
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        {/* Le liseré : un REFLET en haut (la lumière tombe sur l'arête), l'accent du type en bas. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: CARD_RADIUS,
            padding: 1,
            backgroundImage: `linear-gradient(180deg, var(--color-on-media-3), color-mix(in srgb, ${accent} 40%, transparent))`,
            WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)', // harmony-exempt: masque alpha technique, la couleur ne se voit pas
            WebkitMaskComposite: 'xor',
            mask: 'linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)', // harmony-exempt: masque alpha technique, la couleur ne se voit pas
          }}
        />
        {target === null ? (
          <button type="button" {...surface} />
        ) : (
          <TargetLink target={target} {...surface} />
        )}
        {hasFooter ? (
          <Suspense fallback={null}>
            <BannerDetailFooter notification={notification} accent={accent} language={language} onDone={actionDone} onPlayingChange={setPlaying} />
          </Suspense>
        ) : null}
        <button
          type="button"
          data-banner-dismiss
          aria-label={translateNotificationRow(language, 'notifications.banner.dismiss')}
          onClick={() => {
            impact('light');
            leave();
          }}
          className="btn-press absolute top-1 end-1 grid size-11 place-items-center rounded-full focus-visible:outline-2"
          style={{ color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <GlyphSvg glyph={GLYPHS.x} size={14} />
        </button>
        {/* La poignée : dit sans mot que la carte se balaie. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full"
          style={{ left: '50%', transform: 'translateX(-50%)', bottom: 5, width: 36, height: 4, backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-2) 45%, transparent)' }}
        />
      </div>
    </div>
  );
}

/** L'hôte monté par la coquille : la bannière courante, ou rien. */
export function NotificationToastHost() {
  const current = useStore(inAppBannerStore, (state) => state.current);
  const dismiss = useStore(inAppBannerStore, (state) => state.dismiss);
  /* Hors de `#root` : une visionneuse ouverte le rend inerte, et la bannière
     doit rester touchable au-dessus d'elle (comme l'appel, `call-layer.tsx`).
     Et DANS la modale du dessus quand il y en a une (#10539) : sous un
     `<dialog>` modal, `<body>` est inerte et recouvert (`top-modal-host.ts`). */
  const withdrawn = useStore(inAppBannerStore, (state) => state.withdrawn);
  const host = useTopModalHost();
  /* Une bannière retirée reste montée, cachée, sous la MÊME clé : sa réécriture la reprend sans la remonter (#19244). */
  const shown = current ?? withdrawn;
  if (shown === null) return null;
  const banner = <NotificationBanner key={shown.id} notification={shown} onDismiss={dismiss} withdrawn={current === null} />;
  return createPortal(banner, host);
}
