import type { CardMediaArrangement, CardMediaLayout } from '@/lib/export/message-card-arrangement';
import type { ImagerFacet, ImagerSection } from '@/lib/export/imager-facets';
import type { CardIdentity } from '@/lib/export/imager-identity';
import type { CardKind, CardKindBadge } from '@/lib/export/imager-kind';
import type { CardLinkForm } from '@/lib/export/imager-link';
import type { ImagerPart } from '@/lib/export/imager-parts';
import type { MessageCardToggle } from '@/lib/export/message-card-format';
import type { CardAspect, CardAuthorPlacement, CardHeaderOrientation, CardTilt } from '@/lib/export/message-card-frame';
import type { CardPart } from '@/lib/export/message-card-layout';
import type { CardAudioStyle } from '@/lib/export/message-card-media';
import type { CardDecor } from '@/lib/export/message-card-models';
import type { CardOutput } from '@/lib/export/message-card-output';
import { templateOf, type CardLinkId, type CardTypefaceId, type MessageCardTemplateId } from '@/lib/export/message-card-templates';
import { translateExportCard, type PlainExportCardKey } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * LES MOTS DE L'ATELIER (#25965) — un seul endroit dit quel mot nomme quel
 * réglage. « Lien » nomme une adresse, « Liaison » le trait entre la citation
 * et la réponse (`docs/product/imager-vue-finale.md` § 7).
 */
type Words<K extends string> = Readonly<Record<K, PlainExportCardKey>>;

export const SECTION_LABEL = {
  style: 'export.card.section.style',
  content: 'export.card.section.content',
  media: 'export.card.section.media',
  link: 'export.card.section.link',
  format: 'export.card.section.format',
} as const satisfies Words<ImagerSection>;

export const FACET_LABEL = {
  models: 'export.card.facet.models',
  palette: 'export.card.facet.palette',
  backdrop: 'export.card.facet.backdrop',
  typeface: 'export.card.facet.typeface',
  connector: 'export.card.facet.connector',
  decor: 'export.card.facet.decor',
  compose: 'export.card.facet.compose',
  kind: 'export.card.facet.kind',
  parts: 'export.card.facet.parts',
  names: 'export.card.facet.names',
  quotedName: 'export.card.facet.quotedName',
  signature: 'export.card.facet.signature',
  language: 'export.card.facet.language',
  mediaPlace: 'export.card.facet.place',
  arrangement: 'export.card.facet.arrangement',
  pick: 'export.card.facet.pick',
  framing: 'export.card.facet.framing',
  sound: 'export.card.facet.sound',
  clip: 'export.card.facet.clip',
  linkForm: 'export.card.facet.linkForm',
  linkPlace: 'export.card.facet.place',
  aspect: 'export.card.facet.aspect',
  header: 'export.card.facet.header',
  tilt: 'export.card.facet.tilt',
  scroll: 'export.card.facet.scroll',
} as const satisfies Words<ImagerFacet>;

/** Une partie peinte de la carte — le peintre nomme « link » la liaison, et « webLink » l'adresse. */
export const PART_LABEL = {
  header: 'export.card.facet.header',
  quote: 'export.card.part.quote',
  link: 'export.card.facet.connector',
  reply: 'export.card.part.reply',
  media: 'export.card.section.media',
  replies: 'export.card.part.replies',
  background: 'export.card.facet.backdrop',
  webLink: 'export.card.section.link',
  kind: 'export.card.facet.kind',
  author: 'export.card.facet.names',
  quotedAuthor: 'export.card.facet.quotedName',
} as const satisfies Words<CardPart>;

export const ELEMENT_LABEL = {
  quote: 'export.card.part.quote',
  text: 'export.card.part.text',
  media: 'export.card.section.media',
  link: 'export.card.section.link',
} as const satisfies Words<ImagerPart>;

export const TYPEFACE_LABEL = {
  rond: 'export.card.typeface.rond',
  didone: 'export.card.typeface.didone',
  plume: 'export.card.typeface.plume',
  affiche: 'export.card.typeface.affiche',
  futur: 'export.card.typeface.futur',
  machine: 'export.card.typeface.machine',
  marqueur: 'export.card.typeface.marqueur',
  systeme: 'export.card.typeface.systeme',
} as const satisfies Words<CardTypefaceId>;

export const CONNECTOR_LABEL = {
  orbite: 'export.card.link.orbite',
  filet: 'export.card.link.filet',
  guillemets: 'export.card.link.guillemets',
  fleche: 'export.card.link.fleche',
  bulles: 'export.card.link.bulles',
  fil: 'export.card.link.fil',
  silence: 'export.card.link.silence',
  points: 'export.card.link.points',
  losange: 'export.card.link.losange',
  asterisme: 'export.card.link.asterisme',
  double: 'export.card.link.double',
} as const satisfies Words<CardLinkId>;

export const OPTION_LABEL = {
  showConversationTitle: 'export.card.option.title',
  showDate: 'export.card.option.date',
  showTimes: 'export.card.option.times',
  showsMediaAuthor: 'export.card.media.author',
} as const satisfies Words<MessageCardToggle>;

export const IDENTITY_LABEL = {
  name: 'export.card.identity.name',
  handle: 'export.card.identity.handle',
  anonymous: 'export.card.anonymous',
  blur: 'export.card.identity.blur',
  strike: 'export.card.identity.strike',
  particles: 'export.card.identity.particles',
  hidden: 'export.card.identity.hidden',
} as const satisfies Words<CardIdentity>;

export const KIND_BADGE_LABEL = {
  none: 'export.card.badge.none',
  label: 'export.card.badge.label',
  icon: 'export.card.badge.icon',
  full: 'export.card.badge.full',
} as const satisfies Words<CardKindBadge>;

export const KIND_LABEL = {
  post: 'export.card.kind.post',
  reel: 'export.card.kind.reel',
  story: 'export.card.kind.story',
  mood: 'export.card.kind.mood',
  comment: 'export.card.kind.comment',
} as const satisfies Words<CardKind>;

export const ASPECT_LABEL = {
  auto: 'export.card.aspect.auto',
  story: 'export.card.aspect.story',
  portrait: 'export.card.aspect.portrait',
  square: 'export.card.aspect.square',
  landscape: 'export.card.aspect.landscape',
} as const satisfies Words<CardAspect>;

export const HEADER_LABEL = {
  horizontal: 'export.card.header.horizontal',
  letters: 'export.card.header.letters',
  up: 'export.card.header.up',
  down: 'export.card.header.down',
} as const satisfies Words<CardHeaderOrientation>;

export const AUTHORS_LABEL = {
  top: 'export.card.authorsAt.top',
  end: 'export.card.authorsAt.end',
} as const satisfies Words<CardAuthorPlacement>;

export const TILT_LABEL = {
  none: 'export.card.tilt.none',
  left: 'export.card.tilt.left',
  right: 'export.card.tilt.right',
} as const satisfies Words<CardTilt>;

export const DECOR_FRAME_LABEL = {
  none: 'export.card.decor.frame.none',
  panel: 'export.card.decor.frame.panel',
  border: 'export.card.decor.frame.border',
} as const satisfies Words<CardDecor['frame']>;

export const DECOR_ORNAMENT_LABEL = {
  none: 'export.card.decor.ornament.none',
  quoteMark: 'export.card.decor.ornament.quoteMark',
  accentRule: 'export.card.decor.ornament.accentRule',
} as const satisfies Words<CardDecor['ornament']>;

export const MEDIA_LAYOUT_LABEL = {
  above: 'export.card.media.layout.above',
  below: 'export.card.media.layout.below',
  left: 'export.card.media.layout.left',
  right: 'export.card.media.layout.right',
  backdrop: 'export.card.media.layout.backdrop',
} as const satisfies Words<CardMediaLayout>;

export const MEDIA_ARRANGEMENT_LABEL = {
  single: 'export.card.media.single',
  mosaic: 'export.card.media.mosaic',
  wave: 'export.card.media.wave',
  hero: 'export.card.media.hero',
  sine: 'export.card.media.sine',
} as const satisfies Words<CardMediaArrangement>;

export const AUDIO_STYLE_LABEL = {
  onde: 'export.card.audio.onde',
  spectre: 'export.card.audio.spectre',
  pastille: 'export.card.audio.pastille',
  etiquette: 'export.card.audio.etiquette',
} as const satisfies Words<CardAudioStyle>;

export const LINK_FORM_LABEL = {
  text: 'export.card.linkForm.text',
  chip: 'export.card.linkForm.chip',
  content: 'export.card.linkForm.content',
  card: 'export.card.linkForm.card',
  banner: 'export.card.linkForm.banner',
  backdrop: 'export.card.linkForm.backdrop',
} as const satisfies Words<CardLinkForm>;

export const OUTPUT_LABEL = {
  image: 'export.card.output.image',
  gif: 'export.card.output.gif',
  video: 'export.card.output.video',
} as const satisfies Words<CardOutput>;

export const templateLabel = (language: InterfaceLanguage, id: MessageCardTemplateId): string => {
  const template = templateOf(id);
  return `${template.palette.name} · ${translateExportCard(language, TYPEFACE_LABEL[template.typefaceId])} · ${translateExportCard(language, CONNECTOR_LABEL[template.link])}`;
};
