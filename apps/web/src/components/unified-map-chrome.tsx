import { memo, type ReactNode } from 'react';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { publicationKindTint, PUBLICATION_KINDS, type PublicationKind, type PublicationMode } from '@/lib/map/publications';
import type { PlaceTitle } from '@/lib/map/place-title';
import { chromeMounted, MAP_DENSITY, type MapSituation } from '@/lib/map/unified-map-chrome-law';
import type { MapLayer, MapNotice, MapStyle } from '@/lib/map/unified-map-rules';

import { Glyph, GlyphSvg, type GlyphShape } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { MeeshyChipRow, type MeeshyChip } from './kit/meeshy-chip-row';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyGlassGroup } from './kit/meeshy-glass-tone';
import { MeeshyNote } from './kit/meeshy-note';
import { UnifiedMapPlaceTitle } from './unified-map-place-title';
import { UnifiedMapSearchButton, UnifiedMapSearchField, UnifiedMapSearchResults, type UnifiedMapSearchModel } from './unified-map-search';

/**
 * **LE CHROME DE LA CARTE UNIFIÉE** (#22651, iso `UnifiedMapStageView.topChrome`, `UnifiedMapKindChips`,
 * `UnifiedMapNoticeStack` et `UnifiedMapFloatingButtons` d'iOS) — ce qui se pose PAR-DESSUS la carte plein écran :
 *
 * - en haut, le retour (fourni par l'écran), la capsule « (œil) N » — seulement si quelqu'un me voit, nommée « Visible
 *   par N personnes », et qui ouvre le partage de CELLES-LÀ —, la loupe qui se déplie en champ de recherche (#24047,
 *   `unified-map-search.tsx`), les quatre puces de type (la légende de la densité ET son filtre : chacune
 *   porte sa teinte et son nom, éteinte elle se barre et le lecteur d'écran le dit, jamais la couleur seule), puis les
 *   bannières par couche (hors ligne, échec avec Réessayer, position refusée) ; rien à dire, rien de monté (#21420) ;
 * - à droite, trois boutons de verre : l'affichage des publications (densité → épingles → liste), le fond de carte
 *   (plan → satellite ; le relief attend #22660), ma position. Chacun dit son état courant au lecteur d'écran.
 *
 * Des valeurs et des rappels : rien ici ne connaît le modèle de la carte.
 */

const KIND_KEY = { POST: 'map.kinds.POST', REEL: 'map.kinds.REEL', STORY: 'map.kinds.STORY', STATUS: 'map.kinds.STATUS' } as const satisfies Readonly<Record<PublicationKind, string>>;
const MODE_KEY = { density: 'map.publications.mode.density', pins: 'map.publications.mode.pins', list: 'map.publications.mode.list' } as const satisfies Readonly<Record<PublicationMode, string>>;
const STYLE_KEY = { standard: 'map.style.standard', satellite: 'map.style.satellite', relief: 'map.style.relief' } as const satisfies Readonly<Record<MapStyle, string>>;
const MODE_GLYPH: Readonly<Record<PublicationMode, GlyphShape>> = { density: UNIFIED_MAP_GLYPHS.dotsNine, pins: UNIFIED_MAP_GLYPHS.mapPin, list: UNIFIED_MAP_GLYPHS.listBullets };
const STYLE_GLYPH: Readonly<Record<MapStyle, GlyphShape>> = { standard: UNIFIED_MAP_GLYPHS.mapTrifold, satellite: UNIFIED_MAP_GLYPHS.globeHemisphereWest, relief: UNIFIED_MAP_GLYPHS.mapTrifold };
const LAYER_KEY = { people: 'positions.failed', publications: 'map.publications.failed' } as const satisfies Readonly<Record<MapLayer, string>>;

const SWATCH = 10;

const kindChips = (language: InterfaceLanguage): readonly MeeshyChip[] =>
  PUBLICATION_KINDS.map((kind) => ({
    id: kind,
    title: translateCircles(language, KIND_KEY[kind]),
    icon: <span aria-hidden="true" data-unified-map-swatch={kind} className="inline-block rounded-full" style={{ width: SWATCH, height: SWATCH, backgroundColor: publicationKindTint(kind) }} />,
    probe: { 'data-unified-map-chip': kind },
  }));

const isKind = (id: string): id is PublicationKind => PUBLICATION_KINDS.some((kind) => kind === id);

function viewersText(language: InterfaceLanguage, count: number): string {
  const form = new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other';
  return translateCircles(language, form === 'one' ? 'map.profile.sharedWith.one' : 'map.profile.sharedWith.other', { count: String(count) });
}

function noticeText(language: InterfaceLanguage, notice: MapNotice): string {
  if (notice.kind === 'offline') return translateCircles(language, 'positions.offline');
  if (notice.kind === 'locationRefused') return translateCircles(language, 'map.notice.locationRefused');
  return translateCircles(language, LAYER_KEY[notice.layer]);
}

const noticeKey = (notice: MapNotice): string => (notice.kind === 'layerFailed' ? `failed-${notice.layer}` : notice.kind);

export const UnifiedMapTopChrome = memo(function UnifiedMapTopChrome({
  language,
  back,
  viewers,
  onViewers,
  enabledKinds,
  onToggleKind,
  notices,
  onRetry,
  search,
  situation = 'rest',
  title = null,
}: {
  readonly language: InterfaceLanguage;
  readonly back: ReactNode;
  /** `null` : personne ne me voit, la capsule n'existe pas. */
  readonly viewers: number | null;
  readonly onViewers: () => void;
  readonly enabledKinds: ReadonlySet<PublicationKind>;
  readonly onToggleKind: (kind: PublicationKind) => void;
  readonly notices: readonly MapNotice[];
  readonly onRetry: (layer: MapLayer) => void;
  readonly search?: UnifiedMapSearchModel;
  readonly situation?: MapSituation;
  readonly title?: PlaceTitle | null;
}) {
  const searchOpen = search?.open === true;
  const titleSlot = title === null ? <span data-unified-map-title-slot="" className="flex-1" /> : <UnifiedMapPlaceTitle title={title} />;
  return (
    <div data-unified-map-top="" className="pointer-events-none absolute inset-x-0 top-0 z-20 grid gap-2 px-3 pt-safe">
      <div className="flex items-center gap-2 pt-2">
        <span className="pointer-events-auto">{back}</span>
        {searchOpen ? null : titleSlot}
        {viewers === null || !chromeMounted('viewersCapsule', situation) ? null : (
          <span data-map-fades="" className="pointer-events-auto grid">
            <button
              type="button"
              data-unified-map-viewers={String(viewers)}
              aria-label={viewersText(language, viewers)}
              onClick={onViewers}
              className="min-h-[44px] rounded-full transition-transform active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <MeeshyNote text={new Intl.NumberFormat(language).format(viewers)} form="live" kind="ok" lead={{ glyph: <Glyph name="eye" size={16} /> }} />
            </button>
          </span>
        )}
        {search === undefined ? null : (
          <>
            <span data-map-fades="" className={searchOpen ? 'hidden' : 'grid'}>
              <UnifiedMapSearchButton language={language} search={search} />
            </span>
            <UnifiedMapSearchField language={language} search={search} />
          </>
        )}
      </div>
      {searchOpen && title !== null ? <div className="flex">{titleSlot}</div> : null}
      {chromeMounted('kindChips', situation) ? (
        <div data-map-fades="" className="pointer-events-auto">
          <MeeshyChipRow
            chips={kindChips(language)}
            selection={PUBLICATION_KINDS.filter((kind) => enabledKinds.has(kind))}
            label={translateCircles(language, 'map.kinds.label')}
            mode="multiple"
            surface="theme"
            size="compact"
            onChange={(_next, tapped) => {
              if (isKind(tapped)) onToggleKind(tapped);
            }}
            data={{ 'data-unified-map-kinds': '' }}
          />
        </div>
      ) : null}
      {search === undefined ? null : <UnifiedMapSearchResults language={language} search={search} />}
      {notices.map((notice) => (
        <div key={noticeKey(notice)} data-unified-map-notice={noticeKey(notice)} className="pointer-events-auto">
          <MeeshyNote
            text={noticeText(language, notice)}
            form="banner"
            kind="warn"
            {...(notice.kind === 'layerFailed'
              ? {
                  action: (
                    <button type="button" onClick={() => onRetry(notice.layer)} className="btn-press min-h-[44px] rounded-card px-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: 'var(--color-brand)' }}>
                      {translateCircles(language, 'positions.retry')}
                    </button>
                  ),
                }
              : {})}
          />
        </div>
      ))}
    </div>
  );
});

export const UnifiedMapFloatingButtons = memo(function UnifiedMapFloatingButtons({
  language,
  mode,
  style,
  locationRefused,
  onCycleMode,
  onCycleStyle,
  onLocate,
  situation = 'rest',
}: {
  readonly language: InterfaceLanguage;
  readonly mode: PublicationMode;
  readonly style: MapStyle;
  readonly locationRefused: boolean;
  readonly onCycleMode: () => void;
  readonly onCycleStyle: () => void;
  readonly onLocate: () => void;
  readonly situation?: MapSituation;
}) {
  const shows = { mode: chromeMounted('modeButton', situation), style: chromeMounted('styleButton', situation), locate: chromeMounted('locateButton', situation) };
  if (!shows.mode && !shows.style && !shows.locate) return null;
  const size = MAP_DENSITY.chromeButton;
  const glyph = MAP_DENSITY.chromeGlyph;
  return (
    <MeeshyGlassGroup className="grid gap-2">
      {shows.mode ? (
        <MeeshyGlassButton
          size={size}
          tone="theme"
          label={translateCircles(language, 'map.button.mode')}
          value={translateCircles(language, MODE_KEY[mode])}
          glyph={<GlyphSvg glyph={MODE_GLYPH[mode]} size={glyph} />}
          onPress={onCycleMode}
          data={{ 'data-unified-map-button': 'mode', 'data-unified-map-mode': mode }}
        />
      ) : null}
      {shows.style ? (
        <MeeshyGlassButton
          size={size}
          tone="theme"
          label={translateCircles(language, 'map.button.style')}
          value={translateCircles(language, STYLE_KEY[style])}
          glyph={<GlyphSvg glyph={STYLE_GLYPH[style]} size={glyph} />}
          onPress={onCycleStyle}
          data={{ 'data-unified-map-button': 'style', 'data-unified-map-style': style }}
        />
      ) : null}
      {shows.locate ? (
        <MeeshyGlassButton
          size={size}
          tone="theme"
          label={translateCircles(language, locationRefused ? 'map.button.locateRefused' : 'map.button.locate')}
          glyph={<GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={glyph} />}
          onPress={onLocate}
          data={{ 'data-unified-map-button': 'locate' }}
        />
      ) : null}
    </MeeshyGlassGroup>
  );
});
