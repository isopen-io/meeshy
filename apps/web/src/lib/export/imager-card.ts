import type { ImagerFacts, ImagerTouch } from './imager-facets';
import { cardLinkOf, offeredLinkForms, paintedLinkForm, paintedText, type CardLinkForm, type CardLinkPreview, type CardWebLink } from './imager-link';
import { visibleParts, type ImagerPart, type VisualPick } from './imager-parts';
import { paintedVisualIndexes } from './message-card-arrangement';
import type { MessageCardFormat } from './message-card-format';
import type { CardFraming } from './message-card-framing';
import { messageCardInputOf } from './message-card-input';
import type { CardPart, ChosenBackdrop, MessageCardInput } from './message-card-layout';
import type { CardLinkContent } from './message-card-content-card';
import type { CardLinkInput } from './message-card-link-block';
import { isStickerMedia } from './message-card-sticker';
import type { MessageCardSubject, MessageCardSubjectPart } from './message-card-subject';

/**
 * **LA CARTE QUE L'ATELIER MONTRE** (#25965) — LOI PURE. Du contenu et des
 * choix de cette ouverture (éléments masqués, visuels retirés, cadrages), elle
 * tire trois choses, une seule fois pour l'aperçu, les vignettes et l'export :
 * le contenu à peindre, l'entrée du peintre, et les FAITS dont la loi des
 * facettes (`imager-facets.ts`) tire les réglages à offrir.
 *
 * Ces choix tiennent au contenu, jamais au goût : aucun n'entre dans le format
 * par défaut. Les cadrages se gardent par IDENTIFIANT de visuel et ne prennent
 * un rang qu'au moment de peindre : retirer un visuel ne recadre pas son voisin.
 */
export type ImagerChoices = {
  readonly hidden: readonly ImagerPart[];
  readonly pick: VisualPick;
  readonly framings: Readonly<Record<string, CardFraming>>;
};

export const UNTOUCHED: ImagerChoices = { hidden: [], pick: { excluded: [], featured: null }, framings: {} };

/** Ce que l'aperçu d'un lien apporte à la carte — `content` : un contenu Meeshy public, lu. */
export type ImagerPreviewFace = CardLinkPreview & { readonly content?: CardLinkContent | null };

/** Les deux visuels qui ne sont pas des médias du contenu ont chacun leur nom. */
export const BACKDROP_VISUAL = '#backdrop';
export const LINK_VISUAL = '#link';
/** L'avatar de l'auteur du contenu lié : peint avec lui, jamais cadré. */
export const LINK_AVATAR = '#link-avatar';

export type ImagerCardLink = CardWebLink & {
  /** La forme peinte — celle voulue si elle s'offre, sinon la carte. */
  readonly form: CardLinkForm;
  readonly forms: readonly CardLinkForm[];
};

export type ImagerVisual = { readonly id: string; readonly kept: boolean };

export type ImagerCard = {
  readonly present: readonly ImagerPart[];
  readonly visible: readonly ImagerPart[];
  /** Le contenu tel qu'il se peint : éléments masqués, visuels retirés et lien peint à part déjà ôtés. */
  readonly subject: MessageCardSubject;
  /** Le lien peint — `null` : aucun, ou masqué. */
  readonly link: ImagerCardLink | null;
  /** Les visuels posés avec la réponse, gardés ou retirés. */
  readonly visuals: readonly ImagerVisual[];
  /** La carte n'en montre qu'un : « une seule », ou en fond. */
  readonly exclusive: boolean;
  /** Le visuel montré quand elle n'en montre qu'un — sinon le premier. */
  readonly featured: string | null;
  /** Ce que chaque rang de `sources` peint : les médias, puis le fond choisi, puis l'image du lien. */
  readonly slots: readonly string[];
  readonly framable: readonly string[];
};

type Sources = { readonly linkImage: boolean; readonly backdrop: boolean; /** Le lien désigne un contenu Meeshy public, lu. */ readonly linkContent?: boolean; readonly linkAvatar?: boolean };

const isWritten = (text: string): boolean => text.trim() !== '';

/** Là où le lien se lit : la ligne visée d'un fil de commentaires, sinon la réponse. */
const voiceOf = (reply: MessageCardSubjectPart): string => reply.thread?.find((line) => line.isReply)?.text ?? reply.text;

function shownReply(reply: MessageCardSubjectPart, how: { readonly form: CardLinkForm; readonly textHidden: boolean; readonly linkHidden: boolean }): MessageCardSubjectPart {
  const words = paintedText(voiceOf(reply), how) ?? '';
  if (reply.thread === undefined) return { ...reply, text: words };
  const { thread, ...block } = reply;
  return how.textHidden ? { ...block, text: words } : { ...reply, thread: thread.map((line) => (line.isReply ? { ...line, text: words } : line)) };
}

export function imagerCardOf(params: { readonly subject: MessageCardSubject; readonly choices: ImagerChoices; readonly format: Pick<MessageCardFormat, 'mediaLayout' | 'mediaArrangement' | 'linkForm'> } & Sources): ImagerCard {
  const { subject, choices, format } = params;
  const written = cardLinkOf(voiceOf(subject.reply));
  const siblings = (subject.reply.thread ?? []).some((line) => !line.isReply);
  const present: readonly ImagerPart[] = [
    ...(subject.quoted === null ? [] : (['quote'] as const)),
    ...(siblings || isWritten(written?.words ?? voiceOf(subject.reply)) ? (['text'] as const) : []),
    ...(subject.media.length === 0 ? [] : (['media'] as const)),
    ...(written === null ? [] : (['link'] as const)),
  ];
  const visible = visibleParts(present, choices.hidden);

  const placed = subject.media.filter((item) => item.card.kind !== 'audio' && item.hero !== true).map((item) => item.id);
  const withdrawn = placed.filter((id) => choices.pick.excluded.includes(id));
  const media = visible.includes('media') ? subject.media.filter((item) => !withdrawn.includes(item.id)) : [];
  const visuals = visible.includes('media') ? placed.map((id) => ({ id, kept: !withdrawn.includes(id) })) : [];
  const kept = visuals.filter((visual) => visual.kept).length;
  const behind = format.mediaLayout === 'backdrop' && kept > 0;

  const hero = media.findIndex((item) => item.hero === true && item.card.kind !== 'audio');
  const featured = media.findIndex((item) => item.id === choices.pick.featured);
  const painted = paintedVisualIndexes(
    media.map((item) => item.card),
    { layout: format.mediaLayout, arrangement: format.mediaArrangement, featured: featured === -1 ? null : featured, hero: hero === -1 ? null : hero },
  );

  const known = { image: params.linkImage, backdropTaken: params.backdrop || behind, content: params.linkContent === true };
  const link = written === null || !visible.includes('link') ? null : { ...written, form: paintedLinkForm(format.linkForm, known), forms: offeredLinkForms(known) };
  const reply = shownReply(subject.reply, { form: link?.form ?? format.linkForm, textHidden: present.includes('text') && !visible.includes('text'), linkHidden: link === null });
  const pictured = link !== null && link.form !== 'text' && params.linkImage;

  const cropped = [...(hero === -1 ? [] : [hero]), ...painted].flatMap((index) => {
    const item = media[index];
    return item === undefined || isStickerMedia(item.card) ? [] : [item.id];
  });
  return {
    present,
    visible,
    subject: { ...subject, quoted: visible.includes('quote') ? subject.quoted : null, reply, media },
    link,
    visuals,
    exclusive: behind || format.mediaArrangement === 'single',
    featured: media[painted[0] ?? -1]?.id ?? null,
    slots: [...media.map((item) => item.id), ...(params.backdrop ? [BACKDROP_VISUAL] : []), ...(pictured ? [LINK_VISUAL] : []), ...(link?.form === 'content' && params.linkAvatar === true ? [LINK_AVATAR] : [])],
    framable: [...cropped, ...(params.backdrop ? [BACKDROP_VISUAL] : []), ...(pictured && (link.form === 'content' || link.form === 'banner' || link.form === 'backdrop') ? [LINK_VISUAL] : [])],
  };
}

/** Le fond de la carte, quand un visuel l'occupe : le fond choisi, le média « en fond », ou l'image du lien. */
export function backgroundVisualOf(card: ImagerCard, format: Pick<MessageCardFormat, 'mediaLayout'>): string | null {
  if (card.framable.includes(BACKDROP_VISUAL)) return BACKDROP_VISUAL;
  if (format.mediaLayout === 'backdrop' && card.featured !== null && card.framable.includes(card.featured)) return card.featured;
  return card.link?.form === 'backdrop' && card.framable.includes(LINK_VISUAL) ? LINK_VISUAL : null;
}

export function imagerFactsOf(params: {
  readonly card: ImagerCard;
  readonly format: MessageCardFormat;
  readonly title: string | null;
  readonly composes: boolean;
  readonly languages: number;
  /** La sortie choisie s'anime et décode un média de la carte. */
  readonly moving: boolean;
  readonly scrolls: boolean;
}): ImagerFacts {
  const { card, format } = params;
  const quote = card.subject.quoted !== null || (card.subject.followUps?.length ?? 0) > 0;
  return {
    composes: params.composes,
    publication: card.subject.kind != null,
    quote,
    header: (format.showConversationTitle && params.title !== null) || format.showDate,
    names: format.replyIdentity !== 'hidden' || (quote && format.quotedIdentity !== 'hidden') || format.showTimes,
    visuals: card.visuals.filter((visual) => visual.kept).length,
    withdrawn: card.visuals.filter((visual) => !visual.kept).length,
    framable: card.framable.length,
    audio: card.subject.media.filter((item) => item.card.kind === 'audio').length,
    languages: params.languages,
    moving: params.moving,
    scrolls: params.scrolls,
    link: card.link !== null,
    mediaPlace: format.mediaLayout,
    arrangement: format.mediaArrangement,
    linkForm: card.link?.form ?? format.linkForm,
  };
}

type Naming = Pick<Parameters<typeof messageCardInputOf>[0], 'handle' | 'conversationTitle' | 'anonymousLabel' | 'kindLabel' | 'formatDate' | 'formatTime'>;

const linkInputOf = (card: ImagerCard, format: MessageCardFormat, preview: ImagerPreviewFace | null): CardLinkInput | null => {
  if (card.link === null || card.link.form === 'text') return null;
  const image = card.slots.indexOf(LINK_VISUAL);
  const avatar = card.slots.indexOf(LINK_AVATAR);
  const { content = null, ...face } = preview ?? { title: null, description: null };
  return {
    form: card.link.form,
    place: format.linkPlace,
    host: card.link.host,
    address: card.link.address,
    preview: preview === null ? null : { title: face.title, description: face.description },
    image: image === -1 ? null : image,
    ...(card.link.form === 'content' ? { content, avatar: avatar === -1 ? null : avatar } : {}),
  };
};

/** L'entrée du peintre : la même pour l'aperçu, une vignette et l'export. */
export function imagerInputOf(
  params: Naming & {
    readonly card: ImagerCard;
    readonly format: MessageCardFormat;
    readonly framings: Readonly<Record<string, CardFraming>>;
    readonly preview: ImagerPreviewFace | null;
    readonly backdrop: ChosenBackdrop | null;
  },
): MessageCardInput {
  const { card, format, framings, preview, backdrop, ...naming } = params;
  const placed = card.slots.flatMap((id, rank) => (framings[id] === undefined ? [] : [[rank, framings[id]] as const]));
  return {
    ...messageCardInputOf({ ...naming, subject: card.subject, format, featured: card.featured }),
    webLink: linkInputOf(card, format, preview),
    ...(backdrop === null ? {} : { chosenBackdrop: backdrop }),
    ...(placed.length === 0 ? {} : { framings: Object.fromEntries(placed) }),
  };
}

/** Le peintre nomme « link » le trait entre la citation et la réponse, et « webLink » l'adresse. */
const TOUCH_OF_PART: Readonly<Record<CardPart, ImagerTouch>> = {
  background: 'background',
  header: 'header',
  quote: 'quote',
  link: 'connector',
  reply: 'reply',
  replies: 'replies',
  media: 'media',
  webLink: 'link',
  kind: 'kind',
  author: 'author',
  quotedAuthor: 'quotedAuthor',
};

export const touchOfPart = (part: CardPart): ImagerTouch => TOUCH_OF_PART[part];
