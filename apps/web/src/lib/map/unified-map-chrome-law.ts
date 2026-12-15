export const MAP_SITUATIONS = ['rest', 'personCard', 'selfCard', 'zone', 'search'] as const;
export type MapSituation = (typeof MAP_SITUATIONS)[number];

export function mapSituation({ showsCards, showsSelfCard, zoneOpen, searching }: { readonly showsCards: boolean; readonly showsSelfCard: boolean; readonly zoneOpen: boolean; readonly searching: boolean }): MapSituation {
  if (searching) return 'search';
  if (showsCards) return 'personCard';
  if (zoneOpen) return 'zone';
  return showsSelfCard ? 'selfCard' : 'rest';
}

export const CHROME_PARTS = ['placeTitle', 'closeButton', 'notices', 'viewersCapsule', 'searchButton', 'kindChips', 'rail', 'modeButton', 'styleButton', 'locateButton', 'zoomButtons'] as const;
export type ChromePart = (typeof CHROME_PARTS)[number];
export type ChromePresence = 'shown' | 'faded' | 'absent';

const ALWAYS_SHOWN: ReadonlySet<ChromePart> = new Set(['placeTitle', 'closeButton', 'notices']);
const KEPT_IN_SEARCH: ReadonlySet<ChromePart> = new Set(['searchButton', 'zoomButtons']);

const ABSENT: Readonly<Record<MapSituation, ReadonlySet<ChromePart>>> = {
  rest: new Set(),
  personCard: new Set(['rail', 'kindChips', 'modeButton', 'searchButton']),
  selfCard: new Set(['viewersCapsule']),
  zone: new Set(['rail', 'modeButton']),
  search: new Set(CHROME_PARTS.filter((part) => !ALWAYS_SHOWN.has(part) && !KEPT_IN_SEARCH.has(part))),
};

export function chromePresence({ part, situation, moving }: { readonly part: ChromePart; readonly situation: MapSituation; readonly moving: boolean }): ChromePresence {
  if (ALWAYS_SHOWN.has(part)) return 'shown';
  if (ABSENT[situation].has(part)) return 'absent';
  return moving ? 'faded' : 'shown';
}

export const chromeMounted = (part: ChromePart, situation: MapSituation): boolean => chromePresence({ part, situation, moving: false }) !== 'absent';

export const chromeFades = (part: ChromePart): boolean => !ALWAYS_SHOWN.has(part);

export const CHROME_FADE_OUT_MS = 120;
export const CHROME_FADE_IN_MS = 220;
export const PLACE_TITLE_FADE_MS = 200;

export const chromeFadeMs = (presence: ChromePresence): number => (presence === 'shown' ? CHROME_FADE_IN_MS : CHROME_FADE_OUT_MS);

export const MAP_DENSITY = {
  chromeButton: 36,
  chromeGlyph: 18,
  actionDisc: 36,
  actionLabel: 11,
  actionMinHeight: 56,
  cardAvatar: 40,
  cardBadge: 22,
  personRowHeight: 52,
  rowAvatar: 36,
  cardSpacing: 8,
  cardPadding: 12,
  target: 44,
} as const;
