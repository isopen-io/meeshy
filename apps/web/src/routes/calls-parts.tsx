import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import '@/styles/call-dial.css';
import { memo, useRef, useState } from 'react';

import { CallDialButton } from '@/components/call-dial-button';
import { PeerAvatar } from '@/components/peer-avatar';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS, type CallsGlyphName } from '@/components/glyphs-calls';
import { CALL_HISTORY_FILTERS, type CallDirection, type CallHistoryFilter, type CallRecord } from '@/lib/api/calls';
import { callActions } from '@/lib/calls/call-actions';
import { playCallRowExit } from '@/lib/calls/call-row-exit';
import { callAvatarOf, callDisplayNameOf, callDurationLabel, callParticipantNames } from '@/lib/calls/view';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { shortRelativeTime } from '@/lib/relative-time';
import { initialsOf } from '@/lib/view/conversation';
import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';
import { Link } from '@/routes/route-table';

/**
 * **LES PIÈCES DU JOURNAL D'APPELS** (#6362) — miroir de `CallsTab.swift`
 * (filtre, liste, état vide) et de `CallJournalRow` (avatar, nom rouge d'un
 * manqué, glyphe de direction, vidéo, heure relative, durée).
 *
 * Chaque pièce est PURE (primitives en props, aucun magasin global) :
 * `routes/calls.test.tsx` les rend sans DOM ni TanStack Query, et l'écran ne
 * fait que les composer.
 *
 * **Divergence assumée : la direction se LIT, elle ne se devine pas à la
 * couleur.** iOS rend reçu et manqué avec le même glyphe (`arrow.down.left`),
 * le manqué seulement en rouge, et ne nomme la direction qu'au lecteur d'écran.
 * Ici chaque ligne porte un glyphe PROPRE à sa direction (le manqué a le sien,
 * `phone-x`) ET son libellé visible (« Manqué », « Reçu », « Émis ») — WCAG
 * 1.4.1 : une information ne passe jamais par la couleur seule.
 */

export const CALLS_HEADER_HEIGHT = 64;
export const CALLS_RAIL_HEIGHT = 52;
/** Au repos, la première ligne commence sous les disques flottants (`floating-corridor.ts`). */
export const CALLS_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - CALLS_HEADER_HEIGHT - CALLS_RAIL_HEIGHT;
/** Une ligne à deux lignes de texte et avatar de 44 — l'échelle de la marge du défilement infini. */
export const CALL_ROW_HEIGHT = 68;

const INK = 'var(--color-ios-ink)';
const INK_2 = 'var(--color-ios-ink-2)';
const MISSED_INK = 'var(--color-error)';
const BRAND = 'var(--color-ios-brand)';
/** L'encre indigo lisible dans les deux schémas — celle de la cloche (`notifications.tsx`). */
const BRAND_INK = 'text-[color:var(--ios-indigo-400)] light:text-[color:var(--ios-indigo-600)]';
const EDGE = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';

const DIRECTION_GLYPHS: Readonly<Record<CallDirection, CallsGlyphName>> = {
  incoming: 'arrowDownLeft',
  outgoing: 'arrowUpRight',
  missed: 'phoneX',
};

function CallGlyph({ name, size }: { readonly name: CallsGlyphName; readonly size: number }) {
  return <GlyphSvg glyph={CALLS_GLYPHS[name]} size={size} />;
}

/** « Modifier » / « OK » (#8066) — absent quand il n'y a rien à modifier. */
export type CallsEditToggle = { readonly editing: boolean; readonly onToggle: () => void };

export function CallsHeader({ language, edit }: { readonly language: InterfaceLanguage; readonly edit?: CallsEditToggle }) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: CALLS_HEADER_HEIGHT }}>
      <Link
        to="list"
        aria-label={translate(language, 'pending.back')}
        data-calls-back
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'root.menu.calls')}
      </h1>
      {edit === undefined ? null : (
        <button
          type="button"
          data-calls-edit
          aria-pressed={edit.editing}
          onClick={() => {
            impact('light');
            edit.onToggle();
          }}
          className="call-press grid shrink-0 place-items-center rounded-chip px-3 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ minHeight: 44, color: BRAND, outlineColor: BRAND }}
        >
          {translate(language, edit.editing ? 'calls.editDone' : 'calls.edit')}
        </button>
      )}
      {/* LE PAVÉ (#6454) — le troisième onglet de `ContactsHubView` d'iOS,
          servi en écran frère : un disque au bout de l'en-tête, comme les
          actions de chrome des autres écrans. */}
      <Link
        to="callKeypad"
        aria-label={translate(language, 'keypad.open')}
        data-calls-keypad
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        <ChromeActionDisc>
          <GlyphSvg glyph={CALLS_GLYPHS.dotsNine} size={15} />
        </ChromeActionDisc>
      </Link>
    </header>
  );
}

/**
 * Les trois capsules de `CallsTab.filterChips` : pleine quand choisie, cerclée
 * sinon. La capsule pleine est l'indigo 600 et non le 500 d'iOS : un texte blanc
 * sur l'indigo 500 descend à 4,47:1, sous AA.
 */
export type CallsSearch = { readonly value: string; readonly onChange: (value: string) => void };
/** « Vidéo » (#8203) — la troisième capsule d'iOS ; indépendante, elle se combine à « Tous » comme à « Manqués ». */
export type CallsVideoToggle = { readonly pressed: boolean; readonly onToggle: () => void };

function FilterCapsule({ pressed, label }: { readonly pressed: boolean; readonly label: string }) {
  return (
    <span
      className={`grid place-items-center rounded-chip px-3.5 text-caption font-semibold ${pressed ? '' : BRAND_INK}`}
      style={
        pressed
          ? { height: 30, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--ios-indigo-600)' }
          : { height: 30, boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--ios-indigo-600) 35%, transparent)' }
      }
    >
      {label}
    </span>
  );
}

const CAPSULE_HIT = 'call-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2';

export function CallFilterRail({
  language,
  selected,
  onSelect,
  video,
}: {
  readonly language: InterfaceLanguage;
  readonly selected: CallHistoryFilter;
  readonly onSelect: (filter: CallHistoryFilter) => void;
  readonly video?: CallsVideoToggle;
}) {
  return (
    <div
      role="group"
      aria-label={translate(language, 'calls.filters')}
      className="flex shrink-0 items-center gap-2 px-4"
      style={{ height: CALLS_RAIL_HEIGHT }}
    >
      {CALL_HISTORY_FILTERS.map((filter) => (
        <button
          key={filter}
          type="button"
          data-call-filter={filter}
          aria-pressed={filter === selected}
          onClick={() => {
            impact('light');
            onSelect(filter);
          }}
          className={CAPSULE_HIT}
          style={{ minHeight: 44, outlineColor: BRAND }}
        >
          <FilterCapsule pressed={filter === selected} label={translate(language, filter === 'all' ? 'calls.filter.all' : 'calls.filter.missed')} />
        </button>
      ))}
      {video === undefined ? null : (
        <button
          type="button"
          data-call-type-video
          aria-pressed={video.pressed}
          onClick={() => {
            impact('light');
            video.onToggle();
          }}
          className={CAPSULE_HIT}
          style={{ minHeight: 44, outlineColor: BRAND }}
        >
          <FilterCapsule pressed={video.pressed} label={translate(language, 'calls.filter.video')} />
        </button>
      )}
    </div>
  );
}

/**
 * LA RECHERCHE (#8066) — le `ContactsSearchField` d'iOS : sa propre rangée,
 * pleine largeur, en tête de la liste. Le couloir des disques flottants
 * (`CALLS_TOP_RESERVE`) reste mesuré au même endroit.
 */
export function CallsSearchRow({ language, search }: { readonly language: InterfaceLanguage; readonly search: CallsSearch }) {
  return (
    <li role="presentation" data-calls-search-row className="sticky z-10 shrink-0 px-4 pb-2" style={{ top: CALLS_TOP_RESERVE, backgroundColor: 'var(--color-ios-surface)' }}>
      <span
        className="flex min-w-0 items-center gap-1.5 rounded-chip ps-3"
        style={{ height: 44, backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 12%, transparent)', color: INK_2 }}
      >
        <Glyph name="magnifyingGlass" size={16} />
        <input
          type="search"
          data-calls-search
          value={search.value}
          onInput={(event) => search.onChange(event.currentTarget.value)}
          aria-label={translate(language, 'calls.search')}
          placeholder={translate(language, 'calls.search.placeholder')}
          enterKeyHint="search"
          className="h-full w-0 min-w-0 flex-1 bg-transparent text-input outline-none"
          style={{ color: INK }}
        />
        {search.value === '' ? null : (
          <button
            type="button"
            data-calls-search-clear
            aria-label={translate(language, 'calls.search.clear')}
            onClick={() => search.onChange('')}
            className="grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2"
            style={{ outlineColor: BRAND }}
          >
            <CallGlyph name="xCircle" size={16} />
          </button>
        )}
      </span>
    </li>
  );
}

const DIRECTION_LABEL = {
  incoming: 'calls.direction.incoming',
  outgoing: 'calls.direction.outgoing',
  missed: 'calls.direction.missed',
} as const;

const ROW_PARTICIPANTS = 2;

/** « Ada, Bruno +2 » (#8066) — `null` pour un appel sans participant nommé. */
function participantsLine(language: InterfaceLanguage, record: CallRecord): string | null {
  const { names, more } = callParticipantNames(record, ROW_PARTICIPANTS);
  if (names.length === 0) return null;
  return more === 0 ? names.join(', ') : translate(language, 'calls.participants.more', { names: names.join(', '), count: String(more) });
}

const DIRECTION_A11Y = {
  incoming: 'calls.a11y.incoming',
  outgoing: 'calls.a11y.outgoing',
  missed: 'calls.a11y.missed',
} as const;

/**
 * UNE LIGNE — `CallJournalRow`. Elle est un LIEN vers la FICHE de son appel
 * (`/call/:callId`, #6383 — la feuille `CallDetailSheet` d'iOS) ; le RAPPEL est le bouton à sa
 * droite, à l'icône de l'appel d'origine, qui ouvre le choix vocal / vidéo (#6382, `CallRowDialButton`). Son `aria-label` recompose TOUT ce que la ligne montre, comme
 * `rowAccessibilityLabel` d'iOS : nom, direction, type, heure, durée.
 */
export const CallRow = memo(function CallRow({
  language,
  record,
  now,
  online = true,
  onHide,
}: {
  readonly language: InterfaceLanguage;
  readonly record: CallRecord;
  readonly now: Date;
  readonly online?: boolean;
  /** Posé en MODE ÉDITION (#8066) : le bouton de bout de ligne efface au lieu de rappeler. */
  readonly onHide?: (callId: string) => void;
}) {
  const name = callDisplayNameOf(record, translate(language, 'calls.unknown'));
  const avatar = callAvatarOf(record);
  const missed = record.direction === 'missed';
  const time = shortRelativeTime(new Date(record.startedAt), now, language);
  const duration = callDurationLabel(record.durationSec);
  const participants = participantsLine(language, record);
  const label = [
    name,
    ...(participants === null ? [] : [translate(language, 'calls.participants.a11y', { names: record.participants.map((participant) => participant.displayName).join(', ') })]),
    translate(language, DIRECTION_A11Y[record.direction]),
    translate(language, record.isVideo ? 'calls.type.video' : 'calls.type.audio'),
    time,
    ...(duration === '' ? [] : [translate(language, 'calls.duration', { duration })]),
  ].join(', ');
  const self = useRef<HTMLLIElement | null>(null);
  const leaving = useRef(false);
  const [exiting, setExiting] = useState(false);
  const redial = record.conversationType === 'direct' && record.peer !== null;
  const hide = (callId: string, done: (callId: string) => void) => {
    if (leaving.current) return;
    leaving.current = true;
    setExiting(true);
    impact('medium');
    const row = self.current;
    const rtl = row !== null && typeof getComputedStyle === 'function' && getComputedStyle(row).direction === 'rtl';
    void playCallRowExit(row, { rtl, reduced: prefersReducedMotion() }).then(() => done(callId));
  };

  return (
    <li ref={self} data-call={record.callId} className="flex items-center" style={{ borderBottom: EDGE }}>
      <Link
        to="call"
        params={{ callId: record.callId }}
        aria-label={label}
        data-call-row
        className="flex min-w-0 flex-1 items-center gap-3.5 py-3 ps-5 pe-2 focus-visible:outline-2 focus-visible:-outline-offset-2"
        style={{ minHeight: CALL_ROW_HEIGHT, outlineColor: BRAND }}
      >
        <PeerAvatar presenceKey={record.conversationType === 'direct' ? record.peer?.userId : undefined} initials={initialsOf(name)} color={colorForName(name)} size={44} {...(avatar === null ? {} : { src: avatar })} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span data-call-name className="truncate text-body font-semibold" style={{ color: missed ? MISSED_INK : INK }}>
            {name}
          </span>
          {participants === null ? null : (
            <span data-call-participants className="truncate text-caption" style={{ color: INK_2 }}>
              {participants}
            </span>
          )}
          <span data-call-meta className="flex min-w-0 items-center gap-1.5 text-caption font-medium" style={{ color: INK_2 }}>
            <span className="flex shrink-0 items-center gap-1" style={{ color: missed ? MISSED_INK : INK_2 }}>
              <CallGlyph name={DIRECTION_GLYPHS[record.direction]} size={12} />
              <span data-call-direction={record.direction}>{translate(language, DIRECTION_LABEL[record.direction])}</span>
            </span>
            {record.isVideo ? (
              <span data-call-video className="grid shrink-0 place-items-center">
                <CallGlyph name="videoCamera" size={13} />
              </span>
            ) : null}
            <span aria-hidden="true">·</span>
            <time dateTime={record.startedAt} className="truncate">
              {time}
            </time>
            {duration === '' ? null : (
              <>
                <span aria-hidden="true">·</span>
                <span data-call-duration className="shrink-0 tabular-nums">
                  {duration}
                </span>
              </>
            )}
          </span>
        </span>
      </Link>
      {onHide === undefined && !redial ? (
        <span aria-hidden className="me-3 size-11 shrink-0" />
      ) : onHide === undefined ? (
        <CallDialButton
          language={language}
          disabled={!online}
          media={record.isVideo ? 'video' : 'audio'}
          label={translate(language, 'call.callBack.named', { name })}
          triggerData={{ 'data-call-back': record.isVideo ? 'video' : 'audio' }}
          onDial={(media) =>
            callActions.start({
              conversationId: record.conversationId,
              media,
              title: name,
              avatar,
              isGroup: record.conversationType !== 'direct',
              peerKey: record.peer?.userId ?? null,
            })
          }
        />
      ) : (
        <button
          type="button"
          data-call-hide
          aria-label={translate(language, 'calls.hide.named', { name })}
          disabled={exiting}
          onClick={() => hide(record.callId, onHide)}
          className="call-rise-in call-press me-3 grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: MISSED_INK, outlineColor: MISSED_INK }}
        >
          <CallGlyph name="trash" size={20} />
        </button>
      )}
    </li>
  );
});

export function CallsEmpty({ language, filter }: { readonly language: InterfaceLanguage; readonly filter: CallHistoryFilter }) {
  const missed = filter === 'missed';
  return (
    <li data-calls-empty={filter} className="grid flex-1 content-center justify-items-center gap-3 px-6 py-10 text-center">
      <span aria-hidden="true" style={{ color: BRAND }}>
        <CallGlyph name={missed ? 'phoneX' : 'phoneOutgoing'} size={44} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, missed ? 'calls.empty.missed.title' : 'calls.empty.title')}
      </p>
    </li>
  );
}

/**
 * « TOUT EFFACER » (#8066) — en deux temps, parce que le geste ne se défait
 * pas : la première pression demande, la seconde efface. La confirmation dit
 * ce qu'elle ne fait PAS : l'appel reste au journal des autres participants.
 */
export function CallsClearAll({
  language,
  confirming,
  onAsk,
  onConfirm,
  onCancel,
}: {
  readonly language: InterfaceLanguage;
  readonly confirming: boolean;
  readonly onAsk: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const action = 'grid place-items-center rounded-chip px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';
  if (!confirming) {
    return (
      <li className="call-rise-in flex justify-end px-4 py-1.5" style={{ borderBottom: EDGE }}>
        <button type="button" data-calls-clear="ask" onClick={onAsk} className={action} style={{ minHeight: 44, color: MISSED_INK, outlineColor: MISSED_INK }}>
          {translate(language, 'calls.clearAll')}
        </button>
      </li>
    );
  }
  return (
    <li
      role="alertdialog"
      aria-labelledby="calls-clear-question"
      className="grid gap-2 px-5 py-3"
      style={{ borderBottom: EDGE }}
    >
      <p id="calls-clear-question" className="text-body" style={{ color: INK }}>
        {translate(language, 'calls.clearAll.confirm')}
      </p>
      <span className="flex justify-end gap-2">
        <button type="button" data-calls-clear="cancel" onClick={onCancel} className={action} style={{ minHeight: 44, color: BRAND, outlineColor: BRAND }}>
          {translate(language, 'calls.clearAll.cancel')}
        </button>
        <button
          type="button"
          data-calls-clear="confirm"
          onClick={onConfirm}
          className={`${action} text-ios-on-brand`}
          style={{ minHeight: 44, backgroundColor: MISSED_INK, outlineColor: MISSED_INK }}
        >
          {translate(language, 'calls.clearAll.confirmAction')}
        </button>
      </span>
    </li>
  );
}

/** Un effacement refusé : la ligne est revenue, l'annonce dit pourquoi, et le ✕ la retire (`dismissEraseFailure` d'iOS). */
export function CallsEraseFailed({ language, onDismiss }: { readonly language: InterfaceLanguage; readonly onDismiss: () => void }) {
  return (
    <li role="alert" data-calls-erase-failed className="flex items-center gap-3 py-1 ps-5 pe-2" style={{ borderBottom: EDGE, color: MISSED_INK }}>
      <Glyph name="warningCircle" size={18} />
      <span className="min-w-0 flex-1 text-caption font-semibold">{translate(language, 'calls.erase.failed')}</span>
      <button
        type="button"
        data-calls-erase-dismiss
        aria-label={translate(language, 'common.close')}
        onClick={onDismiss}
        className="ms-auto grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2"
        style={{ outlineColor: MISSED_INK }}
      >
        <Glyph name="x" size={16} />
      </button>
    </li>
  );
}

export function CallsSearchEmpty({ language, query }: { readonly language: InterfaceLanguage; readonly query: string }) {
  return (
    <li role="status" data-calls-search-empty className="grid justify-items-center px-6 py-10 text-center text-body" style={{ color: INK_2 }}>
      {translate(language, 'calls.search.empty', { query: query.trim() })}
    </li>
  );
}

/** Erreur À CACHE VIDE — sur un cache non vide, le journal reste. */
export function CallsError({
  language,
  online,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <li role="alert" data-calls-error className="grid flex-1 content-center justify-items-center gap-3 px-6 py-10 text-center">
      <span style={{ color: MISSED_INK }}>
        <Glyph name="warningCircle" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, online ? 'calls.error.title' : 'calls.offline.title')}
      </p>
      <p className="text-caption" style={{ color: INK_2 }}>
        {translate(language, online ? 'calls.error.body' : 'calls.offline.body')}
      </p>
      <button
        type="button"
        data-calls-retry
        onClick={onRetry}
        className="grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ backgroundColor: 'var(--ios-indigo-600)', minHeight: 44, outlineColor: BRAND }}
      >
        {translate(language, 'calls.retry')}
      </button>
    </li>
  );
}

/**
 * Hors ligne. Sur un cache non vide, le journal reste et l'annonce le dit ; à
 * cache FROID (#6419), rien n'a jamais été chargé : l'annonce dit ce qui se
 * passera au retour du réseau, jamais « le journal du dernier chargement ».
 */
export function CallsOfflineNotice({ language, cold }: { readonly language: InterfaceLanguage; readonly cold: boolean }) {
  return (
    <li role="status" data-calls-offline={cold ? 'cold' : 'cached'} className="flex items-start gap-3 px-5 py-3" style={{ borderBottom: EDGE }}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: 'var(--color-warning)' }}>
        <Glyph name="warningCircle" size={18} />
      </span>
      <span className="grid gap-0.5">
        <span className="text-body font-semibold" style={{ color: INK }}>
          {translate(language, 'calls.offline.title')}
        </span>
        <span className="text-caption" style={{ color: INK_2 }}>
          {translate(language, cold ? 'calls.offline.cold.body' : 'calls.offline.body')}
        </span>
      </span>
    </li>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4] as const;

/** Le démarrage à froid SEUL — l'annonce « Chargement » vit sur le scrollport. */
export function CallsSkeleton() {
  return (
    <div aria-hidden="true" data-calls-skeleton className="flex flex-col">
      {SKELETON_ROWS.map((i) => (
        <div key={i} className="flex items-center gap-3.5 px-5 py-3" style={{ borderBottom: EDGE, minHeight: CALL_ROW_HEIGHT }}>
          <div className="shrink-0 rounded-full" style={{ width: 44, height: 44, backgroundColor: 'var(--color-edge)' }} />
          <div className="flex flex-1 flex-col gap-2">
            <div className="rounded-chip" style={{ width: '55%', height: 12, backgroundColor: 'var(--color-edge)' }} />
            <div className="rounded-chip" style={{ width: '35%', height: 10, backgroundColor: 'var(--color-edge)' }} />
          </div>
        </div>
      ))}
    </div>
  );
}
