import type { SafeStorage } from '@/lib/storage';

import { MESSAGE_CARD_FORMAT_KEY, registerDefaultFormatReader } from './default-format-probe';
import {
  CARD_ASPECTS,
  CARD_AUTHOR_PLACEMENTS,
  CARD_HEADER_ORIENTATIONS,
  CARD_TILTS,
  type CardAspect,
  type CardAuthorPlacement,
  type CardHeaderOrientation,
  type CardTilt,
} from './message-card-frame';
import {
  CARD_MEDIA_ARRANGEMENTS,
  CARD_MEDIA_LAYOUTS,
  DEFAULT_MEDIA_ARRANGEMENT,
  DEFAULT_MEDIA_LAYOUT,
  LEGACY_MEDIA_STYLES,
  type CardMediaArrangement,
  type CardMediaLayout,
} from './message-card-arrangement';
import { CARD_LINK_FORMS, CARD_LINK_PLACES, DEFAULT_LINK_FORM, DEFAULT_LINK_PLACE, type CardLinkForm, type CardLinkPlace } from './imager-link';
import { CARD_IDENTITIES, DEFAULT_IDENTITY, identityOfLegacy, type CardIdentity } from './imager-identity';
import { CARD_KIND_BADGES, DEFAULT_KIND_BADGE, type CardKindBadge } from './imager-kind';
import { CARD_AUDIO_STYLES, DEFAULT_AUDIO_STYLE, type CardAudioStyle } from './message-card-media';
import { CARD_DECOR_ALIGNMENTS, CARD_DECOR_FRAMES, CARD_DECOR_ORNAMENTS, NO_DECOR, isValidModelId, type CardDecor } from './message-card-models';
import { DEFAULT_TEMPLATE_ID, parseTemplateId, type MessageCardTemplateId } from './message-card-templates';

/**
 * **LE FORMAT D'UNE CARTE D'EXPORT** — ce que l'exportateur choisit de
 * MONTRER, parmi ce qui existe déjà : le template, le format de l'image, le
 * cadre (onglet Frame), le titre de la conversation, les noms des auteurs (ou
 * leur anonymat, ou leur pseudo), la date, l'heure des messages, et la façon de
 * représenter les médias. L'atelier « Imagine » est un composer simplifié : il
 * ne crée aucun contenu, il choisit l'affichage.
 *
 * COMMENT UN AUTEUR SE NOMME se choisit par bloc (`imager-identity.ts`) —
 * l'auteur du message cité, celui de la réponse : son nom, son pseudo, Anonyme,
 * un masque, ou rien. Le filigrane n'y touche jamais : il signe toujours la
 * carte du pseudo de qui l'exporte. Un format enregistré avant ces traitements
 * portait trois bascules (`showAuthors`, `anonymize…`, `usePseudonyms`) : il se
 * relit, et se réécrit sous sa forme nouvelle.
 *
 * UN FORMAT PAR DÉFAUT, ENREGISTRÉ SUR L'APPAREIL, sert « Imager rapide » :
 * toute carte suivante part dans ce format, sans passer par les options. Il
 * vit dans le stockage local (une préférence de présentation, aucun
 * contenu), relu et VALIDÉ à chaque lecture : une valeur abîmée retombe sur
 * « aucun défaut », jamais sur une exception ; un défaut enregistré avant
 * l'onglet Frame se relit, complété des réglages par défaut.
 *
 * LES MÉDIAS (#9236) : leur PLACE (`mediaLayout`), leur DISPOSITION
 * (`mediaArrangement`) et le nom de qui les a postés (`showsMediaAuthor`) —
 * les clés et les valeurs d'iOS (`MessageCardFormat.swift`). Une disposition
 * d'avant (`mediaStyle`) se relit au-dessus de la réponse ; l'ancienne
 * POSITION « mosaic » d'iOS aussi, en mosaïque. Le visuel CHOISI ne s'enregistre
 * pas : il est propre à un contenu.
 */

export type MessageCardFormat = {
  readonly template: MessageCardTemplateId;
  readonly showConversationTitle: boolean;
  readonly showDate: boolean;
  /** Comment se nomme l'auteur de la réponse, et celui de la citation. */
  readonly replyIdentity: CardIdentity;
  readonly quotedIdentity: CardIdentity;
  /** Le type du contenu, en tête de carte — rien par défaut. */
  readonly kindBadge: CardKindBadge;
  readonly aspect: CardAspect;
  readonly header: CardHeaderOrientation;
  readonly authorsAt: CardAuthorPlacement;
  readonly tilt: CardTilt;
  readonly showTimes: boolean;
  readonly mediaLayout: CardMediaLayout;
  readonly mediaArrangement: CardMediaArrangement;
  readonly showsMediaAuthor: boolean;
  readonly audioStyle: CardAudioStyle;
  /** La forme et la place d'un lien (#25964) — un défaut d'avant se relit en carte, sous le texte. */
  readonly linkForm: CardLinkForm;
  readonly linkPlace: CardLinkPlace;
  /** La maquette dont le format est habillé (#18673) — `null` : une combinaison libre. */
  readonly model: string | null;
  readonly decor: CardDecor;
};

export type MessageCardToggle = 'showConversationTitle' | 'showDate' | 'showTimes' | 'showsMediaAuthor';

/** Les bascules d'origine : un défaut enregistré les porte toutes, sinon il est abîmé. */
const FIRST_TOGGLES = ['showConversationTitle', 'showDate'] as const;
const LEGACY_NAMING = ['showAuthors', 'anonymizeQuoted', 'anonymizeReply'] as const;
const TOGGLES: readonly MessageCardToggle[] = [...FIRST_TOGGLES, 'showTimes', 'showsMediaAuthor'];

export const INITIAL_MESSAGE_CARD_FORMAT: MessageCardFormat = {
  template: DEFAULT_TEMPLATE_ID,
  showConversationTitle: false,
  showDate: false,
  replyIdentity: DEFAULT_IDENTITY,
  quotedIdentity: DEFAULT_IDENTITY,
  kindBadge: DEFAULT_KIND_BADGE,
  aspect: 'auto',
  header: 'horizontal',
  authorsAt: 'top',
  tilt: 'none',
  showTimes: false,
  mediaLayout: DEFAULT_MEDIA_LAYOUT,
  mediaArrangement: DEFAULT_MEDIA_ARRANGEMENT,
  showsMediaAuthor: false,
  audioStyle: DEFAULT_AUDIO_STYLE,
  linkForm: DEFAULT_LINK_FORM,
  linkPlace: DEFAULT_LINK_PLACE,
  model: null,
  decor: NO_DECOR,
};

export { MESSAGE_CARD_FORMAT_KEY };

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;

/** Les deux traitements d'un format enregistré — `null` : il est abîmé. */
function namingOf(record: Readonly<Record<string, unknown>>): Pick<MessageCardFormat, 'replyIdentity' | 'quotedIdentity'> | null {
  if (record['replyIdentity'] !== undefined || record['quotedIdentity'] !== undefined) {
    return { replyIdentity: oneOf(CARD_IDENTITIES, record['replyIdentity'], 'anonymous'), quotedIdentity: oneOf(CARD_IDENTITIES, record['quotedIdentity'], 'anonymous') };
  }
  if (!LEGACY_NAMING.every((toggle) => typeof record[toggle] === 'boolean')) return null;
  const legacy = { showAuthors: record['showAuthors'] === true, usePseudonyms: record['usePseudonyms'] === true };
  return {
    replyIdentity: identityOfLegacy({ ...legacy, anonymized: record['anonymizeReply'] === true }),
    quotedIdentity: identityOfLegacy({ ...legacy, anonymized: record['anonymizeQuoted'] === true }),
  };
}

export function parseMessageCardFormat(raw: string | null): MessageCardFormat | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    const template = parseTemplateId(record['template']);
    const naming = namingOf(record);
    if (template === null || naming === null || !FIRST_TOGGLES.every((toggle) => typeof record[toggle] === 'boolean')) return null;
    const flag = (toggle: MessageCardToggle) => record[toggle] === true;
    const initial = INITIAL_MESSAGE_CARD_FORMAT;
    const legacyStyle = record['mediaStyle'];
    const iosLegacyMosaic = record['mediaLayout'] === 'mosaic';
    const legacyArrangement = typeof legacyStyle === 'string' ? LEGACY_MEDIA_STYLES[legacyStyle] : undefined;
    return {
      template,
      showConversationTitle: flag('showConversationTitle'),
      showDate: flag('showDate'),
      ...naming,
      kindBadge: oneOf(CARD_KIND_BADGES, record['kindBadge'], initial.kindBadge),
      showTimes: flag('showTimes'),
      showsMediaAuthor: flag('showsMediaAuthor'),
      aspect: oneOf(CARD_ASPECTS, record['aspect'], initial.aspect),
      header: oneOf(CARD_HEADER_ORIENTATIONS, record['header'], initial.header),
      authorsAt: oneOf(CARD_AUTHOR_PLACEMENTS, record['authorsAt'], initial.authorsAt),
      tilt: oneOf(CARD_TILTS, record['tilt'], initial.tilt),
      mediaLayout: oneOf(CARD_MEDIA_LAYOUTS, record['mediaLayout'], initial.mediaLayout),
      mediaArrangement: oneOf(CARD_MEDIA_ARRANGEMENTS, record['mediaArrangement'], iosLegacyMosaic ? 'mosaic' : (legacyArrangement ?? initial.mediaArrangement)),
      audioStyle: oneOf(CARD_AUDIO_STYLES, record['audioStyle'], initial.audioStyle),
      linkForm: oneOf(CARD_LINK_FORMS, record['linkForm'], initial.linkForm),
      linkPlace: oneOf(CARD_LINK_PLACES, record['linkPlace'], initial.linkPlace),
      model: typeof record['model'] === 'string' && isValidModelId(record['model']) ? record['model'] : null,
      decor: decorOf(record['decor']),
    };
  } catch {
    return null;
  }
}

function decorOf(value: unknown): CardDecor {
  if (typeof value !== 'object' || value === null) return NO_DECOR;
  const record = value as Record<string, unknown>;
  return {
    alignment: oneOf(CARD_DECOR_ALIGNMENTS, record['alignment'], NO_DECOR.alignment),
    frame: oneOf(CARD_DECOR_FRAMES, record['frame'], NO_DECOR.frame),
    ornament: oneOf(CARD_DECOR_ORNAMENTS, record['ornament'], NO_DECOR.ornament),
  };
}

export function readDefaultMessageCardFormat(storage: Pick<SafeStorage, 'getItem'>): MessageCardFormat | null {
  return parseMessageCardFormat(storage.getItem(MESSAGE_CARD_FORMAT_KEY));
}

registerDefaultFormatReader((storage) => readDefaultMessageCardFormat(storage) !== null);

export function writeDefaultMessageCardFormat(storage: Pick<SafeStorage, 'setItem'>, format: MessageCardFormat): void {
  storage.setItem(MESSAGE_CARD_FORMAT_KEY, JSON.stringify(format));
}

const CHOICES = ['replyIdentity', 'quotedIdentity', 'kindBadge', 'aspect', 'header', 'authorsAt', 'tilt', 'mediaLayout', 'mediaArrangement', 'audioStyle', 'linkForm', 'linkPlace'] as const;

export const sameMessageCardFormat = (a: MessageCardFormat, b: MessageCardFormat | null): boolean =>
  b !== null &&
  a.template === b.template &&
  a.model === b.model &&
  TOGGLES.every((toggle) => a[toggle] === b[toggle]) &&
  CHOICES.every((choice) => a[choice] === b[choice]) &&
  a.decor.alignment === b.decor.alignment &&
  a.decor.frame === b.decor.frame &&
  a.decor.ornament === b.decor.ornament;
