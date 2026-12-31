import '@/styles/chip-motion.css';
import '@/styles/kit-motion.css';
import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';

import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { LiveAnnouncement } from '@/components/live-announcement';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { CategoryGlyphView } from '@/components/notification-category-glyph';
import { NotificationRow } from '@/components/notification-row';
import { PullIndicator } from '@/components/pull-indicator';
import { NOTIFICATIONS_PAGE_SIZE } from '@/lib/api/notifications';
import { translate } from '@/lib/i18n-catalog';
import { translateNotificationRow } from '@/lib/i18n-notification-row-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { loadMoreRootMargin, paginationStateOf, showsAllLoadedHint } from '@/lib/lens/pagination';
import { useOnline } from '@/lib/net/online';
import { NOTIFICATION_CATEGORIES, categoryHue, type NotificationCategory } from '@/lib/notifications/categories';
import { notificationChipCount, notificationEmptyExit } from '@/lib/notifications/list-recipe';
import type { NotificationRecord } from '@/lib/notifications/record';
import { notificationQuickActions, type NotificationQuickAction } from '@/lib/notifications/row-presentation';
import { useSearch } from '@/lib/router';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import { useFocusSuccessor } from '@/lib/view/focus-successor';
import { impact } from '@/lib/view/haptics';
import { useListReorderFlip } from '@/lib/view/list-reorder-flip';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useMinute } from '@/lib/view/use-minute';
import { useNotificationCounts } from '@/lib/view/use-notification-counts';
import { useNotificationQuickActions } from '@/lib/view/use-notification-quick-actions';
import {
  deleteNotificationAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  refreshNotificationsAction,
  useNotifications,
} from '@/lib/view/use-notifications';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { Link } from '@/routes/route-table';

/**
 * **LA CLOCHE** (#6288) — deuxième barreau de l'échelle, miroir de
 * `NotificationListView` (`packages/MeeshySDK/Sources/MeeshyUI/Notifications/
 * NotificationListView.swift`) : en-tête avec retour, titre et « Tout lire » ;
 * rail de onze catégories, dont « Non lues » porte le compte (#25786, miroir de
 * #25399 : une seule place à l'écran) ; liste paginée, tirer pour rafraîchir ;
 * un vide a sa sortie (`list-recipe.ts`). Remplace l'écran d'attente de #6214.
 *
 * **La catégorie vit dans l'ADRESSE** (`?categorie=`), jamais dans un état
 * local : le retour arrière la rend, un lien la partage, et la mémoire de
 * défilement (`useScrollportMemory`) se tient par catégorie. « Toutes » est
 * l'absence du paramètre.
 *
 * **Cache d'abord, à chaque niveau** : une catégorie en cache se peint sans
 * requête visible ; une catégorie jamais ouverte se peint avec les lignes de
 * « Toutes » qui lui appartiennent (`use-notifications.ts`) ; le squelette ne
 * vient que sur un cache vide. Ouvrir une ligne, la marquer lue, la supprimer
 * ou tout lire sont OPTIMISTES (`notifications-actions.ts`) : la pastille du
 * bouton flottant baisse au geste, et revient si la passerelle refuse — l'écran
 * annonce alors l'échec.
 *
 * **Le couloir des disques flottants.** Les deux disques se posent sous
 * l'en-tête et le rail (`floating-corridor.ts`, 126 → 178) ; la première
 * rangée commence SOUS eux au repos, jamais dessous — sinon le disque de
 * gauche couvrirait l'avatar, celui de droite l'heure et le menu de la ligne.
 * `scripts/check-notifications.mjs` le mesure par `elementFromPoint`.
 */

export const NOTIFICATIONS_HEADER_HEIGHT = 64;
export const NOTIFICATIONS_RAIL_HEIGHT = 52;
export const NOTIFICATIONS_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - NOTIFICATIONS_HEADER_HEIGHT - NOTIFICATIONS_RAIL_HEIGHT;

/** La hauteur d'une rangée à deux lignes — l'échelle de la marge du défilement infini. */
const ROW_HEIGHT_ESTIMATE = 84;

const CATEGORY_PARAM = 'categorie';

const ANNOUNCE_MS = 4000;

const EMPTY: readonly NotificationRecord[] = [];

/** L'encre indigo lisible dans les deux schémas — celle du pied de liste
 * (`lens-pagination-footer.tsx`, 6,29:1 en clair) : `--color-ios-brand` nu
 * tombe sous AA pour un texte de cette taille sur fond clair. */
const BRAND_INK = 'text-[color:var(--ios-indigo-400)] light:text-[color:var(--ios-indigo-600)]';


const categoryLabel = (language: InterfaceLanguage, category: NotificationCategory): string =>
  translate(language, `notifications.category.${category}` as const);

function categoryFromSearch(raw: string | null): NotificationCategory {
  return NOTIFICATION_CATEGORIES.find((category) => category === raw) ?? 'all';
}

/** À zéro, il fond sur place avant de quitter l'en-tête (#18330). */
function MarkAllRead({ language, onPress }: { readonly language: InterfaceLanguage; readonly onPress: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useExitMotion(ref, 'lift');
  return (
    <button
      ref={ref}
      type="button"
      data-mark-all-read
      onClick={() => {
        impact('light');
        onPress();
      }}
      className={`btn-press grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${BRAND_INK}`}
      style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
    >
      {translate(language, 'notifications.markAllRead')}
    </button>
  );
}

export function NotificationsHeader({
  language,
  unread,
  onMarkAllRead,
}: {
  readonly language: InterfaceLanguage;
  readonly unread: number;
  readonly onMarkAllRead: () => void;
}) {
  return (
    <header className="relative flex shrink-0 items-center gap-1 px-2" style={{ height: NOTIFICATIONS_HEADER_HEIGHT }}>
      <Link
        to="list"
        aria-label={translate(language, 'pending.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 data-notifications-title tabIndex={-1} className="min-w-0 flex-1 truncate text-body font-semibold outline-none" style={{ color: 'var(--color-ios-ink)' }}>
        {translate(language, 'root.menu.notifications')}
      </h1>
      <ExitPresence scope="mark-all-read">{unread > 0 ? <MarkAllRead key="mark-all-read" language={language} onPress={onMarkAllRead} /> : null}</ExitPresence>
    </header>
  );
}

/**
 * Le rail de iOS (`filterBar`) : une capsule par catégorie, teintée de sa
 * couleur. Divergence ASSUMÉE sur un point : iOS peint le texte de la puce
 * sélectionnée en BLANC sur la teinte pleine — 1,9:1 sur le jaune de « Social »,
 * illisible. Ici le texte reste à l'encre (`--color-ios-ink`), la teinte porte
 * le fond et le filet : le code couleur survit, le contraste aussi.
 */
/** Au repos, trois pastilles : le reste vit derrière « Plus » (règle 6). */
const RAIL_PRIMARY: readonly NotificationCategory[] = ['all', 'unread', 'messages'];
const RAIL_SECONDARY: readonly NotificationCategory[] = NOTIFICATION_CATEGORIES.filter((category) => !RAIL_PRIMARY.includes(category));

function CategoryPill({
  label,
  category,
  pressed,
  dataAttributes,
  ariaLabel,
  expanded,
  withGlyph = true,
  popped,
  bump = 0,
  riseRank,
  count = null,
  onPress,
}: {
  readonly label: string;
  readonly category: NotificationCategory;
  readonly pressed: boolean;
  readonly dataAttributes: Readonly<Record<string, string | true>>;
  readonly ariaLabel?: string;
  readonly expanded?: boolean;
  readonly withGlyph?: boolean;
  readonly popped?: boolean;
  readonly bump?: number;
  readonly riseRank?: number;
  readonly count?: number | null;
  readonly onPress: () => void;
}) {
  const hue = categoryHue(category);
  const rises = riseRank !== undefined;
  return (
    <button
      type="button"
      {...dataAttributes}
      {...(popped === true ? { 'data-popped': '' } : {})}
      {...(expanded === undefined ? { 'aria-pressed': pressed } : { 'aria-expanded': expanded })}
      {...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel })}
      onClick={onPress}
      className={`btn-press chip-pop grid shrink-0 place-items-center rounded-chip focus-visible:outline-2${rises ? ' chip-rise' : ''}`}
      style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)', ...(rises ? ({ '--list-chip-rank': String(riseRank) } as CSSProperties) : {}) }}
    >
      <span
        key={bump}
        {...(bump > 0 ? { 'data-popped': '' } : {})}
        className={`flex items-center gap-1.5 rounded-chip px-2.5 text-caption font-semibold${bump > 0 ? ' chip-pop' : ''}`}
        style={{
          height: 30,
          color: 'var(--color-ios-ink)',
          backgroundColor: `color-mix(in srgb, ${hue} ${pressed ? 24 : 10}%, transparent)`,
          boxShadow: pressed ? `inset 0 0 0 1.5px ${hue}` : 'none',
        }}
      >
        {withGlyph ? (
          <span className="grid place-items-center" style={{ color: 'var(--color-ios-ink-2)' }}>
            <CategoryGlyphView category={category} size={12} />
          </span>
        ) : null}
        {label}
        {count === null ? null : (
          <span data-unread-count aria-hidden="true" className="grid place-items-center">
            <MeeshyBadge content={{ count }} surface="tonal" tint="var(--color-ios-ink)" size={18} />
          </span>
        )}
      </span>
    </button>
  );
}

const unreadCountLabel = (language: InterfaceLanguage, unread: number): string =>
  translate(language, unread === 1 ? 'notifications.unreadCount.one' : 'notifications.unreadCount.other', { count: String(unread) });

export function NotificationCategoryRail({
  language,
  selected,
  unread = 0,
  onSelect,
}: {
  readonly language: InterfaceLanguage;
  readonly selected: NotificationCategory;
  readonly unread?: number;
  readonly onSelect: (category: NotificationCategory) => void;
}) {
  const [open, setOpen] = useState(false);
  const [popped, setPopped] = useState<NotificationCategory | null>(null);
  const [moreBump, setMoreBump] = useState(0);
  const hiddenSelected = RAIL_SECONDARY.includes(selected);
  const moreLabel = translate(language, 'action.more');
  const pill = (category: NotificationCategory, riseRank?: number) => {
    const count = notificationChipCount(category, unread);
    return (
    <CategoryPill
      key={category}
      category={category}
      label={categoryLabel(language, category)}
      pressed={category === selected}
      popped={popped === category}
      count={count}
      {...(count === null ? {} : { ariaLabel: unreadCountLabel(language, count) })}
      {...(riseRank === undefined ? {} : { riseRank })}
      dataAttributes={{ 'data-category': category }}
      onPress={() => {
        impact('light');
        setPopped(category === selected ? null : category);
        onSelect(category);
        setOpen(false);
      }}
    />
    );
  };
  return (
    <div
      role="group"
      aria-label={translate(language, 'notifications.categories')}
      className="scrollbar-none flex shrink-0 items-center gap-1 overflow-x-auto px-3"
      style={{ height: NOTIFICATIONS_RAIL_HEIGHT }}
    >
      {RAIL_PRIMARY.map((category) => pill(category))}
      <CategoryPill
        category={hiddenSelected ? selected : 'all'}
        label={hiddenSelected && !open ? categoryLabel(language, selected) : moreLabel}
        pressed={hiddenSelected && !open}
        expanded={open}
        withGlyph={hiddenSelected && !open}
        dataAttributes={{ 'data-category-more': true }}
        {...(hiddenSelected && !open ? { ariaLabel: translate(language, 'notifications.categories.moreActive', { category: categoryLabel(language, selected) }) } : {})}
        bump={moreBump}
        onPress={() => {
          impact('light');
          setMoreBump((count) => count + 1);
          setOpen(!open);
        }}
      />
      {open ? RAIL_SECONDARY.map((category, rank) => pill(category, rank)) : null}
    </div>
  );
}

function emptyTitle(language: InterfaceLanguage, category: NotificationCategory): string {
  if (category === 'all') return translate(language, 'notifications.empty.all');
  if (category === 'unread') return translate(language, 'notifications.empty.unread');
  return translate(language, 'notifications.empty.category', { category: categoryLabel(language, category) });
}

/** Le vide du kit, teinté de sa catégorie, avec sa sortie (`notificationEmptyExit`). */
export function NotificationsEmpty({
  language,
  category,
  refreshing = false,
  onExit,
}: {
  readonly language: InterfaceLanguage;
  readonly category: NotificationCategory;
  readonly refreshing?: boolean;
  readonly onExit: () => void;
}) {
  const exit = notificationEmptyExit(category);
  return (
    <li data-notifications-empty className="grid flex-1 content-center px-6 py-10">
      <MeeshyStateBlock
        kind="empty"
        title={emptyTitle(language, category)}
        art="glyph"
        glyph={<CategoryGlyphView category={category} size={44} />}
        tint={categoryHue(category)}
        primary={{
          title: translate(language, exit === 'refresh' ? 'notifications.empty.refresh' : 'notifications.empty.showAll'),
          perform: onExit,
          isPending: exit === 'refresh' && refreshing,
          data: { 'data-notifications-empty-exit': exit },
        }}
      />
    </li>
  );
}

/** `status === 'error'` À CACHE VIDE — sur un cache non vide, la liste reste. */
export function NotificationsError({
  language,
  online,
  retrying = false,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly retrying?: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <li data-notifications-error className="grid flex-1 content-center px-6 py-10">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'notifications.error.title' : 'notifications.offline.title')}
        message={translate(language, online ? 'notifications.error.body' : 'notifications.offline.body')}
        primary={{ title: translate(language, 'notifications.retry'), perform: onRetry, isPending: retrying, data: { 'data-notifications-retry': '' } }}
      />
    </li>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4] as const;

/** Le démarrage à froid SEUL — l'annonce « Chargement » vit sur le scrollport. */
export function NotificationsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col">
      {SKELETON_ROWS.map((i) => (
        <div key={i} className="flex items-start gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--color-edge)' }}>
          <MeeshySkeleton shape={{ kind: 'circle', diameter: 44 }} className="shrink-0" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.7, height: 12 }} />
            <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.45, height: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function NotificationsScreen() {
  const language = currentInterfaceLanguage();
  const [search, setSearch] = useSearch();
  const category = categoryFromSearch(search.get(CATEGORY_PARAM));
  const frame = useRef<HTMLUListElement | null>(null);
  useScrollportMemory(frame);
  const keepFocus = useFocusSuccessor(() => document.querySelector<HTMLElement>('[data-notifications-title]'));
  const attachFrame = useCallback(
    (node: HTMLUListElement | null) => {
      frame.current = node;
      keepFocus(node);
    },
    [keepFocus],
  );
  const online = useOnline();
  /* `minute` est la CLÉ qui refait `now` chaque minute (motif `feed.tsx`) :
     l'heure relative des rangées avance sans que rien d'autre ne bouge. */
  const minute = useMinute();
  const now = useMemo(() => new Date(), [minute]);
  const list = useNotifications(category);
  const counts = useNotificationCounts();
  const announcer = useLiveAnnouncer(ANNOUNCE_MS);
  const announce = announcer.announce;

  const notifications = list.data ?? EMPTY;
  const unread = counts.data?.unread ?? notifications.filter((n) => !n.state.isRead).length;
  const loading = list.data === undefined && !list.isError;
  const paginationState = paginationStateOf(list);
  useListReorderFlip(frame, notifications);

  const onSelect = useCallback(
    (next: NotificationCategory) => {
      const kept = [...search.entries()].filter(([name]) => name !== CATEGORY_PARAM);
      setSearch(new URLSearchParams(next === 'all' ? kept : [...kept, [CATEGORY_PARAM, next]]), true);
    },
    [search, setSearch],
  );

  const announceFailure = useCallback(
    (ok: boolean) => {
      if (!ok) announce(translate(language, 'notifications.failure'), 'error');
    },
    [announce, language],
  );
  const onOpen = useCallback((id: string) => void markNotificationReadAction(id).then(announceFailure), [announceFailure]);
  const onDelete = useCallback((id: string) => void deleteNotificationAction(id).then(announceFailure), [announceFailure]);
  const onMarkAllRead = useCallback(() => void markAllNotificationsReadAction().then(announceFailure), [announceFailure]);
  const onRefresh = useCallback(() => refreshNotificationsAction(category), [category]);
  const onEmptyExit = useCallback(
    () => (notificationEmptyExit(category) === 'refresh' ? void onRefresh() : onSelect('all')),
    [category, onRefresh, onSelect],
  );

  /* Les paniers d'amitié ne sont lus que si une ligne propose un geste (#8727). */
  const offersQuickActions = notifications.some((n) => notificationQuickActions(n, { isFriend: false }).length > 0);
  const quick = useNotificationQuickActions({ enabled: offersQuickActions });
  const performQuickAction = quick.perform;
  const byId = useMemo(() => new Map(notifications.map((n) => [n.id, n])), [notifications]);
  const onQuickAction = useCallback(
    (id: string, action: NotificationQuickAction) => {
      const notification = byId.get(id);
      if (notification === undefined) return;
      if (!notification.state.isRead) onOpen(id);
      void performQuickAction(action, notification).then((outcome) => {
        if (outcome === 'offline') announce(translate(language, 'notifications.offline.title'), 'error');
        if (outcome === 'failed') announce(action.kind === 'connect' ? translateNotificationRow(language, 'notifications.quick.failed') : translate(language, 'notifications.failure'), 'error');
      });
    },
    [announce, byId, language, onOpen, performQuickAction],
  );

  const pull = usePullToRefresh({ root: frame, onRefresh, threshold: PULL_THRESHOLD });
  const { observe: observeTail } = useLoadMoreSentinel({
    root: frame,
    rootMargin: loadMoreRootMargin(ROW_HEIGHT_ESTIMATE),
    enabled: paginationState === 'idle' && notifications.length > 0,
    onReach: () => void list.fetchNextPage(),
  });

  const body =
    list.data === undefined && list.isError ? (
      <NotificationsError language={language} online={online} retrying={list.isFetching} onRetry={() => void list.refetch()} />
    ) : loading ? (
      <li>
        <NotificationsSkeleton />
      </li>
    ) : (
      <>
        <ExitPresence scope={category} fallback={<NotificationsEmpty language={language} category={category} refreshing={list.isFetching} onExit={onEmptyExit} />}>
        {notifications.map((notification) => (
          <NotificationRow
            key={notification.id}
            notification={notification}
            language={language}
            now={now}
            onOpen={onOpen}
            onMarkRead={onOpen}
            onDelete={onDelete}
            onQuickAction={onQuickAction}
            {...(notification.actor === null
              ? {}
              : {
                  isFriend: quick.isFriend(notification.actor.id),
                  connectRequested: quick.connectRequested(notification.actor.id),
                  writing: quick.writingId === notification.actor.id,
                })}
          />
        ))}
        </ExitPresence>
        {notifications.length === 0 ? null : (
          <LensPaginationFooter
            state={paginationState}
            showsAllLoadedHint={showsAllLoadedHint(notifications.length, NOTIFICATIONS_PAGE_SIZE)}
            exhaustedLabel={translate(language, 'notifications.allLoaded')}
            onRetry={() => void list.fetchNextPage()}
            sentinelRef={observeTail}
          />
        )}
      </>
    );

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <NotificationsHeader language={language} unread={unread} onMarkAllRead={onMarkAllRead} />
      <NotificationCategoryRail language={language} selected={category} unread={unread} onSelect={onSelect} />
      <PullIndicator phase={pull.phase} offsetPx={pull.offsetPx} reducedMotion={pull.reducedMotion} />
      <ul
        ref={attachFrame}
        id="contenu"
        data-notifications-category={category}
        className="scrollbar-none overscroll-contain flex flex-1 flex-col overflow-y-auto pb-safe"
        style={pullTransform(pull.phase, pull.offsetPx)}
        {...(loading ? { 'aria-busy': true, 'aria-label': translate(language, 'notifications.loading') } : {})}
      >
        <li aria-hidden="true" className="shrink-0" style={{ height: NOTIFICATIONS_TOP_RESERVE }} />
        {body}
      </ul>
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="notifications" />
    </main>
  );
}
