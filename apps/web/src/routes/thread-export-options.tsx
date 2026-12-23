import { useEffect, useRef, type ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';
import type { MeeshyChip } from '@/components/kit/meeshy-chip-row';
import { MeeshyColorDots } from '@/components/kit/meeshy-color-dots';
import { MeeshyLabeledSlider } from '@/components/kit/meeshy-labeled-slider';
import { BACKDROP_VISUAL, LINK_VISUAL, type ImagerCard } from '@/lib/export/imager-card';
import type { ImagerFacet } from '@/lib/export/imager-facets';
import { offeredIdentities, type CardIdentity } from '@/lib/export/imager-identity';
import { CARD_KIND_BADGES } from '@/lib/export/imager-kind';
import { CARD_LINK_PLACES } from '@/lib/export/imager-link';
import { offeredParts, togglePart, type ImagerPart } from '@/lib/export/imager-parts';
import { CARD_MEDIA_ARRANGEMENTS, CARD_MEDIA_LAYOUTS } from '@/lib/export/message-card-arrangement';
import type { MessageCardFormat, MessageCardToggle } from '@/lib/export/message-card-format';
import { CARD_ASPECTS, CARD_AUTHOR_PLACEMENTS, CARD_HEADER_ORIENTATIONS, CARD_TILTS } from '@/lib/export/message-card-frame';
import { FRAMING_ZOOM_MAX, FRAMING_ZOOM_MIN, isCenteredFraming, type CardFraming } from '@/lib/export/message-card-framing';
import { BACKDROP_VEIL_MAX } from '@/lib/export/message-card-layout';
import { CARD_AUDIO_STYLES } from '@/lib/export/message-card-media';
import { BUILT_IN_MODELS, CARD_DECOR_FRAMES, CARD_DECOR_ORNAMENTS, type CardModel } from '@/lib/export/message-card-models';
import type { CardSource } from '@/lib/export/message-card-paint';
import { SCROLL_SPEEDS, scrollDurationLabel, scrollSpeedLabel, type ScrollSpeed } from '@/lib/export/message-card-scroll';
import { CARD_PALETTE_IDS, CARD_PALETTES, CARD_TYPEFACE_IDS, CARD_TYPEFACES, templateOf, type CardLinkId, type CardPaletteId, type CardTypefaceId } from '@/lib/export/message-card-templates';
import { translateExportCard, type PlainExportCardKey } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spokenLanguageName } from '@/lib/view/language-name';

import type { ChosenBackdropHandle } from './thread-export-backdrop';
import { ClipOptions, type ClipDesk } from './thread-export-clip';
import type { FramingWay } from './thread-export-framing';
import {
  ASPECT_LABEL,
  AUDIO_STYLE_LABEL,
  AUTHORS_LABEL,
  CONNECTOR_LABEL,
  DECOR_FRAME_LABEL,
  DECOR_ORNAMENT_LABEL,
  ELEMENT_LABEL,
  FACET_LABEL,
  HEADER_LABEL,
  IDENTITY_LABEL,
  KIND_BADGE_LABEL,
  LINK_FORM_LABEL,
  MEDIA_ARRANGEMENT_LABEL,
  MEDIA_LAYOUT_LABEL,
  OPTION_LABEL,
  TILT_LABEL,
  TYPEFACE_LABEL,
} from './thread-export-labels';
import { ModelRow } from './thread-export-models';
import { chipsItem, OptionStrip, OptionTiles, type OptionGroup } from './thread-export-strip';
import { cssFontOf, LinkGlyph, type ThumbSource } from './thread-export-thumb';

/**
 * **CE QUE RÈGLE CHAQUE FACETTE** (#25965, `docs/product/imager-vue-finale.md`
 * § 2) — une facette, une ligne. Ce fichier ne décide pas de ce qui s'offre
 * (`lib/export/imager-facets.ts` le fait) : il dessine la facette ouverte, et
 * n'écrit que les choix qui ont un effet sur la carte montrée.
 */
export type FormatChoice = Partial<
  Pick<MessageCardFormat, 'aspect' | 'header' | 'authorsAt' | 'tilt' | 'decor' | 'mediaLayout' | 'mediaArrangement' | 'audioStyle' | 'linkForm' | 'linkPlace' | 'replyIdentity' | 'quotedIdentity' | 'kindBadge'>
>;

/** Le bureau du cadrage : le visuel cadré, et ce que ses boutons peuvent encore faire. */
export type FramingDesk = {
  readonly targets: readonly string[];
  readonly selected: string;
  readonly framing: CardFraming;
  readonly stuck: readonly FramingWay[];
  readonly onSelect: (id: string) => void;
  readonly onZoom: (zoom: number) => void;
  readonly onNudge: (way: FramingWay) => void;
  readonly onRecenter: () => void;
};

export type ImagerOptionsProps = {
  readonly language: InterfaceLanguage;
  readonly facet: ImagerFacet;
  readonly format: MessageCardFormat;
  readonly card: ImagerCard;
  /** Les éléments masqués. */
  readonly hidden: readonly ImagerPart[];
  readonly title: string | null;
  /** Un visuel gardé au moins dit qui l'a posté. */
  readonly hasMediaAuthors: boolean;
  /** Les liaisons de la maquette choisie. */
  readonly connectors: readonly CardLinkId[];
  readonly modelThumbs: (model: CardModel) => ThumbSource;
  readonly sourceOf: (id: string) => CardSource | null;
  readonly languages: readonly string[];
  readonly exportLanguage: string | null;
  readonly compose: ReactNode;
  readonly backdrop: ChosenBackdropHandle;
  readonly framing: FramingDesk;
  /** L'extrait du son ou de la vidéo que la sortie choisie joue, et son onde. */
  readonly clip: { readonly desk: ClipDesk; readonly peaks: readonly number[] };
  readonly speed: ScrollSpeed;
  readonly durationS: number | null;
  readonly onModel: (model: CardModel) => void;
  readonly onCombinations: () => void;
  readonly onTemplate: (part: { readonly palette?: CardPaletteId; readonly typeface?: CardTypefaceId; readonly link?: CardLinkId }) => void;
  readonly onChoice: (choice: FormatChoice) => void;
  readonly onToggle: (option: MessageCardToggle) => void;
  readonly onElement: (part: ImagerPart) => void;
  readonly onVisual: (id: string) => void;
  readonly onFrame: (id: string) => void;
  readonly onLanguage: (language: string | null) => void;
  readonly onSpeed: (speed: ScrollSpeed) => void;
};

type Words<K extends string> = Readonly<Record<K, PlainExportCardKey>>;

export function ImagerOptions(props: ImagerOptionsProps) {
  const { language, facet, format, card } = props;
  const t = (key: PlainExportCardKey) => translateExportCard(language, key);

  /** Un choix parmi plusieurs : une puce par valeur, la courante allumée. */
  const oneOf = <K extends string>(id: string, probe: string, values: readonly K[], words: Words<K>, current: K, pick: (value: K) => void, label = t(FACET_LABEL[facet])): OptionGroup => ({
    id,
    label,
    mode: 'single',
    chips: values.map((value) => ({ id: value, title: t(words[value]), probe: { [`data-export-${probe}`]: value } })),
    selection: [current],
    onTap: (tapped) => {
      const value = values.find((candidate) => candidate === tapped);
      if (value !== undefined) pick(value);
    },
  });
  const switches = (id: string, options: readonly MessageCardToggle[], label = t(FACET_LABEL[facet])): OptionGroup => ({
    id,
    label,
    mode: 'multiple',
    chips: options.map((option) => ({ id: option, title: t(OPTION_LABEL[option]), probe: { 'data-export-option': option } })),
    selection: options.filter((option) => format[option]),
    onTap: (tapped) => {
      const option = options.find((candidate) => candidate === tapped);
      if (option !== undefined) props.onToggle(option);
    },
  });
  /** Comment un bloc nomme son auteur. Sans pseudo connu, le choix « Pseudo » ne s'offre pas : le nom en tient lieu. */
  const identities = (id: string, handle: string | null, current: CardIdentity, pick: (identity: CardIdentity) => void): OptionGroup => {
    const offered = offeredIdentities(handle);
    return oneOf(id, 'identity', offered, IDENTITY_LABEL, offered.includes(current) ? current : 'name', pick);
  };
  const strip = (...groups: readonly OptionGroup[]) => <OptionStrip name={facet} items={groups.filter((group) => group.chips.length > 0).map(chipsItem)} />;
  const reframe = (id: string): OptionGroup => ({
    id: 'reframe',
    label: t('export.card.facet.framing'),
    mode: 'actions',
    chips: card.framable.includes(id) ? [{ id, title: t('export.card.facet.framing'), kind: 'action', icon: <GlyphSvg glyph={EXPORT_CARD_GLYPHS.frameCorners} size={18} />, probe: { 'data-export-reframe': id } }] : [],
    selection: [],
    onTap: props.onFrame,
  });

  switch (facet) {
    case 'models':
      return (
        <OptionStrip
          name={facet}
          items={[{ id: 'models', node: <ModelRow language={language} models={BUILT_IN_MODELS} selected={format.model} sourceOf={props.modelThumbs} onPick={props.onModel} onCombinations={props.onCombinations} /> }]}
        />
      );
    case 'palette':
      return (
        <div data-export-options={facet} className="w-full px-3">
          <MeeshyColorDots
            label={t(FACET_LABEL.palette)}
            layout="row"
            size={32}
            tone="theme"
            dots={CARD_PALETTE_IDS.map((id) => ({ id, name: CARD_PALETTES[id].name, fill: { gradient: CARD_PALETTES[id].background.map(([, color]) => color) }, data: { 'data-export-palette': id } }))}
            selection={templateOf(format.template).paletteId}
            onSelect={(id) => {
              const palette = CARD_PALETTE_IDS.find((candidate) => candidate === id);
              if (palette !== undefined) props.onTemplate({ palette });
            }}
          />
        </div>
      );
    case 'typeface':
      return (
        <OptionStrip
          name={facet}
          items={[
            {
              id: facet,
              node: (
                <OptionTiles
                  label={t(FACET_LABEL.typeface)}
                  exclusive
                  tiles={CARD_TYPEFACE_IDS.map((id) => ({
                    id,
                    label: t(TYPEFACE_LABEL[id]),
                    caption: t(TYPEFACE_LABEL[id]),
                    pressed: templateOf(format.template).typefaceId === id,
                    data: { 'data-export-typeface': id },
                    face: (
                      <span className="grid place-items-center rounded-field" style={{ width: 52, height: 44, backgroundColor: REST_FILL, ...cssFontOf(CARD_TYPEFACES[id].replyFont, 24) }}>
                        Aa
                      </span>
                    ),
                  }))}
                  onTap={(id) => {
                    const typeface = CARD_TYPEFACE_IDS.find((candidate) => candidate === id);
                    if (typeface !== undefined) props.onTemplate({ typeface });
                  }}
                />
              ),
            },
          ]}
        />
      );
    case 'connector':
      return (
        <OptionStrip
          name={facet}
          items={[
            {
              id: facet,
              node: (
                <OptionTiles
                  label={t(FACET_LABEL.connector)}
                  exclusive
                  tiles={props.connectors.map((id) => ({
                    id,
                    label: t(CONNECTOR_LABEL[id]),
                    caption: t(CONNECTOR_LABEL[id]),
                    pressed: templateOf(format.template).link === id,
                    data: { 'data-export-link': id },
                    face: <LinkGlyph link={id} palette={templateOf(format.template).paletteId} />,
                  }))}
                  onTap={(id) => {
                    const link = props.connectors.find((candidate) => candidate === id);
                    if (link !== undefined) props.onTemplate({ link });
                  }}
                />
              ),
            },
          ]}
        />
      );
    case 'backdrop':
      return <BackdropOptions language={language} backdrop={props.backdrop} reframe={reframe(BACKDROP_VISUAL)} />;
    case 'decor': {
      const centred: OptionGroup = {
        id: 'decor-align',
        label: t(FACET_LABEL.decor),
        mode: 'multiple',
        chips: [{ id: 'center', title: t('export.card.decor.center'), probe: { 'data-export-decor-center': '' } }],
        selection: format.decor.alignment === 'center' ? ['center'] : [],
        onTap: () => props.onChoice({ decor: { ...format.decor, alignment: format.decor.alignment === 'center' ? 'start' : 'center' } }),
      };
      return strip(
        centred,
        oneOf('decor-frame', 'decor-frame', CARD_DECOR_FRAMES, DECOR_FRAME_LABEL, format.decor.frame, (frame) => props.onChoice({ decor: { ...format.decor, frame } })),
        oneOf('decor-ornament', 'decor-ornament', CARD_DECOR_ORNAMENTS, DECOR_ORNAMENT_LABEL, format.decor.ornament, (ornament) => props.onChoice({ decor: { ...format.decor, ornament } })),
      );
    }
    case 'compose':
      return <>{props.compose}</>;
    case 'parts': {
      const elements: OptionGroup = {
        id: 'elements',
        label: t(FACET_LABEL.parts),
        mode: 'multiple',
        chips: elementChips(card.present, props.hidden, t),
        selection: card.visible,
        onTap: (tapped) => {
          const part = card.present.find((candidate) => candidate === tapped);
          if (part !== undefined) props.onElement(part);
        },
      };
      return strip(elements, switches('details', [...(props.title === null ? [] : (['showConversationTitle'] as const)), 'showDate', 'showTimes'], t('export.card.options')));
    }
    case 'kind':
      return strip(oneOf('kindBadge', 'kind-badge', CARD_KIND_BADGES, KIND_BADGE_LABEL, format.kindBadge, (kindBadge) => props.onChoice({ kindBadge })));
    case 'quotedName': {
      const quoted = card.subject.quoted ?? card.subject.followUps?.[0] ?? null;
      return strip(identities('quotedIdentity', quoted?.handle ?? null, format.quotedIdentity, (quotedIdentity) => props.onChoice({ quotedIdentity })));
    }
    case 'names': {
      const signed: readonly MessageCardToggle[] = props.hasMediaAuthors && format.mediaLayout !== 'backdrop' ? ['showsMediaAuthor'] : [];
      return strip(
        identities('replyIdentity', card.subject.reply.handle, format.replyIdentity, (replyIdentity) => props.onChoice({ replyIdentity })),
        switches('names', signed, t('export.card.options')),
      );
    }
    case 'signature':
      return strip(oneOf('authorsAt', 'authors-at', CARD_AUTHOR_PLACEMENTS, AUTHORS_LABEL, format.authorsAt, (authorsAt) => props.onChoice({ authorsAt })));
    case 'language':
      return strip({
        id: 'language',
        label: t('export.card.language'),
        mode: 'single',
        chips: [
          { id: AS_READ, title: t('export.card.language.asRead'), probe: { 'data-export-language': '' } },
          ...props.languages.map((code): MeeshyChip => ({ id: code, title: spokenLanguageName(code), probe: { 'data-export-language': code } })),
        ],
        selection: [props.exportLanguage ?? AS_READ],
        onTap: (tapped) => props.onLanguage(tapped === AS_READ ? null : tapped),
      });
    case 'mediaPlace':
      return strip(oneOf('mediaLayout', 'media-layout', card.visuals.some((visual) => visual.kept) ? CARD_MEDIA_LAYOUTS : SOUND_LAYOUTS, MEDIA_LAYOUT_LABEL, format.mediaLayout, (mediaLayout) => props.onChoice({ mediaLayout }), t('export.card.media.layout')));
    case 'arrangement':
      return strip(oneOf('mediaArrangement', 'media-arrangement', CARD_MEDIA_ARRANGEMENTS, MEDIA_ARRANGEMENT_LABEL, format.mediaArrangement, (mediaArrangement) => props.onChoice({ mediaArrangement })));
    case 'pick':
      return (
        <OptionStrip
          name={facet}
          items={[
            {
              id: facet,
              node: (
                <OptionTiles
                  label={t(card.exclusive ? 'export.card.media.featured' : 'export.card.facet.pick')}
                  exclusive={card.exclusive}
                  tiles={card.visuals.map((visual, index) => ({
                    id: visual.id,
                    label: translateExportCard(language, 'export.card.media.featured.item', { index: String(index + 1) }),
                    pressed: card.exclusive ? visual.id === card.featured : visual.kept,
                    data: { [card.exclusive ? 'data-export-featured' : 'data-export-visual']: visual.id },
                    face: <VisualThumb source={props.sourceOf(visual.id)} dimmed={!visual.kept} />,
                  }))}
                  onTap={props.onVisual}
                />
              ),
            },
          ]}
        />
      );
    case 'framing':
      return <FramingOptions language={language} desk={props.framing} sourceOf={props.sourceOf} />;
    case 'sound':
      return strip(oneOf('audioStyle', 'audio-style', CARD_AUDIO_STYLES, AUDIO_STYLE_LABEL, format.audioStyle, (audioStyle) => props.onChoice({ audioStyle }), t('export.card.audio.style')));
    case 'clip':
      return <ClipOptions language={language} desk={props.clip.desk} peaks={props.clip.peaks} />;
    case 'linkForm':
      return card.link === null ? null : strip(oneOf('linkForm', 'link-form', card.link.forms, LINK_FORM_LABEL, card.link.form, (linkForm) => props.onChoice({ linkForm })), reframe(LINK_VISUAL));
    case 'linkPlace':
      return strip(oneOf('linkPlace', 'link-place', CARD_LINK_PLACES, MEDIA_LAYOUT_LABEL, format.linkPlace, (linkPlace) => props.onChoice({ linkPlace })));
    case 'aspect':
      return strip(oneOf('aspect', 'aspect', CARD_ASPECTS, ASPECT_LABEL, format.aspect, (aspect) => props.onChoice({ aspect }), t('export.card.aspect')));
    case 'header':
      return strip(oneOf('header', 'header', CARD_HEADER_ORIENTATIONS, HEADER_LABEL, format.header, (header) => props.onChoice({ header }), t('export.card.header')));
    case 'tilt':
      return strip(oneOf('tilt', 'tilt', CARD_TILTS, TILT_LABEL, format.tilt, (tilt) => props.onChoice({ tilt }), t('export.card.tilt')));
    case 'scroll':
      return <ScrollOptions language={language} speed={props.speed} durationS={props.durationS} onSpeed={props.onSpeed} />;
  }
}

/** Un son seul n'a pas de côté : il se pose au-dessus, en dessous, ou emplit la carte. */
const SOUND_LAYOUTS = ['above', 'below', 'backdrop'] as const;
const AS_READ = 'as-read';
const REST_FILL = 'color-mix(in srgb, var(--color-ios-ink) 7%, transparent)';

/** Une puce par élément présent ; le dernier du corps ne se retire pas, et le dit. */
const elementChips = (present: readonly ImagerPart[], hidden: readonly ImagerPart[], t: (key: PlainExportCardKey) => string): readonly MeeshyChip[] => {
  const free = offeredParts(present);
  return present.map((part) => {
    const locked = !free.includes(part) || togglePart(present, hidden, part) === hidden;
    return { id: part, title: t(ELEMENT_LABEL[part]), probe: { 'data-export-element': part }, ...(locked ? { disabled: true, hint: t('export.card.parts.last') } : {}) };
  });
};

const pixelSize = (source: CardSource): { readonly width: number; readonly height: number } => {
  const numeric = (value: unknown): number => (typeof value === 'number' ? value : 0);
  return {
    width: numeric(source.videoWidth) > 0 ? numeric(source.videoWidth) : numeric(source.width),
    height: numeric(source.videoHeight) > 0 ? numeric(source.videoHeight) : numeric(source.height),
  };
};

const VISUAL_SIDE = 56;

/** La vignette d'un visuel, peinte depuis les pixels déjà décodés pour la carte — aucun second téléchargement. */
function VisualThumb({ source, dimmed = false }: { readonly source: CardSource | null; readonly dimmed?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (element === null || source === null) return;
    const ctx = (() => {
      try {
        return element.getContext('2d');
      } catch {
        return null;
      }
    })();
    const size = pixelSize(source);
    if (ctx === null || size.width <= 0 || size.height <= 0) return;
    const scale = Math.max(element.width / size.width, element.height / size.height);
    ctx.drawImage(source, (element.width - size.width * scale) / 2, (element.height - size.height * scale) / 2, size.width * scale, size.height * scale);
  }, [source]);
  return (
    <span className="relative block">
      <canvas ref={canvas} width={VISUAL_SIDE * 2} height={VISUAL_SIDE * 2} className="block rounded-field" style={{ width: VISUAL_SIDE, height: VISUAL_SIDE, backgroundColor: REST_FILL, opacity: dimmed ? 0.35 : 1 }} />
      {dimmed ? <Glyph name="eyeSlash" size={18} className="absolute inset-0 m-auto" style={{ color: 'var(--color-ios-ink)' }} /> : null}
    </span>
  );
}

function BackdropOptions({ language, backdrop, reframe }: { readonly language: InterfaceLanguage; readonly backdrop: ChosenBackdropHandle; readonly reframe: OptionGroup }) {
  const input = useRef<HTMLInputElement>(null);
  const t = (key: PlainExportCardKey) => translateExportCard(language, key);
  const chosen = backdrop.backdrop !== null;
  const choose: OptionGroup = {
    id: 'backdrop',
    label: t('export.card.facet.backdrop'),
    mode: 'actions',
    chips: [{ id: 'pick', title: t(chosen ? 'export.card.backdrop.change' : 'export.card.backdrop.pick'), kind: 'action', icon: <Glyph name="image" size={18} />, probe: { 'data-export-backdrop-pick': '' } }],
    selection: [],
    onTap: () => input.current?.click(),
  };
  const remove: OptionGroup = {
    id: 'backdrop-remove',
    label: t('export.card.backdrop.remove'),
    mode: 'actions',
    chips: [{ id: 'remove', title: t('export.card.backdrop.remove'), kind: 'action', icon: <Glyph name="x" size={16} />, probe: { 'data-export-backdrop-remove': '' } }],
    selection: [],
    onTap: backdrop.remove,
  };
  const veil = (
    <div data-export-backdrop-veil="" className="shrink-0" style={{ width: 168 }}>
      <MeeshyLabeledSlider
        label={t('export.card.backdrop.veil')}
        value={backdrop.veil}
        valueText={new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(backdrop.veil)}
        min={0}
        max={BACKDROP_VEIL_MAX}
        step={0.05}
        onChange={backdrop.setVeil}
      />
    </div>
  );
  const failure = (
    <p role="alert" data-export-backdrop-failed="" className="shrink-0 text-caption" style={{ color: 'var(--color-error)' }}>
      {t('export.card.backdrop.failed')}
    </p>
  );
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*,video/*"
        hidden
        data-export-backdrop-file=""
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file !== undefined) backdrop.pick(file);
        }}
      />
      <OptionStrip
        name="backdrop"
        items={[
          chipsItem(choose),
          ...(backdrop.failed ? [{ id: 'failed', node: failure }] : []),
          ...(chosen ? [{ id: 'veil', node: veil }, ...(reframe.chips.length === 0 ? [] : [chipsItem(reframe)]), chipsItem(remove)] : []),
        ]}
      />
    </>
  );
}

const WAY_GLYPH = { up: 'arrowUp', down: 'arrowDown', left: 'arrowLeft', right: 'arrowRight' } as const;
const WAY_LABEL = { up: 'export.card.header.up', down: 'export.card.header.down', left: 'export.card.framing.left', right: 'export.card.framing.right' } as const satisfies Words<FramingWay>;
const WAYS: readonly FramingWay[] = ['left', 'right', 'up', 'down'];

function FramingOptions({ language, desk, sourceOf }: { readonly language: InterfaceLanguage; readonly desk: FramingDesk; readonly sourceOf: (id: string) => CardSource | null }) {
  const t = (key: PlainExportCardKey) => translateExportCard(language, key);
  const targets = {
    id: 'framing-targets',
    node: (
      <OptionTiles
        label={t('export.card.facet.pick')}
        exclusive
        tiles={desk.targets.map((id, index) => ({
          id,
          label: translateExportCard(language, 'export.card.media.featured.item', { index: String(index + 1) }),
          pressed: id === desk.selected,
          data: { 'data-export-framed': id },
          face: <VisualThumb source={sourceOf(id)} />,
        }))}
        onTap={desk.onSelect}
      />
    ),
  };
  const zoom = {
    id: 'framing-zoom',
    node: (
      <div data-export-framing-zoom="" className="shrink-0" style={{ width: 168 }}>
        <MeeshyLabeledSlider
          label={t('export.card.framing.zoom')}
          value={desk.framing.zoom}
          valueText={`×${new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(desk.framing.zoom)}`}
          min={FRAMING_ZOOM_MIN}
          max={FRAMING_ZOOM_MAX}
          step={0.1}
          neutral={FRAMING_ZOOM_MIN}
          onChange={desk.onZoom}
        />
      </div>
    ),
  };
  const moves: OptionGroup = {
    id: 'framing-moves',
    label: t('export.card.facet.framing'),
    mode: 'actions',
    chips: WAYS.map((way) => ({ id: way, title: '', accessibilityLabel: t(WAY_LABEL[way]), kind: 'action', disabled: desk.stuck.includes(way), icon: <GlyphSvg glyph={EXPORT_CARD_GLYPHS[WAY_GLYPH[way]]} size={18} />, probe: { 'data-export-framing-move': way } })),
    selection: [],
    onTap: (tapped) => {
      const way = WAYS.find((candidate) => candidate === tapped);
      if (way !== undefined) desk.onNudge(way);
    },
  };
  const recenter: OptionGroup = {
    id: 'framing-recenter',
    label: t('export.card.framing.recenter'),
    mode: 'actions',
    chips: [{ id: 'recenter', title: t('export.card.framing.recenter'), kind: 'action', disabled: isCenteredFraming(desk.framing), probe: { 'data-export-framing-recenter': '' } }],
    selection: [],
    onTap: desk.onRecenter,
  };
  return <OptionStrip name="framing" items={[...(desk.targets.length > 1 ? [targets] : []), zoom, chipsItem(moves), chipsItem(recenter)]} />;
}

function ScrollOptions({ language, speed, durationS, onSpeed }: { readonly language: InterfaceLanguage; readonly speed: ScrollSpeed; readonly durationS: number | null; readonly onSpeed: (speed: ScrollSpeed) => void }) {
  const speeds: OptionGroup = {
    id: 'scroll',
    label: translateExportCard(language, 'export.card.scroll.speed'),
    mode: 'single',
    chips: SCROLL_SPEEDS.map((candidate) => ({ id: String(candidate), title: scrollSpeedLabel(candidate, language), probe: { 'data-export-scroll-speed': String(candidate) } })),
    selection: [String(speed)],
    onTap: (tapped) => {
      const next = SCROLL_SPEEDS.find((candidate) => String(candidate) === tapped);
      if (next !== undefined) onSpeed(next);
    },
  };
  const length = durationS === null ? null : scrollDurationLabel(durationS, language);
  return (
    <OptionStrip
      name="scroll"
      items={[
        ...(length === null
          ? []
          : [
              {
                id: 'duration',
                node: (
                  <p data-export-scroll-duration="" className="shrink-0 text-caption font-semibold tabular-nums" aria-label={`${translateExportCard(language, 'export.card.scroll.duration')} ${length}`} style={{ color: 'var(--color-ios-ink)' }}>
                    {length}
                  </p>
                ),
              },
            ]),
        chipsItem(speeds),
      ]}
    />
  );
}
