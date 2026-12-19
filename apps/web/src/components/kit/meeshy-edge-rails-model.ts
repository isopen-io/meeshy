import type { ReactNode } from 'react';

import {
  impliedMeeshyGlassButtonKind,
  meeshyGlassButtonAccessibility,
  type MeeshyGlassButtonAccessibility,
  type MeeshyGlassButtonActivation,
  type MeeshyGlassButtonKind,
} from './meeshy-glass-button-recipe';
import type { MeeshyEdgeRailRole, MeeshyEdgeRailsVisibility } from './meeshy-edge-rails-recipe';

/**
 * K12 · MeeshyEdgeRails — LE CONTENU, LA PRÉSENCE ET L'ACTIVATION, EN VALEURS.
 *
 * Aucune vue ici : des valeurs comparables et des lois pures. `label` est la phrase
 * lue par le lecteur d'écran ; `title` le mot court affiché en libellé (par défaut
 * `label`, et `label` doit le contenir). Le glyphe est un dessin (`icon`, tenu STABLE
 * par l'hôte : il se compare par identité) ou un court texte (`glyph`, « Aa »).
 */
export type MeeshyEdgeRailItem = {
  readonly id: string;
  readonly label: string;
  readonly title?: string | undefined;
  readonly icon?: ReactNode;
  readonly glyph?: string | undefined;
  readonly isOn?: boolean | undefined;
  readonly role?: MeeshyEdgeRailRole | undefined;
  readonly activation?: MeeshyGlassButtonActivation | undefined;
  readonly value?: string | undefined;
  readonly hint?: string | undefined;
  readonly showsCarriedDot?: boolean | undefined;
  readonly isEnabled?: boolean | undefined;
  readonly isDimmed?: boolean | undefined;
  readonly longPressLabel?: string | undefined;
};

export type MeeshyEdgeRailEntry =
  | { readonly kind: 'item'; readonly item: MeeshyEdgeRailItem }
  | { readonly kind: 'divider' }
  | { readonly kind: 'custom'; readonly id: string };

export const meeshyEdgeRailEntryItem = (item: MeeshyEdgeRailItem): MeeshyEdgeRailEntry => ({ kind: 'item', item });
export const MEESHY_EDGE_RAIL_DIVIDER: MeeshyEdgeRailEntry = { kind: 'divider' };
export const meeshyEdgeRailEntryCustom = (id: string): MeeshyEdgeRailEntry => ({ kind: 'custom', id });

export type MeeshyEdgeRailSpec = {
  readonly name: string;
  readonly header?: string | undefined;
  readonly entries: readonly MeeshyEdgeRailEntry[];
  readonly foot?: readonly MeeshyEdgeRailItem[] | undefined;
};

export const meeshyEdgeRailDisplayTitle = (item: MeeshyEdgeRailItem): string => item.title ?? item.label;

export const meeshyEdgeRailLabelCoversTitle = (item: MeeshyEdgeRailItem): boolean =>
  item.title === undefined || item.label.toLocaleLowerCase().includes(item.title.toLocaleLowerCase());

export const meeshyEdgeRailEffectiveActivation = (item: MeeshyEdgeRailItem): MeeshyGlassButtonActivation | undefined => {
  if (item.activation !== undefined) return item.activation;
  return item.isOn === true ? { selected: true } : undefined;
};

export const meeshyEdgeRailIsLit = (item: MeeshyEdgeRailItem): boolean =>
  impliedMeeshyGlassButtonKind(meeshyEdgeRailEffectiveActivation(item)) === 'active';

export const meeshyEdgeRailDiscKind = (item: MeeshyEdgeRailItem): MeeshyGlassButtonKind => {
  if (meeshyEdgeRailIsLit(item)) return 'active';
  return item.role === 'destructive' ? 'destructive' : 'normal';
};

export const meeshyEdgeRailShowsDot = (item: MeeshyEdgeRailItem): boolean =>
  item.showsCarriedDot === true && item.value !== undefined && item.value !== '';

export const meeshyEdgeRailIsEnabled = (item: MeeshyEdgeRailItem): boolean => item.isEnabled !== false;

export const meeshyEdgeRailRowAccessibility = (item: MeeshyEdgeRailItem, hasLongPress: boolean): Omit<MeeshyGlassButtonAccessibility, 'title'> => {
  const { title: _tooltip, ...rest } = meeshyGlassButtonAccessibility({
    label: item.label,
    hint: item.hint,
    value: item.value,
    activation: meeshyEdgeRailEffectiveActivation(item),
    hasLongPress,
    longPressLabel: item.longPressLabel,
  });
  return rest;
};

export const meeshyEdgeRailCleanedEntries = (entries: readonly MeeshyEdgeRailEntry[]): readonly MeeshyEdgeRailEntry[] => {
  const kept = entries.reduce<readonly MeeshyEdgeRailEntry[]>((result, entry) => {
    if (entry.kind !== 'divider') return [...result, entry];
    const last = result[result.length - 1];
    return last === undefined || last.kind === 'divider' ? result : [...result, entry];
  }, []);
  const lastButton = kept.map((entry) => entry.kind).lastIndexOf('item');
  const lastCustom = kept.map((entry) => entry.kind).lastIndexOf('custom');
  return kept.slice(0, Math.max(lastButton, lastCustom) + 1);
};

export const meeshyEdgeRailButtonCount = (spec: MeeshyEdgeRailSpec): number =>
  meeshyEdgeRailCleanedEntries(spec.entries).filter((entry) => entry.kind !== 'divider').length;

export const meeshyEdgeRailDividerCount = (spec: MeeshyEdgeRailSpec): number =>
  meeshyEdgeRailCleanedEntries(spec.entries).filter((entry) => entry.kind === 'divider').length;

export const meeshyEdgeRailFootOf = (spec: MeeshyEdgeRailSpec): readonly MeeshyEdgeRailItem[] => spec.foot ?? [];

export const meeshyEdgeRailNormalized = (spec: MeeshyEdgeRailSpec | null | undefined): MeeshyEdgeRailSpec | null => {
  if (spec === null || spec === undefined || meeshyEdgeRailButtonCount(spec) === 0) return null;
  return { ...spec, entries: meeshyEdgeRailCleanedEntries(spec.entries), foot: meeshyEdgeRailFootOf(spec) };
};

export const meeshyEdgeRailWanted = (spec: MeeshyEdgeRailSpec | null | undefined, visibility: MeeshyEdgeRailsVisibility): MeeshyEdgeRailSpec | null =>
  visibility === 'hidden' ? null : meeshyEdgeRailNormalized(spec);

export type MeeshyEdgeRailCell = { readonly id: string; readonly entry: MeeshyEdgeRailEntry };

export const meeshyEdgeRailCells = (spec: MeeshyEdgeRailSpec): readonly MeeshyEdgeRailCell[] =>
  meeshyEdgeRailCleanedEntries(spec.entries).map((entry, index) => {
    if (entry.kind === 'item') return { id: entry.item.id, entry };
    return { id: entry.kind === 'custom' ? entry.id : `divider-${index}`, entry };
  });

export const meeshyEdgeRailReadingOrder = (spec: MeeshyEdgeRailSpec): readonly string[] => [
  ...(spec.header === undefined ? [] : ['header']),
  ...meeshyEdgeRailCells(spec).flatMap((cell) => (cell.entry.kind === 'divider' ? [] : [cell.id])),
  ...meeshyEdgeRailFootOf(spec).map((item) => item.id),
];

const activationEqual = (a: MeeshyGlassButtonActivation | undefined, b: MeeshyGlassButtonActivation | undefined): boolean => {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

export const meeshyEdgeRailItemsEqual = (a: MeeshyEdgeRailItem, b: MeeshyEdgeRailItem): boolean =>
  a === b ||
  (a.id === b.id &&
    a.label === b.label &&
    a.title === b.title &&
    Object.is(a.icon, b.icon) &&
    a.glyph === b.glyph &&
    a.isOn === b.isOn &&
    a.role === b.role &&
    activationEqual(a.activation, b.activation) &&
    a.value === b.value &&
    a.hint === b.hint &&
    a.showsCarriedDot === b.showsCarriedDot &&
    a.isEnabled === b.isEnabled &&
    a.isDimmed === b.isDimmed &&
    a.longPressLabel === b.longPressLabel);

const entriesEqual = (a: MeeshyEdgeRailEntry, b: MeeshyEdgeRailEntry): boolean => {
  if (a === b) return true;
  if (a.kind === 'item' && b.kind === 'item') return meeshyEdgeRailItemsEqual(a.item, b.item);
  if (a.kind === 'custom' && b.kind === 'custom') return a.id === b.id;
  return a.kind === b.kind;
};

const listsEqual = <T,>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean =>
  a.length === b.length && a.every((value, index) => same(value, b[index] as T));

export const meeshyEdgeRailSpecsEqual = (a: MeeshyEdgeRailSpec | null | undefined, b: MeeshyEdgeRailSpec | null | undefined): boolean => {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return (
    a.name === b.name &&
    a.header === b.header &&
    listsEqual(a.entries, b.entries, entriesEqual) &&
    listsEqual(a.foot ?? [], b.foot ?? [], meeshyEdgeRailItemsEqual)
  );
};

export type MeeshyEdgeRailsPhase = 'absent' | 'entering' | 'present' | 'leaving';

export type MeeshyEdgeRailsPresence<Content> = { readonly phase: MeeshyEdgeRailsPhase; readonly content: Content | null };

export const MEESHY_EDGE_RAILS_ABSENT = { phase: 'absent', content: null } as const;

export const meeshyEdgeRailsPresenceOf = <Content,>(wanted: Content | null): MeeshyEdgeRailsPresence<Content> =>
  wanted === null ? MEESHY_EDGE_RAILS_ABSENT : { phase: 'present', content: wanted };

export const meeshyEdgeRailsIsMounted = (presence: MeeshyEdgeRailsPresence<unknown>): boolean => presence.phase !== 'absent';
export const meeshyEdgeRailsIsAway = (presence: MeeshyEdgeRailsPresence<unknown>): boolean => presence.phase !== 'present';
export const meeshyEdgeRailsAcceptsTouch = meeshyEdgeRailsIsMounted;

export const meeshyEdgeRailsWants = <Content,>(
  presence: MeeshyEdgeRailsPresence<Content>,
  wanted: Content | null,
  same: (a: Content, b: Content) => boolean = Object.is,
): MeeshyEdgeRailsPresence<Content> => {
  if (wanted === null) {
    return presence.phase === 'entering' || presence.phase === 'present' ? { ...presence, phase: 'leaving' } : presence;
  }
  const content = presence.content !== null && same(presence.content, wanted) ? presence.content : wanted;
  if (presence.phase === 'absent') return { phase: 'entering', content };
  if (presence.phase === 'leaving') return { phase: 'present', content };
  return content === presence.content ? presence : { ...presence, content };
};

export const meeshyEdgeRailsSettled = <Content,>(presence: MeeshyEdgeRailsPresence<Content>): MeeshyEdgeRailsPresence<Content> =>
  presence.phase === 'entering' ? { ...presence, phase: 'present' } : presence;

export const meeshyEdgeRailsExited = <Content,>(presence: MeeshyEdgeRailsPresence<Content>): MeeshyEdgeRailsPresence<Content> =>
  presence.phase === 'leaving' ? MEESHY_EDGE_RAILS_ABSENT : presence;

export type MeeshyEdgeRailsHaptic = 'light' | 'medium';

export const performMeeshyEdgeRailsTrigger = (input: {
  readonly isEnabled: boolean;
  readonly haptic: MeeshyEdgeRailsHaptic;
  readonly play: (haptic: MeeshyEdgeRailsHaptic) => void;
  readonly action: () => void;
}): boolean => {
  if (!input.isEnabled) return false;
  input.play(input.haptic);
  input.action();
  return true;
};

export const meeshyEdgeRailStep = (input: { readonly key: string; readonly index: number; readonly count: number }): number | null => {
  const { key, index, count } = input;
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  if (index < 0) return key === 'ArrowDown' ? 0 : count - 1;
  return (index + (key === 'ArrowDown' ? 1 : -1) + count) % count;
};
