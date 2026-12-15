import { memo, useEffect, useRef } from 'react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { MAP_SEARCH_MAX_LENGTH } from '@/lib/map/map-search';
import { publicationKindTint, type PublicationKind } from '@/lib/map/publications';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { Glyph } from './glyph';
import { MeeshyGlassButtonFace } from './kit/meeshy-glass-button';
import { PUBLICATION_KIND_GLYPH, kindLabel } from './map-publications-layer';

export type MapSearchRow =
  | { readonly kind: 'person'; readonly id: string; readonly name: string; readonly avatar: string | undefined; readonly presence: UserPresenceStatus | undefined; readonly ring: ServedProfileDecorItem | null }
  | { readonly kind: 'publication'; readonly id: string; readonly type: PublicationKind; readonly caption: string | null };

export type UnifiedMapSearchModel = {
  readonly open: boolean;
  readonly text: string;
  readonly searching: boolean;
  readonly pending: boolean;
  readonly rows: readonly MapSearchRow[];
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onText: (text: string) => void;
  readonly onPick: (row: MapSearchRow) => void;
};

const ROW_AVATAR = 28;
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2';
const PANEL = { backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', border: '1px solid var(--color-border)' } as const;

const closesOnEscape = (onClose: () => void) => (event: { readonly key: string; preventDefault(): void; stopPropagation(): void }): void => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  onClose();
};

export const UnifiedMapSearchButton = memo(function UnifiedMapSearchButton({ language, search }: { readonly language: InterfaceLanguage; readonly search: UnifiedMapSearchModel }) {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(search.open);
  useEffect(() => {
    if (wasOpen.current && !search.open) button.current?.focus();
    wasOpen.current = search.open;
  }, [search.open]);
  if (search.open) return null;
  return (
    <button
      ref={button}
      type="button"
      data-unified-map-search-open=""
      aria-label={translateCircles(language, 'map.search.open')}
      aria-expanded="false"
      onClick={search.onOpen}
      className={`btn-press pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full ${FOCUS_RING}`}
      style={{ outlineColor: 'var(--color-ios-brand)' }}
    >
      <MeeshyGlassButtonFace size={44} glyph={<Glyph name="magnifyingGlass" size={20} />} glyphTint="var(--color-ios-brand)" tone="theme" />
    </button>
  );
});

export const UnifiedMapSearchField = memo(function UnifiedMapSearchField({ language, search }: { readonly language: InterfaceLanguage; readonly search: UnifiedMapSearchModel }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (search.open) input.current?.focus();
  }, [search.open]);
  if (!search.open) return null;
  return (
    <div data-unified-map-search="" role="search" onKeyDown={closesOnEscape(search.onClose)} className="field-box pointer-events-auto flex min-h-[44px] min-w-0 flex-1 items-center gap-1 rounded-full ps-3 focus-within:outline-2 focus-within:outline-offset-2" style={{ ...PANEL, outlineColor: 'var(--color-ios-brand)' }}>
      <span aria-hidden="true" className="shrink-0" style={{ color: 'var(--color-ios-ink-2)' }}>
        <Glyph name="magnifyingGlass" size={18} />
      </span>
      <input
        ref={input}
        type="search"
        data-unified-map-search-input=""
        value={search.text}
        maxLength={MAP_SEARCH_MAX_LENGTH}
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label={translateCircles(language, 'map.search.open')}
        placeholder={translateCircles(language, 'map.search.field')}
        onInput={(event) => search.onText(event.currentTarget.value)}
        onChange={() => undefined}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          const first = event.currentTarget.closest('[data-unified-map-top]')?.querySelector<HTMLElement>('[data-unified-map-search-row]');
          if (first == null) return;
          event.preventDefault();
          first.focus();
        }}
        className="min-h-[44px] w-0 min-w-0 flex-1 bg-transparent text-input outline-none placeholder:text-ios-ink-3 [&::-webkit-search-cancel-button]:appearance-none"
        style={{ color: 'var(--color-ios-ink)' }}
      />
      <button
        type="button"
        data-unified-map-search-close=""
        aria-label={translateCircles(language, 'map.search.close')}
        onClick={search.onClose}
        className={`btn-press grid size-11 shrink-0 place-items-center rounded-full ${FOCUS_RING}`}
        style={{ color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="x" size={18} />
      </button>
    </div>
  );
});

function PersonFace({ row }: { readonly row: Extract<MapSearchRow, { readonly kind: 'person' }> }) {
  const ring = useRingDesign(row.ring);
  return (
    <span aria-hidden="true" className="shrink-0">
      <Avatar
        initials={initialsOf(row.name)}
        color="var(--color-brand)"
        size={ROW_AVATAR}
        name={row.name}
        ring={ring}
        redundant
        {...(row.avatar === undefined ? {} : { src: row.avatar })}
        {...(row.presence === undefined ? {} : { presence: row.presence })}
      />
    </span>
  );
}

function Row({ language, row, onPick }: { readonly language: InterfaceLanguage; readonly row: MapSearchRow; readonly onPick: (row: MapSearchRow) => void }) {
  const kind = row.kind === 'publication' ? kindLabel(language, row.type) : null;
  const shown = row.kind === 'person' ? row.name : (row.caption ?? kind ?? '');
  return (
    <li>
      <button
        type="button"
        data-unified-map-search-row={`${row.kind}:${row.id}`}
        {...(kind === null || row.kind !== 'publication' || row.caption === null ? {} : { 'aria-label': `${kind}, ${row.caption}` })}
        onClick={() => onPick(row)}
        className={`btn-press flex min-h-[44px] w-full items-center gap-2 rounded-card px-2 text-start ${FOCUS_RING}`}
        style={{ outlineColor: 'var(--color-ios-brand)' }}
      >
        {row.kind === 'person' ? (
          <PersonFace row={row} />
        ) : (
          <span aria-hidden="true" data-unified-map-search-kind={row.type} className="grid shrink-0 place-items-center rounded-full" style={{ width: ROW_AVATAR, height: ROW_AVATAR, backgroundColor: publicationKindTint(row.type), color: 'var(--ios-on-media)' }}>
            <Glyph name={PUBLICATION_KIND_GLYPH[row.type]} size={14} />
          </span>
        )}
        <span data-unified-map-search-label="" className="min-w-0 flex-1 truncate text-body">{shown}</span>
      </button>
    </li>
  );
}

export const UnifiedMapSearchResults = memo(function UnifiedMapSearchResults({ language, search }: { readonly language: InterfaceLanguage; readonly search: UnifiedMapSearchModel }) {
  if (!search.open || !search.searching) return null;
  const empty = search.rows.length === 0;
  if (empty && search.pending) return <div data-unified-map-search-results="" aria-busy="true" className="sr-only" role="status" />;
  return (
    <div data-unified-map-search-results="" onKeyDown={closesOnEscape(search.onClose)} className="pointer-events-auto grid rounded-card p-1" style={PANEL}>
      {empty ? (
        <p data-unified-map-search-empty="" role="status" className="px-2 py-2 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateCircles(language, 'map.search.empty')}
        </p>
      ) : (
        <ul aria-label={translateCircles(language, 'map.search.results')} className="grid grid-cols-[minmax(0,1fr)] overflow-y-auto" style={{ maxHeight: 176 }}>
          {search.rows.map((row) => (
            <Row key={`${row.kind}:${row.id}`} language={language} row={row} onPick={search.onPick} />
          ))}
        </ul>
      )}
    </div>
  );
});

