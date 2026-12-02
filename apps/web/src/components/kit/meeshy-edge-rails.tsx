import '@/styles/kit-edge-rails.css';
import { memo, useId, useMemo, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';

import { impact } from '@/lib/view/haptics';

import {
  MEESHY_EDGE_RAILS_RECIPE,
  MEESHY_EDGE_RAIL_NO_CLEARANCE,
  meeshyEdgeRailsDimDuration,
  meeshyEdgeRailsIsReadByScreenReader,
  meeshyEdgeRailsOpacity,
  meeshyEdgeRailsSlideDuration,
  meeshyEdgeRailsSlideOffset,
  type MeeshyEdgeRailClearance,
  type MeeshyEdgeRailSide,
  type MeeshyEdgeRailWidth,
  type MeeshyEdgeRailsPresentation,
  type MeeshyEdgeRailsVisibility,
} from './meeshy-edge-rails-recipe';
import {
  meeshyEdgeRailCells,
  meeshyEdgeRailDiscKind,
  meeshyEdgeRailDisplayTitle,
  meeshyEdgeRailEffectiveActivation,
  meeshyEdgeRailFootOf,
  meeshyEdgeRailIsEnabled,
  meeshyEdgeRailIsLit,
  meeshyEdgeRailItemsEqual,
  meeshyEdgeRailNormalized,
  meeshyEdgeRailRowAccessibility,
  meeshyEdgeRailShowsDot,
  meeshyEdgeRailSpecsEqual,
  meeshyEdgeRailWanted,
  meeshyEdgeRailsIsAway,
  performMeeshyEdgeRailsTrigger,
  type MeeshyEdgeRailItem,
  type MeeshyEdgeRailSpec,
  type MeeshyEdgeRailsHaptic,
} from './meeshy-edge-rails-model';
import {
  onMeeshyEdgeRailKeyDown,
  readMeeshyEdgeRailsLargeText,
  useMeeshyEdgeRailFade,
  useMeeshyEdgeRailGesture,
  useMeeshyEdgeRailPresence,
  useMeeshyEdgeRailScroll,
} from './meeshy-edge-rails-hooks';
import { MeeshyGlassButton } from './meeshy-glass-button';
import { MeeshyGlass, type MeeshyGlassTone } from './meeshy-glass-tone';

export {
  MEESHY_EDGE_RAILS_RECIPE,
  MEESHY_EDGE_RAIL_NO_CLEARANCE,
  MEESHY_EDGE_RAIL_WIDTHS,
  meeshyEdgeRailsCapacity,
  meeshyEdgeRailsCompactLength,
  meeshyEdgeRailsLabeledLength,
  meeshyEdgeRailsLabeledWidth,
  meeshyEdgeRailsSlideOffset,
  type MeeshyEdgeRailClearance,
  type MeeshyEdgeRailRole,
  type MeeshyEdgeRailSide,
  type MeeshyEdgeRailWidth,
  type MeeshyEdgeRailsPresentation,
  type MeeshyEdgeRailsVisibility,
} from './meeshy-edge-rails-recipe';
export {
  MEESHY_EDGE_RAIL_DIVIDER,
  meeshyEdgeRailEntryCustom,
  meeshyEdgeRailEntryItem,
  type MeeshyEdgeRailEntry,
  type MeeshyEdgeRailItem,
  type MeeshyEdgeRailSpec,
} from './meeshy-edge-rails-model';

const R = MEESHY_EDGE_RAILS_RECIPE;

type MeeshyEdgeRailsData = Readonly<Record<`data-${string}`, string>>;
type CustomRender = (id: string, presentation: MeeshyEdgeRailsPresentation) => ReactNode;

type Handlers = {
  readonly onAction: (id: string) => void;
  readonly onLongPress?: ((id: string) => void) | undefined;
  readonly custom?: CustomRender | undefined;
};

type HandlersRef = { readonly current: Handlers };

const useHandlers = (handlers: Handlers): HandlersRef => {
  const ref = useRef(handlers);
  ref.current = handlers;
  return ref;
};

const widthOf = (presentation: MeeshyEdgeRailsPresentation): MeeshyEdgeRailWidth | null => (presentation === 'compact' ? null : presentation.labeled);

const presentationsEqual = (a: MeeshyEdgeRailsPresentation, b: MeeshyEdgeRailsPresentation): boolean => widthOf(a) === widthOf(b);

const playHaptic = (haptic: MeeshyEdgeRailsHaptic): void => {
  impact(haptic);
};

const px = (value: number): string => `${value}px`;

/* ───────────────────────────── le dessin d'une rangée ───────────────────────────── */

const faceStyle = (item: MeeshyEdgeRailItem, width: MeeshyEdgeRailWidth): CSSProperties => {
  const lit = meeshyEdgeRailIsLit(item);
  const opacity = !meeshyEdgeRailIsEnabled(item) ? R.disabledOpacity : item.isDimmed === true ? R.itemDimmedOpacity : 1;
  return {
    '--kit-rail-row-height': px(R.rowHeight),
    '--kit-rail-row-radius': px(R.rowRadius),
    '--kit-rail-glyph-side': px(R.glyphSide),
    '--kit-rail-glyph-size': px(R.glyphSize),
    '--kit-rail-glyph-gap': px(R.glyphGap[width]),
    '--kit-rail-trailing': px(R.trailingInset),
    '--kit-rail-word-size': R.wordSize[width],
    '--kit-rail-word-lines': R.wordLines[width],
    '--kit-rail-tint-ms': `${R.rowTintMs}ms`,
    '--kit-rail-fill-rest': lit ? R.litRestFill : 0,
    '--kit-rail-fill-hover': lit ? R.litRestFill : R.rowHoveredVeil,
    '--kit-rail-fill-pressed': lit ? R.litPressedFill : R.rowPressedVeil,
    '--kit-rail-face-opacity': opacity,
  } as CSSProperties;
};

export type MeeshyEdgeRailRowFaceProps = {
  readonly item: MeeshyEdgeRailItem;
  readonly width?: MeeshyEdgeRailWidth | undefined;
  readonly pressed?: boolean | undefined;
  readonly className?: string | undefined;
};

function RowFaceImpl({ item, width = 'regular', pressed = false, className }: MeeshyEdgeRailRowFaceProps) {
  const lit = meeshyEdgeRailIsLit(item);
  return (
    <span
      className={className === undefined ? 'kit-rail-face' : `kit-rail-face ${className}`}
      style={faceStyle(item, width)}
      data-width={width}
      {...(lit ? { 'data-lit': '' } : {})}
      {...(item.role === 'destructive' ? { 'data-role': 'destructive' } : {})}
      {...(pressed ? { 'data-pressed': '' } : {})}
      {...(readMeeshyEdgeRailsLargeText() ? { 'data-large-text': '' } : {})}
    >
      <span className="kit-rail-face__fill" aria-hidden="true" />
      <span className="kit-rail-face__glyph" aria-hidden="true">
        {item.icon ?? item.glyph}
      </span>
      <span className="kit-rail-face__word">{meeshyEdgeRailDisplayTitle(item)}</span>
    </span>
  );
}

export const MeeshyEdgeRailRowFace = memo(
  RowFaceImpl,
  (a, b) => meeshyEdgeRailItemsEqual(a.item, b.item) && a.width === b.width && a.pressed === b.pressed && a.className === b.className,
);

/* ───────────────────────────── la rangée qui se touche ───────────────────────────── */

type RowProps = { readonly item: MeeshyEdgeRailItem; readonly width: MeeshyEdgeRailWidth; readonly handlers: HandlersRef };

function LabeledRowImpl({ item, width, handlers }: RowProps) {
  const enabled = meeshyEdgeRailIsEnabled(item);
  const hasLong = item.longPressLabel !== undefined && handlers.current.onLongPress !== undefined;
  const gesture = useMeeshyEdgeRailGesture(
    hasLong
      ? () => performMeeshyEdgeRailsTrigger({ isEnabled: enabled, haptic: 'medium', play: playHaptic, action: () => handlers.current.onLongPress?.(item.id) })
      : undefined,
  );
  return (
    <button
      type="button"
      className="kit-rail-row"
      style={{ '--kit-rail-row-radius': px(R.rowRadius) } as CSSProperties}
      disabled={!enabled}
      data-kit-rail-item={item.id}
      {...meeshyEdgeRailRowAccessibility(item, hasLong)}
      {...gesture.handlers}
      onClick={() => {
        if (gesture.consumeTap()) return;
        performMeeshyEdgeRailsTrigger({ isEnabled: enabled, haptic: 'light', play: playHaptic, action: () => handlers.current.onAction(item.id) });
      }}
    >
      <MeeshyEdgeRailRowFace item={item} width={width} />
    </button>
  );
}

const LabeledRow = memo(LabeledRowImpl, (a, b) => meeshyEdgeRailItemsEqual(a.item, b.item) && a.width === b.width);

/* ───────────────────────────── le disque d'un rail court ───────────────────────────── */

type DiscProps = { readonly item: MeeshyEdgeRailItem; readonly tone: MeeshyGlassTone | undefined; readonly isSoft?: boolean; readonly handlers: HandlersRef };

const DOT = (
  <span
    className="kit-rail__dot"
    style={{ '--kit-rail-dot': px(R.carriedDotSide), '--kit-rail-dot-inset': px(R.carriedDotInset) } as CSSProperties}
  />
);

function DiscImpl({ item, tone, isSoft = false, handlers }: DiscProps) {
  const enabled = meeshyEdgeRailIsEnabled(item);
  const lit = meeshyEdgeRailIsLit(item);
  const hasLong = item.longPressLabel !== undefined && handlers.current.onLongPress !== undefined;
  return (
    <span className="kit-rail__cell" {...(item.isDimmed === true ? { style: { '--kit-rail-cell-opacity': R.itemDimmedOpacity } as CSSProperties } : {})}>
      <MeeshyGlassButton
        label={item.label}
        glyph={item.icon ?? item.glyph}
        hint={item.hint}
        value={item.value}
        kind={isSoft && !lit ? 'soft' : meeshyEdgeRailDiscKind(item)}
        activation={meeshyEdgeRailEffectiveActivation(item)}
        tone={tone}
        haptic="none"
        disabled={!enabled}
        badge={meeshyEdgeRailShowsDot(item) ? DOT : undefined}
        onPress={() => performMeeshyEdgeRailsTrigger({ isEnabled: enabled, haptic: 'light', play: playHaptic, action: () => handlers.current.onAction(item.id) })}
        {...(hasLong
          ? {
              longPressLabel: item.longPressLabel,
              onLongPress: () => performMeeshyEdgeRailsTrigger({ isEnabled: enabled, haptic: 'medium', play: playHaptic, action: () => handlers.current.onLongPress?.(item.id) }),
            }
          : {})}
      />
    </span>
  );
}

const Disc = memo(DiscImpl, (a, b) => meeshyEdgeRailItemsEqual(a.item, b.item) && a.tone === b.tone && a.isSoft === b.isSoft);

/* ───────────────────────────── les deux corps ───────────────────────────── */

type BodyProps = {
  readonly spec: MeeshyEdgeRailSpec;
  readonly tone: MeeshyGlassTone | undefined;
  readonly handlers: HandlersRef;
};

const compactStyle = {
  '--kit-rail-compact-width': px(R.compactWidth),
  '--kit-rail-compact-gap': px(R.compactSpacing),
  '--kit-rail-compact-padding': px(R.compactPadding),
  '--kit-rail-disc': px(R.discSide),
} as CSSProperties;

function CompactBody({ spec, tone, handlers }: BodyProps) {
  const scroll = useRef<HTMLDivElement>(null);
  useMeeshyEdgeRailScroll(scroll, true);
  return (
    <MeeshyGlass
      {...(tone === undefined ? {} : { tone })}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={spec.name}
      className="kit-rail kit-rail--compact"
      style={compactStyle}
      onKeyDown={onMeeshyEdgeRailKeyDown}
    >
      <div ref={scroll} className="kit-rail__scroll">
        {meeshyEdgeRailCells(spec).map(({ id, entry }) => {
          if (entry.kind === 'item') return <Disc key={id} item={entry.item} tone={tone} handlers={handlers} />;
          if (entry.kind === 'divider') {
            return <div key={id} className="kit-rail__hairline" aria-hidden="true" style={hairlineStyle(R.compactDividerOpacity)} />;
          }
          return (
            <span key={id} className="kit-rail__cell">
              {handlers.current.custom?.(entry.id, 'compact')}
            </span>
          );
        })}
      </div>
    </MeeshyGlass>
  );
}

const hairlineStyle = (opacity: number): CSSProperties =>
  ({
    '--kit-rail-hairline-height': px(R.dividerHeight),
    '--kit-rail-hairline-inset': px(R.dividerInset),
    '--kit-rail-hairline-opacity': opacity,
  }) as CSSProperties;

const labeledStyle = (width: MeeshyEdgeRailWidth): CSSProperties =>
  ({
    '--kit-rail-width': px(R.widths[width]),
    '--kit-rail-padding': px(R.padding[width]),
    '--kit-rail-radius': px(R.labeledRadius),
    '--kit-rail-row-gap': px(R.rowSpacing),
    '--kit-rail-row-height': px(R.rowHeight),
    '--kit-rail-header-size': R.headerSize,
    '--kit-rail-header-tracking': R.headerTrackingEm,
    '--kit-rail-header-opacity': R.headerOpacity,
    '--kit-rail-header-top': px(R.headerTop),
    '--kit-rail-header-leading': px(R.headerLeading),
    '--kit-rail-header-bottom': px(R.headerBottom),
    '--kit-rail-foot-top': px(R.footMargin - R.rowSpacing),
    '--kit-rail-foot-inset': px(R.footInset),
    '--kit-rail-foot-gap': px(R.footSpacing),
    '--kit-rail-disc': px(R.discSide),
  }) as CSSProperties;

function LabeledBody({ spec, width, tone, handlers }: BodyProps & { readonly width: MeeshyEdgeRailWidth }) {
  const scroll = useRef<HTMLDivElement>(null);
  const headerId = useId();
  useMeeshyEdgeRailScroll(scroll, true);
  const foot = meeshyEdgeRailFootOf(spec);
  return (
    <MeeshyGlass
      {...(tone === undefined ? {} : { tone })}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={spec.name}
      {...(spec.header === undefined ? {} : { 'aria-describedby': headerId })}
      className="kit-rail kit-rail--labeled"
      style={labeledStyle(width)}
      onKeyDown={onMeeshyEdgeRailKeyDown}
    >
      {spec.header === undefined ? null : (
        <div id={headerId} role="heading" aria-level={2} className="kit-rail__header">
          {spec.header}
        </div>
      )}
      <div ref={scroll} className="kit-rail__scroll">
        {meeshyEdgeRailCells(spec).map(({ id, entry }) => {
          if (entry.kind === 'item') return <LabeledRow key={id} item={entry.item} width={width} handlers={handlers} />;
          if (entry.kind === 'divider') {
            return <div key={id} className="kit-rail__hairline" aria-hidden="true" style={hairlineStyle(R.labeledDividerOpacity)} />;
          }
          return (
            <span key={id} className="kit-rail__cell">
              {handlers.current.custom?.(entry.id, { labeled: width })}
            </span>
          );
        })}
      </div>
      {foot.length === 0 ? null : (
        <div className="kit-rail__foot">
          <div className="kit-rail__hairline" aria-hidden="true" style={hairlineStyle(R.labeledDividerOpacity)} />
          <div className="kit-rail__foot-row">
            {foot.map((item) => (
              <Disc key={item.id} item={item} tone={tone} isSoft handlers={handlers} />
            ))}
          </div>
        </div>
      )}
    </MeeshyGlass>
  );
}

/* ───────────────────────────── un rail et sa place ───────────────────────────── */

type LayerProps = {
  readonly spec: MeeshyEdgeRailSpec | null | undefined;
  readonly side: MeeshyEdgeRailSide;
  readonly presentation: MeeshyEdgeRailsPresentation;
  readonly visibility: MeeshyEdgeRailsVisibility;
  readonly tone: MeeshyGlassTone | undefined;
  readonly edgeInset: number;
  readonly safeInset: number;
  readonly clearance: MeeshyEdgeRailClearance;
  readonly handlers: HandlersRef;
  readonly id?: string | undefined;
  readonly restoreFocusTo?: RefObject<HTMLElement | null> | undefined;
  readonly data?: MeeshyEdgeRailsData | undefined;
};

const clearancesEqual = (a: MeeshyEdgeRailClearance, b: MeeshyEdgeRailClearance): boolean => a.top === b.top && a.bottom === b.bottom && a.inline === b.inline;

const dataEqual = (a: MeeshyEdgeRailsData | undefined, b: MeeshyEdgeRailsData | undefined): boolean => {
  if (a === b) return true;
  const left = Object.entries(a ?? {});
  const right = b ?? {};
  return left.length === Object.keys(right).length && left.every(([key, value]) => right[key as `data-${string}`] === value);
};

const layersEqual = (a: LayerProps, b: LayerProps): boolean =>
  a.side === b.side &&
  a.visibility === b.visibility &&
  a.tone === b.tone &&
  a.edgeInset === b.edgeInset &&
  a.safeInset === b.safeInset &&
  a.id === b.id &&
  a.handlers === b.handlers &&
  a.restoreFocusTo === b.restoreFocusTo &&
  presentationsEqual(a.presentation, b.presentation) &&
  clearancesEqual(a.clearance, b.clearance) &&
  dataEqual(a.data, b.data) &&
  meeshyEdgeRailSpecsEqual(a.spec, b.spec);

const placeStyle = (edgeInset: number, safeInset: number, clearance: MeeshyEdgeRailClearance): CSSProperties =>
  ({
    '--kit-rail-pad-inline': px(safeInset + edgeInset + clearance.inline),
    '--kit-rail-clear-top': px(clearance.top),
    '--kit-rail-clear-bottom': px(clearance.bottom),
  }) as CSSProperties;

const motionStyle = (side: MeeshyEdgeRailSide, edgeInset: number, safeInset: number, visibility: MeeshyEdgeRailsVisibility): CSSProperties =>
  ({
    '--kit-rail-slide': `${meeshyEdgeRailsSlideDuration(false)}ms`,
    '--kit-rail-away-ltr': px(meeshyEdgeRailsSlideOffset({ side, isRightToLeft: false, edgeInset, safeInset })),
    '--kit-rail-away-rtl': px(meeshyEdgeRailsSlideOffset({ side, isRightToLeft: true, edgeInset, safeInset })),
    '--kit-rail-dim-opacity': meeshyEdgeRailsOpacity(visibility),
    '--kit-rail-dim-ms': `${meeshyEdgeRailsDimDuration(false)}ms`,
  }) as CSSProperties;

const restoreFocus = (rail: HTMLElement | null, target: RefObject<HTMLElement | null> | undefined): void => {
  if (rail === null || target?.current == null) return;
  const active = document.activeElement;
  if (active === null || active === document.body || rail.contains(active)) target.current.focus();
};

function LayerImpl({ spec, side, presentation, visibility, tone, edgeInset, safeInset, clearance, handlers, id, restoreFocusTo, data }: LayerProps) {
  const width = widthOf(presentation);
  const compactWanted = useMemo(() => meeshyEdgeRailWanted(spec, visibility), [spec, visibility]);
  const labeledSpec = useMemo(() => meeshyEdgeRailNormalized(spec), [spec]);
  const motion = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const presence = useMeeshyEdgeRailPresence(compactWanted, meeshyEdgeRailSpecsEqual, () => restoreFocus(motion.current, restoreFocusTo));
  const content = width === null ? presence.content : labeledSpec;
  const isAway = width === null && meeshyEdgeRailsIsAway(presence);
  const dimOpacity = meeshyEdgeRailsOpacity(visibility);
  useMeeshyEdgeRailFade(motion, isAway ? 0 : 1, content !== null && width === null);
  useMeeshyEdgeRailFade(dim, dimOpacity, content !== null);
  const demanded = width === null ? compactWanted !== null : labeledSpec !== null;
  const inert = width === null ? visibility === 'dimmed' : visibility !== 'shown';
  return (
    <div
      className="kit-rail-layer"
      data-side={side}
      data-kit-rail={width === null ? 'compact' : 'labeled'}
      {...(id !== undefined && demanded ? { id } : {})}
      {...data}
    >
      {content === null ? null : (
        <div className="kit-rail-place" style={placeStyle(edgeInset, safeInset, clearance)}>
          <div ref={motion} className="kit-rail-motion" style={motionStyle(side, edgeInset, safeInset, visibility)} {...(isAway ? { 'data-away': '' } : {})}>
            <div
              ref={dim}
              className="kit-rail-dim"
              {...(inert ? { inert: true } : {})}
              {...(meeshyEdgeRailsIsReadByScreenReader(visibility) ? {} : { 'aria-hidden': true })}
            >
              {width === null ? (
                <CompactBody spec={content} tone={tone} handlers={handlers} />
              ) : (
                <LabeledBody spec={content} width={width} tone={tone} handlers={handlers} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const Layer = memo(LayerImpl, layersEqual);

/* ───────────────────────────── l'API publique ───────────────────────────── */

export type MeeshyEdgeRailProps = {
  readonly spec: MeeshyEdgeRailSpec | null | undefined;
  readonly side: MeeshyEdgeRailSide;
  readonly onAction: (id: string) => void;
  readonly onLongPress?: ((id: string) => void) | undefined;
  readonly custom?: CustomRender | undefined;
  readonly presentation?: MeeshyEdgeRailsPresentation | undefined;
  readonly visibility?: MeeshyEdgeRailsVisibility | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly edgeInset?: number | undefined;
  readonly safeInset?: number | undefined;
  readonly clearance?: MeeshyEdgeRailClearance | undefined;
  readonly id?: string | undefined;
  readonly restoreFocusTo?: RefObject<HTMLElement | null> | undefined;
  readonly data?: MeeshyEdgeRailsData | undefined;
};

export function MeeshyEdgeRail({
  spec,
  side,
  onAction,
  onLongPress,
  custom,
  presentation = 'compact',
  visibility = 'shown',
  tone,
  edgeInset = R.defaultEdgeInset,
  safeInset = 0,
  clearance = MEESHY_EDGE_RAIL_NO_CLEARANCE,
  id,
  restoreFocusTo,
  data,
}: MeeshyEdgeRailProps) {
  const handlers = useHandlers({ onAction, onLongPress, custom });
  return (
    <Layer
      spec={spec}
      side={side}
      presentation={presentation}
      visibility={visibility}
      tone={tone}
      edgeInset={edgeInset}
      safeInset={safeInset}
      clearance={clearance}
      handlers={handlers}
      id={id}
      restoreFocusTo={restoreFocusTo}
      data={data}
    />
  );
}

export type MeeshyEdgeRailsProps = Omit<MeeshyEdgeRailProps, 'spec' | 'side' | 'clearance'> & {
  readonly leading?: MeeshyEdgeRailSpec | null | undefined;
  readonly trailing?: MeeshyEdgeRailSpec | null | undefined;
  readonly leadingClearance?: MeeshyEdgeRailClearance | undefined;
  readonly trailingClearance?: MeeshyEdgeRailClearance | undefined;
};

const isDemanded = (spec: MeeshyEdgeRailSpec | null | undefined, presentation: MeeshyEdgeRailsPresentation, visibility: MeeshyEdgeRailsVisibility): boolean =>
  (presentation === 'compact' ? meeshyEdgeRailWanted(spec, visibility) : meeshyEdgeRailNormalized(spec)) !== null;

export function MeeshyEdgeRails({
  leading,
  trailing,
  onAction,
  onLongPress,
  custom,
  presentation = 'compact',
  visibility = 'shown',
  tone,
  edgeInset = R.defaultEdgeInset,
  safeInset = 0,
  leadingClearance = MEESHY_EDGE_RAIL_NO_CLEARANCE,
  trailingClearance = MEESHY_EDGE_RAIL_NO_CLEARANCE,
  id,
  restoreFocusTo,
  data,
}: MeeshyEdgeRailsProps) {
  const handlers = useHandlers({ onAction, onLongPress, custom });
  const asked = isDemanded(leading, presentation, visibility) || isDemanded(trailing, presentation, visibility);
  const shared = { presentation, visibility, tone, edgeInset, safeInset, handlers, restoreFocusTo } as const;
  return (
    <div className="kit-rails" {...(id !== undefined && asked ? { id } : {})} {...data}>
      <Layer {...shared} spec={leading} side="leading" clearance={leadingClearance} />
      <Layer {...shared} spec={trailing} side="trailing" clearance={trailingClearance} />
    </div>
  );
}
