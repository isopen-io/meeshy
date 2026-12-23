import type { CardFraming } from './message-card-framing';
import { LINK_BLOCK_GAP, LINK_CHIP_HEIGHT, layoutCardLink, type CardLinkBlock, type CardLinkInput } from './message-card-link-block';
import { CARD_ASPECT_SIZE, CARD_TILT_RADIANS, DEFAULT_CARD_FRAME, metaLine, metaMasks, sideHeaderOps, type CardAspect, type CardFrame } from './message-card-frame';
import {
  DEFAULT_MEDIA_ARRANGEMENT,
  DEFAULT_MEDIA_LAYOUT,
  effectiveMediaLayout,
  isBeside,
  paintedVisualIndexes,
  type CardMediaArrangement,
  type CardMediaLayout,
} from './message-card-arrangement';
import { DEFAULT_AUDIO_STYLE, heroMediaOps, layoutCardMedia, type CardAudioStyle, type CardMedia, type CardMediaBlock } from './message-card-media';
import { KIND_GAP, KIND_HEIGHT, layoutKind, type CardKindInput } from './message-card-kind';
import { soundBackdropOps } from './message-card-sound-backdrop';
import type { CardNameMask } from './imager-identity';
import { decorateCard } from './message-card-decor';
import type { CardDecor } from './message-card-models';
import { movedMasks, type CardOp, type CardTextMask } from './message-card-ops';
import { HERO_GAP, heroHeight, heroSpan } from './message-card-hero';
import { SCROLL_MAX_HEIGHT } from './message-card-scroll';
import { THREAD_SEPARATOR_ROW, threadLevel, threadRoom, threadSeparatorOps, threadShift } from './message-card-thread';
import { GUILLEMET_FONT, canvasFont, templateOf, type CardLinkId, type CardPalette, type MessageCardTemplateId } from './message-card-templates';
import { textDirection, truncateLines, wrapText, type Measure } from './message-card-text';

export { textDirection, truncateLines, wrapText, type Measure } from './message-card-text';
export type { CardBarOp, CardChainOp, CardDotOp, CardMediaOp, CardOp, CardPanelOp, CardPlayOp, CardSeparatorOp, CardTextOp, CardWaveOp } from './message-card-ops';

/**
 * **LA MISE EN PAGE D'UNE CARTE D'EXPORT** — LOI PURE : aucun canvas, aucun
 * DOM. Elle reçoit une fonction de MESURE (`ctx.measureText` en production,
 * une règle fixe dans les témoins) et rend la liste des opérations à peindre.
 *
 * LA LECTURE DE HAUT EN BAS EST CELLE DU FIL :
 *  0. l'en-tête, si l'exportateur l'a voulu : titre de la conversation, date —
 *     en tête, ou couché dans la marge (onglet Frame, `message-card-frame.ts`) ;
 *  0 bis. le HÉROS du support (post, story, réel) quand on image un commentaire :
 *     son média, grand et en pleine largeur, AVANT la citation (#10915) ;
 *  1. le message CITÉ — en entier, en taille RÉDUITE ;
 *  2. la LIAISON du template, qui mène la question à la réponse ;
 *  2 bis. les commentaires du FIL entre la citation et la réponse, chacun à son
 *     niveau : un retrait et une barre verticale par niveau d'imbrication ;
 *  3. la RÉPONSE, en bas, dans la police du template et en grand — ses MÉDIAS
 *     (images, première image des vidéos, représentation de l'audio) au-dessus
 *     de son texte comme dans la bulle, au-dessous, dans une colonne à sa gauche
 *     ou à sa droite (la réponse se resserre à côté), ou un visuel EN FOND sous
 *     un voile de la palette (#9236, `message-card-arrangement.ts`) ;
 *  4. les SUITES, quand on image un commentaire « avec ses réponses » (#8734) :
 *     chacune en taille réduite, à la manière de la citation, trois lignes au
 *     plus — le commentaire imagé reste le sujet.
 * Aucun pied : la carte est signée par son seul filigrane diagonal,
 * « Meeshy @pseudo », qui reste même quand les auteurs sont anonymisés.
 *
 * LA CARTE « AJUSTÉE » S'ADAPTE AU TEXTE : 1080 px de large, une hauteur entre
 * le carré (1080) et le format story (1920). Un FORMAT FIXE (Story, Portrait,
 * Carré, Paysage) garde ses dimensions et centre le contenu. Dans les deux cas,
 * un texte long réduit ses polices pas à pas jusqu'à un plancher lisible, et ce
 * n'est qu'au plancher qu'il est tronqué d'une ellipse — la citation d'abord,
 * la réponse en dernier.
 */

export type MessageCardPart = {
  /** Le nom peint au-dessus du bloc, tel que l'appelant veut qu'il se lise — vide : aucun. */
  readonly author: string;
  /** Ce nom se masque — `author` dit alors « Anonyme », jamais qui c'est. */
  readonly mask?: CardNameMask | null;
  readonly text: string;
  /** L'heure du message, déjà rédigée — peinte à côté du nom quand le cadre la montre. */
  readonly time?: string | null;
  /**
   * LE FIL D'UN COMMENTAIRE (#13922, `MessageCardPart.thread` iOS) — une ligne
   * par commentaire, déjà nommée, à son niveau : chaque niveau la retire d'un
   * cran, et une ligne de séparation précède chaque entrée de niveau ≥ 1. Le
   * bloc se nomme alors par son titre (`author`).
   */
  readonly thread?: readonly MessageCardThreadLine[];
};

/** `mask` : le nom qui ouvre la ligne se masque, sur ses `length` premiers caractères. */
export type MessageCardThreadLine = { readonly text: string; readonly level: number; readonly mask?: { readonly kind: CardNameMask; readonly length: number } };

export type MessageCardInput = {
  /** Le message auquel on répond — `null` pour un message isolé. */
  readonly quoted: MessageCardPart | null;
  readonly reply: MessageCardPart;
  readonly template: MessageCardTemplateId;
  /** Le pseudo de qui exporte — il signe le filigrane ; `null` : la marque seule. */
  readonly handle: string | null;
  /** L'en-tête optionnel : le titre de la conversation et/ou la date, déjà rédigés. */
  readonly title?: string | null;
  readonly date?: string | null;
  /** Le type du contenu, en tête de carte — absent : la carte ne le dit pas. */
  readonly kind?: CardKindInput | null;
  /** Le format de l'image — « ajusté » par défaut. */
  readonly aspect?: CardAspect;
  /** Les dispositions de l'onglet Frame. */
  readonly frame?: CardFrame;
  /** Les médias de la réponse, dans leur ordre — le peintre reçoit leurs pixels à part. */
  readonly media?: readonly CardMedia[];
  /** OÙ se posent les médias (#9236) — au-dessus de la réponse par défaut. */
  readonly mediaLayout?: CardMediaLayout;
  /** COMMENT plusieurs visuels s'agencent (#9236). */
  readonly mediaArrangement?: CardMediaArrangement;
  /** Le rang, dans `media`, du visuel que « une seule » et « en fond » montrent — absent : le premier. */
  readonly featuredMedia?: number | null;
  readonly audioStyle?: CardAudioStyle;
  /** Les réponses peintes SOUS la réponse (#8734), dans leur ordre. */
  readonly followUps?: readonly MessageCardPart[];
  /**
   * Le rang, dans `media`, du visuel du SUPPORT (post, story, réel) : il OUVRE
   * la carte en héros — grand, pleine largeur, avant la citation — et ne se
   * compte plus parmi les médias de la réponse (#10915).
   */
  readonly heroMedia?: number | null;
  /** Le décor de la maquette (#18673) — centrage, cadre, panneau, ornement. */
  readonly decor?: CardDecor;
  /**
   * La carte qui DÉFILE (#18671) : le texte garde sa taille et la carte
   * s'allonge, jusqu'à `SCROLL_MAX_HEIGHT` ; le format n'en montre qu'une
   * fenêtre, `viewportHeight`. Absent : la carte tient dans son format.
   */
  readonly unbounded?: boolean;
  /**
   * La photo ou la vidéo CHOISIE pour le fond (#18672) : ses pixels sont au
   * rang `media.length` des sources, sous un voile de la palette d'opacité
   * `veil` (bornée à `BACKDROP_VEIL_MAX`).
   */
  readonly chosenBackdrop?: ChosenBackdrop | null;
  /** Le lien de la réponse, peint à part (#25964) — déjà retiré de son texte ; absent : aucun. */
  readonly webLink?: CardLinkInput | null;
  /** Le cadrage de chaque source, par rang — absent : centré. */
  readonly framings?: Readonly<Record<number, CardFraming>>;
};

export type ChosenBackdrop = { readonly video: boolean; readonly veil: number };
export const BACKDROP_VEIL_DEFAULT = 0.55;
export const BACKDROP_VEIL_MAX = 0.9;

/**
 * Les PARTIES d'une carte qu'un geste peut désigner sur l'aperçu : l'en-tête,
 * la citation, la liaison, la réponse, ses médias, son lien, le type du contenu,
 * les noms de la réponse et de la citation — et le fond,
 * partout ailleurs. Le filigrane n'en est pas une : il signe toujours la carte, rien ne
 * le règle.
 */
export type CardPart = 'header' | 'quote' | 'link' | 'reply' | 'media' | 'webLink' | 'replies' | 'kind' | 'author' | 'quotedAuthor' | 'background';

/** La zone d'une partie, en pixels de la carte. */
export type CardRegion = {
  readonly part: Exclude<CardPart, 'background'>;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type CardLayout = {
  readonly width: number;
  readonly height: number;
  readonly ops: readonly CardOp[];
  /** Les zones touchables, de haut en bas — seules les parties PEINTES en ont une. */
  readonly regions: readonly CardRegion[];
  /** Le motif du filigrane diagonal. */
  readonly watermark: string;
  /** Vrai quand, au plancher des polices, un texte a dû être coupé. */
  readonly truncated: boolean;
  /** La rotation du contenu autour du centre de la carte, en radians — le fond et le filigrane restent droits. */
  readonly tilt: number;
  /** Le visuel peint EN FOND (#9236) — droit comme le fond, sous un voile de la palette ; `null` : aucun. */
  readonly backdrop: CardBackdrop | null;
  /** Un son EN FOND : son lecteur couvre la carte, sous ce voile, par-dessus un éventuel visuel de fond — absent : aucun. */
  readonly soundBackdrop?: { readonly ops: readonly CardOp[]; readonly veil: string } | null;
  /** Ce qui reste DROIT et FIXE au-dessus du fond : le cadre d'une maquette (#18673). */
  readonly fixed?: readonly CardOp[];
  /** La hauteur de la fenêtre d'une carte qui défile — absente : la carte entière est l'image. */
  readonly viewportHeight?: number | null;
};

/** Le visuel de fond : son rang dans `MessageCardInput.media`, et le voile qui garde le texte lisible. */
export type CardBackdrop = { readonly index: number; readonly video: boolean; readonly veil: string; readonly framing?: CardFraming };

export const CARD_WIDTH = 1080;
export const CARD_MIN_HEIGHT = 1080;
export const CARD_MAX_HEIGHT = 1920;

const PAD_X = 96;
const PAD_Y = 136;
const QUOTE_INDENT = 40;
const BAR_WIDTH = 6;
const AUTHOR_SIZE = 30;
const AUTHOR_LINE = 44;
const AUTHOR_GAP = 14;
const TITLE_SIZE = 34;
const TITLE_LINE = 46;
const DATE_SIZE = 26;
const DATE_LINE = 38;
const HEADER_GAP = 56;
const REPLY_START = 68;
const REPLY_FLOOR = 36;
const QUOTE_START = 40;
const QUOTE_FLOOR = 26;
const REPLY_LEADING = 1.3;
const QUOTE_LEADING = 1.38;
const SHRINK = 0.92;
const BUBBLE_OFFSET = 72;
const BUBBLE_PAD_X = 40;
const BUBBLE_PAD_Y = 34;
const BUBBLE_RADIUS = 36;
const MEDIA_GAP = 28;
const SIDE_REGION = 64;
const FOLLOW_GAP = 40;
/** La part de la hauteur utile qu'un visuel se prend au plus quand du texte l'accompagne — la même que sur iOS. */
const MEDIA_SHARE = 0.42;
/** Sous cette hauteur, un visuel ne se lit plus : il ne cède pas davantage au lien. */
const MEDIA_FLOOR = 160;
const FOLLOW_MAX_LINES = 3;
/** La part de la colonne de texte qu'une colonne de médias prend, et l'espace qui la sépare de la réponse. */
const BESIDE_SHARE = 0.42;
const BESIDE_GAP = 40;

/**
 * La géométrie de chaque liaison : la hauteur du bloc qui sépare la citation
 * de la réponse, et ce que la citation porte — son filet vertical, ou une bulle.
 */
type LinkGeometry = { readonly block: number; readonly quoteBar: boolean; readonly bubbles: boolean };

const LINK_GEOMETRY: Readonly<Record<CardLinkId, LinkGeometry>> = {
  orbite: { block: 132, quoteBar: true, bubbles: false },
  filet: { block: 104, quoteBar: true, bubbles: false },
  guillemets: { block: 150, quoteBar: false, bubbles: false },
  fleche: { block: 112, quoteBar: true, bubbles: false },
  bulles: { block: 44, quoteBar: false, bubbles: true },
  fil: { block: 120, quoteBar: true, bubbles: false },
  silence: { block: 88, quoteBar: false, bubbles: false },
  points: { block: 96, quoteBar: false, bubbles: false },
  losange: { block: 112, quoteBar: false, bubbles: false },
  asterisme: { block: 130, quoteBar: false, bubbles: false },
  double: { block: 104, quoteBar: false, bubbles: false },
};

type Sized = {
  readonly replySize: number;
  readonly quoteSize: number;
  readonly replyFont: string;
  readonly quoteFont: string;
  readonly replyLines: string[];
  readonly quoteLines: string[];
  readonly followLines: readonly (readonly string[])[];
  /** Le niveau de chaque ligne de la réponse, et si elle porte la séparation d'un fil (vide sans fil). */
  readonly replyRows: readonly ThreadRow[];
};

type ThreadRow = { readonly level: number; readonly separator: boolean; readonly masks?: readonly CardTextMask[] };

/** Les lignes d'un fil : chaque entrée coupée dans la largeur que son niveau laisse, précédée d'une ligne de séparation dès le niveau 1 (miroir de `MessageCardThread.rows`). */
function threadRows(lines: readonly MessageCardThreadLine[], width: number, font: string, measure: Measure): readonly (ThreadRow & { readonly text: string })[] {
  return lines.flatMap((line) => {
    const level = threadLevel(line.level);
    const body = wrapText(line.text, threadRoom(width, level), font, measure).map((text, row) => ({
      text,
      level,
      separator: false,
      ...(row > 0 || line.mask === undefined ? {} : { masks: movedMasks([{ kind: line.mask.kind, from: 0, to: line.mask.length }], 0, text.length) }),
    }));
    return level > 0 ? [{ text: '', level, separator: true }, ...body] : body;
  });
}

const replyLineHeight = (size: number) => Math.round(size * REPLY_LEADING);
const quoteLineHeight = (size: number) => Math.round(size * QUOTE_LEADING);

type Chrome = {
  /** La pastille du type, son écart compris. */
  readonly kind: number;
  readonly header: number;
  /** Le héros du support, son écart compris. */
  readonly hero: number;
  readonly quoteMeta: number;
  readonly replyMeta: number;
  readonly bubble: number;
  readonly link: number;
  readonly media: number;
  /** La hauteur d'une colonne de médias à côté de la réponse — elle ne s'ADDITIONNE pas au texte. */
  readonly beside: number;
  /** Le bloc du lien, contre le texte de la réponse. */
  readonly webLink: number;
};

const joined = (above: number, below: number, gap: number): number => above + below + (above > 0 && below > 0 ? gap : 0);

function contentHeight(sized: Sized, hasQuote: boolean, chrome: Chrome): number {
  const quote = hasQuote ? chrome.quoteMeta + sized.quoteLines.length * quoteLineHeight(sized.quoteSize) + chrome.bubble + chrome.link : 0;
  const words = joined(sized.replyLines.length * replyLineHeight(sized.replySize), chrome.webLink, LINK_BLOCK_GAP);
  const text = chrome.replyMeta + words;
  const reply = chrome.beside > 0 ? Math.max(text, chrome.beside) : chrome.replyMeta + joined(chrome.media, words, MEDIA_GAP);
  return chrome.kind + chrome.header + chrome.hero + quote + reply + chrome.bubble;
}

/** Le voile d'un visuel de fond : la première teinte du fond, assez opaque pour que le texte se lise et que la carte garde sa couleur. */
function veilOf(palette: CardPalette, chosen?: number): string {
  const base = /^#([0-9a-f]{6})$/i.exec(palette.background[0]?.[1] ?? '')?.[1] ?? '000000';
  const channel = (at: number) => Number.parseInt(base.slice(at, at + 2), 16);
  const alpha = chosen !== undefined ? Math.min(BACKDROP_VEIL_MAX, Math.max(0, Number.isFinite(chosen) ? chosen : BACKDROP_VEIL_DEFAULT)) : palette.replyInk.toUpperCase() === '#FFFFFF' ? 0.6 : 0.72;
  return `rgba(${channel(0)}, ${channel(2)}, ${channel(4)}, ${alpha})`;
}

const nonBlank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim());

/** « Meeshy @pseudo » — le pseudo sans son éventuel « @ », la marque seule quand il manque. */
export function watermarkOf(handle: string | null): string {
  const bare = nonBlank(handle?.replace(/^@+/, ''));
  return bare === null ? 'Meeshy' : `Meeshy @${bare}`;
}

/** Les dimensions de la carte et la place de son contenu, selon le format. */
function canvasOf(aspect: CardAspect): { readonly width: number; readonly fixedHeight: number | null; readonly budget: number } {
  if (aspect === 'auto') return { width: CARD_WIDTH, fixedHeight: null, budget: CARD_MAX_HEIGHT - 2 * PAD_Y };
  const size = CARD_ASPECT_SIZE[aspect];
  return { width: size.width, fixedHeight: size.height, budget: size.height - 2 * PAD_Y };
}

export function layoutMessageCard(input: MessageCardInput, measure: Measure): CardLayout {
  const template = templateOf(input.template);
  const { palette, typeface } = template;
  const geometry = LINK_GEOMETRY[template.link];
  const frame = input.frame ?? DEFAULT_CARD_FRAME;
  const { width, fixedHeight, budget } = canvasOf(input.aspect ?? 'auto');
  const unbounded = input.unbounded === true;
  /* Une carte qui défile ne réduit ni ne coupe son texte : il a toute la hauteur. Ses médias, eux, se mesurent à la fenêtre. */
  const textBudget = unbounded ? SCROLL_MAX_HEIGHT - 2 * PAD_Y : budget;
  const textWidth = width - 2 * PAD_X;
  const bubbleWidth = textWidth - BUBBLE_OFFSET;
  const quoteWidth = geometry.bubbles ? bubbleWidth - 2 * BUBBLE_PAD_X : textWidth - QUOTE_INDENT;
  const replyWidth = geometry.bubbles ? bubbleWidth - 2 * BUBBLE_PAD_X : textWidth;
  const title = nonBlank(input.title);
  const date = nonBlank(input.date);
  const sideHeader = frame.header === 'horizontal' || (title === null && date === null) ? null : frame.header;
  const metaOf = (part: MessageCardPart) => metaLine(nonBlank(part.author), nonBlank(part.time), frame.authors);
  const masksOf = (part: MessageCardPart) => metaMasks(nonBlank(part.author), part.mask ?? null, frame.authors);
  const replyMeta = metaOf(input.reply);
  const replyHasText = input.reply.text.trim() !== '';
  const replyThread = replyHasText ? (input.reply.thread ?? []) : [];
  const followUps = (input.followUps ?? []).filter((part) => part.text.trim() !== '');
  const followMetas = followUps.map(metaOf);
  const followInset = geometry.quoteBar ? QUOTE_INDENT : 0;
  const media = input.media ?? [];
  const arrangement = input.mediaArrangement ?? DEFAULT_MEDIA_ARRANGEMENT;
  const heroRank = input.heroMedia ?? null;
  const heroIndex = heroRank !== null && media[heroRank] !== undefined && media[heroRank]?.kind !== 'audio' ? heroRank : null;
  const painted = paintedVisualIndexes(media, { layout: input.mediaLayout ?? DEFAULT_MEDIA_LAYOUT, arrangement, featured: input.featuredMedia ?? null, hero: heroIndex });
  /* Le héros a son cadre (`message-card-hero.ts`, miroir iOS) : pleine largeur à 48 de chaque bord, au rapport borné du média. */
  const heroMediaItem = heroIndex === null ? undefined : media[heroIndex];
  const hero = heroSpan({ canvasWidth: width, sideHeader: sideHeader !== null, textLeft: PAD_X, textWidth });
  const heroFrameHeight = heroMediaItem === undefined || heroMediaItem.kind === 'audio' ? 0 : heroHeight(heroMediaItem, hero.width, budget);
  const heroBlock: CardMediaBlock =
    heroIndex === null || heroMediaItem === undefined || heroMediaItem.kind === 'audio' || heroFrameHeight <= 0
      ? { height: 0, place: () => [] }
      : { height: heroFrameHeight, place: (x, y) => heroMediaOps(heroMediaItem, heroIndex, { x, y, width: hero.width, height: heroFrameHeight }) };
  const hasHero = heroBlock.height > 0;
  /* Une citation sans texte reste une citation quand le héros l'ouvre : son nom lit le support. */
  const quotedText = input.quoted?.text.trim() ?? '';
  const hasQuote = input.quoted !== null && (quotedText !== '' || hasHero);
  const quoteMeta = hasQuote && input.quoted !== null ? metaOf(input.quoted) : null;
  const placement = effectiveMediaLayout(input.mediaLayout ?? DEFAULT_MEDIA_LAYOUT, painted.length > 0);
  const beside = isBeside(placement);
  const besideWidth = beside ? Math.round(replyWidth * BESIDE_SHARE) : 0;
  const replyTextWidth = beside ? replyWidth - besideWidth - BESIDE_GAP : replyWidth;
  const backdropIndex = placement === 'backdrop' ? (painted[0] ?? null) : null;
  const soundBehind = input.mediaLayout === 'backdrop' && painted.length === 0 ? (media.find((item) => item.kind === 'audio') ?? null) : null;
  const backdropMedia = backdropIndex === null ? undefined : media[backdropIndex];
  const webLink = input.webLink ?? null;
  /* Sans texte, le lien donne son sens de lecture à la réponse. */
  const replyVoice = replyHasText ? input.reply.text : (webLink?.preview?.title ?? '');
  const replyRtl = textDirection(replyVoice) === 'rtl';
  const metaHeight = (line: string | null) => (line === null ? 0 : AUTHOR_LINE + AUTHOR_GAP);
  /** Ce qui reste dans la hauteur utile, tout le reste étant au plancher de ses polices. */
  const roomAround = (around: Omit<Chrome, 'webLink'>): number => {
    if (unbounded) return budget;
    const quote = hasQuote ? around.quoteMeta + (quotedText === '' ? 0 : 2 * quoteLineHeight(QUOTE_FLOOR)) + around.bubble + around.link : 0;
    const words = replyHasText ? replyLineHeight(REPLY_FLOOR * typeface.replyScale) + LINK_BLOCK_GAP : 0;
    const follows = followMetas.reduce((sum, line) => sum + FOLLOW_GAP + metaHeight(line) + quoteLineHeight(QUOTE_FLOOR) + around.bubble, 0);
    return budget - around.kind - around.header - around.hero - quote - around.replyMeta - words - (around.media > 0 ? around.media + MEDIA_GAP : 0) - around.bubble - follows;
  };
  const kind = input.kind == null ? null : layoutKind({ kind: input.kind, palette, rtl: replyRtl, measure });
  const bareChrome = {
    kind: kind === null ? 0 : KIND_HEIGHT + KIND_GAP,
    hero: hasHero ? heroBlock.height + HERO_GAP : 0,
    header: sideHeader !== null || (title === null && date === null) ? 0 : (title === null ? 0 : TITLE_LINE) + (date === null ? 0 : DATE_LINE) + HEADER_GAP,
    quoteMeta: metaHeight(quoteMeta),
    replyMeta: metaHeight(replyMeta),
    bubble: geometry.bubbles ? 2 * BUBBLE_PAD_Y : 0,
    link: geometry.block,
    media: 0,
    beside: 0,
  };
  const mediaShare = Math.round(budget * (beside ? 0.62 : replyHasText || hasQuote || webLink !== null ? MEDIA_SHARE : 0.8));
  /* Avec un lien, les médias lui laissent au moins la place de sa pastille. */
  const mediaBlock: CardMediaBlock = layoutCardMedia({
    media,
    painted: placement === 'backdrop' ? [] : painted,
    arrangement,
    audioStyle: input.audioStyle ?? DEFAULT_AUDIO_STYLE,
    width: beside ? besideWidth : replyWidth,
    maxHeight: webLink === null || beside ? mediaShare : Math.min(mediaShare, Math.max(MEDIA_FLOOR, roomAround(bareChrome) - LINK_CHIP_HEIGHT - MEDIA_GAP)),
    column: beside,
    withoutSound: soundBehind !== null,
    creditAt: placement === 'backdrop' ? null : frame.authors,
    measure,
    palette,
    rtl: replyRtl,
    font: (size, weight) => canvasFont({ family: null, weight, style: 'normal' }, size),
  });
  const chromeAround = { ...bareChrome, media: beside ? 0 : mediaBlock.height, beside: beside ? mediaBlock.height : 0 };
  const linkBlock = webLink === null ? null : layoutCardLink({ link: webLink, width: replyTextWidth, room: roomAround(chromeAround), budget, palette, rtl: replyRtl, measure });
  const chrome: Chrome = { ...chromeAround, webLink: linkBlock?.height ?? 0 };

  const sizeAt = (step: number): Sized => {
    const replySize = Math.max(REPLY_FLOOR * typeface.replyScale, REPLY_START * typeface.replyScale * SHRINK ** step);
    const quoteSize = Math.max(QUOTE_FLOOR, QUOTE_START * SHRINK ** step);
    const replyFont = canvasFont(typeface.replyFont, replySize);
    const quoteFont = canvasFont(typeface.quoteFont, quoteSize);
    const rows = threadRows(replyThread, replyTextWidth, replyFont, measure);
    return {
      replySize,
      quoteSize,
      replyFont,
      quoteFont,
      replyLines: rows.length > 0 ? rows.map((row) => row.text) : replyHasText ? wrapText(input.reply.text, replyTextWidth, replyFont, measure) : [],
      replyRows: rows.map(({ text: _text, ...row }) => row),
      quoteLines: hasQuote && quotedText !== '' ? wrapText(input.quoted?.text ?? '', quoteWidth, quoteFont, measure) : [],
      followLines: followUps.map((part) => truncateLines(wrapText(part.text, quoteWidth, quoteFont, measure), FOLLOW_MAX_LINES, quoteWidth, quoteFont, measure)),
    };
  };

  /** Les suites ne cèdent jamais au-delà de leurs trois lignes : leur hauteur s'ajoute, elle ne se négocie pas. */
  const followHeight = (sized: Sized): number =>
    sized.followLines.reduce(
      (sum, lines, index) => sum + FOLLOW_GAP + metaHeight(followMetas[index] ?? null) + lines.length * quoteLineHeight(sized.quoteSize) + chrome.bubble,
      0,
    );
  const total = (sized: Sized): number => contentHeight(sized, hasQuote, chrome) + followHeight(sized);

  const atFloor = (sized: Sized) => sized.replySize <= REPLY_FLOOR * typeface.replyScale && sized.quoteSize <= QUOTE_FLOOR;
  let step = 0;
  let sized = sizeAt(step);
  while (total(sized) > textBudget && !atFloor(sized)) {
    step += 1;
    sized = sizeAt(step);
  }

  let truncated = false;
  if (total(sized) > textBudget) {
    truncated = true;
    const quoteLH = quoteLineHeight(sized.quoteSize);
    const replyLH = replyLineHeight(sized.replySize);
    /* Une colonne de médias se pose À CÔTÉ des lignes : elle ne leur prend pas de place en hauteur. */
    const besideText = chrome.replyMeta + chrome.webLink;
    const besideShare = beside ? Math.max(besideText, chrome.beside) - besideText : 0;
    const gaps = (chrome.webLink > 0 ? LINK_BLOCK_GAP : chrome.media > 0 ? MEDIA_GAP : 0) * (replyHasText ? 1 : 0);
    const fixed = total({ ...sized, quoteLines: [], replyLines: [] }) - besideShare + gaps;
    const room = textBudget - fixed;
    /* La citation cède d'abord : au plus un tiers de la place, deux lignes au moins. */
    const quoteKeep = hasQuote ? Math.min(sized.quoteLines.length, Math.max(2, Math.floor((room * 0.3) / quoteLH))) : 0;
    const fits = replyHasText ? Math.max(1, Math.floor((room - quoteKeep * quoteLH) / replyLH)) : 0;
    /* Un fil coupé ne finit jamais sur sa ligne de séparation : la coupe se lit sur la dernière ligne écrite. */
    const replyKeep = fits > 1 && sized.replyRows[fits - 1]?.separator === true ? fits - 1 : fits;
    const replyRows = sized.replyRows.slice(0, replyKeep);
    const lastLevel = replyRows[replyRows.length - 1]?.level ?? 0;
    sized = {
      ...sized,
      quoteLines: truncateLines(sized.quoteLines, quoteKeep, quoteWidth, sized.quoteFont, measure),
      replyLines: replyHasText ? truncateLines(sized.replyLines, replyKeep, lastLevel === 0 ? replyTextWidth : threadRoom(replyTextWidth, lastLevel), sized.replyFont, measure) : [],
      replyRows,
    };
  }

  const content = total(sized);
  const natural = 2 * PAD_Y + content;
  const viewport = fixedHeight ?? (truncated ? CARD_MAX_HEIGHT : Math.min(CARD_MAX_HEIGHT, Math.max(CARD_MIN_HEIGHT, natural)));
  const height = unbounded ? Math.min(SCROLL_MAX_HEIGHT, Math.max(viewport, natural)) : viewport;
  /* Un texte court flotte au milieu de l'espace libre, jamais collé en haut. */
  let y = PAD_Y + Math.max(0, Math.floor((height - 2 * PAD_Y - content) / 2));

  const ops: CardOp[] = [];
  const start = (rtl: boolean, inset: number) => (rtl ? width - PAD_X - inset : PAD_X + inset);
  const align = (rtl: boolean): 'left' | 'right' => (rtl ? 'right' : 'left');
  const authorFont = canvasFont({ family: null, weight: 600, style: 'normal' }, AUTHOR_SIZE);

  const regions: CardRegion[] = [];
  const region = (part: CardRegion['part'], top: number, bottom: number) => regions.push({ part, x: PAD_X, y: top, width: textWidth, height: bottom - top });
  if (kind !== null) {
    const x = input.decor?.alignment === 'center' ? (width - kind.width) / 2 : replyRtl ? width - PAD_X - kind.width : PAD_X;
    ops.push(...kind.place(x, y));
    regions.push({ part: 'kind', x, y, width: kind.width, height: KIND_HEIGHT });
    y += KIND_HEIGHT + KIND_GAP;
  }
  const headerTop = y;

  if (sideHeader !== null) {
    const side = sideHeaderOps({
      text: [title, date].filter((part): part is string => part !== null).join(' · '),
      orientation: sideHeader,
      width,
      height,
      margin: PAD_X,
      padY: PAD_Y,
      font: (size) => canvasFont({ family: null, weight: 800, style: 'normal' }, size),
      color: palette.replyInk,
      measure,
    });
    ops.push(...side.ops);
    regions.push({ part: 'header', x: side.x - SIDE_REGION / 2, y: side.top, width: SIDE_REGION, height: side.bottom - side.top });
  }
  if (sideHeader === null && title !== null) {
    const direction = textDirection(title);
    const titleFont = canvasFont({ family: null, weight: 800, style: 'normal' }, TITLE_SIZE);
    const [line = title] = truncateLines(wrapText(title, textWidth, titleFont, measure), 1, textWidth, titleFont, measure);
    ops.push({ kind: 'text', text: line, x: start(direction === 'rtl', 0), y: y + TITLE_SIZE, font: titleFont, color: palette.replyInk, align: align(direction === 'rtl'), direction });
    y += TITLE_LINE;
  }
  if (sideHeader === null && date !== null) {
    const direction = textDirection(date);
    const dateFont = canvasFont({ family: null, weight: 500, style: 'normal' }, DATE_SIZE);
    ops.push({ kind: 'text', text: date, x: start(direction === 'rtl', 0), y: y + DATE_SIZE, font: dateFont, color: palette.quoteInk, align: align(direction === 'rtl'), direction });
    y += DATE_LINE;
  }
  if (chrome.header > 0) {
    region('header', headerTop, y);
    y += HEADER_GAP;
  }

  const meta = (line: string | null, x: number, rtl: boolean, masks: readonly CardTextMask[]) => {
    if (line === null) return;
    ops.push({ kind: 'text', text: line, x, y: y + AUTHOR_SIZE, font: authorFont, color: palette.authorInk, align: align(rtl), direction: textDirection(line), ...(masks.length === 0 ? {} : { masks }) });
    y += AUTHOR_LINE + AUTHOR_GAP;
  };

  /** Un bloc : son identité, ses médias, ses lignes — et, pour la liaison « bulles », la bulle qui les porte. */
  const block = (
    part: MessageCardPart,
    lines: readonly string[],
    options: {
      readonly size: number;
      readonly lineHeight: number;
      readonly font: string;
      readonly ink: string;
      readonly inset: number;
      readonly meta: string | null;
      /** Les médias du bloc et leur place — au-dessus, au-dessous, ou en colonne à côté des lignes. */
      readonly media: { readonly block: CardMediaBlock; readonly at: 'above' | 'below' | 'left' | 'right' } | null;
      readonly bubble: { readonly offset: number; readonly color: string; readonly width: number } | null;
      /** Le niveau et la séparation de chaque ligne d'un fil — absent : toutes au niveau 0. */
      readonly rows?: readonly ThreadRow[];
      /** Le lien peint contre les lignes — absent : aucun. */
      readonly webLink?: { readonly block: CardLinkBlock; readonly at: 'above' | 'below' } | null;
      /** Le texte qui donne le sens de lecture — absent : celui du bloc. */
      readonly voice?: string;
    },
  ) => {
    const direction = textDirection(options.voice ?? part.text);
    const rtl = direction === 'rtl';
    const top = y;
    const panelIndex = ops.length;
    const inset = options.bubble === null ? options.inset : options.bubble.offset + BUBBLE_PAD_X;
    if (options.bubble !== null) y += BUBBLE_PAD_Y;
    const media = options.media !== null && options.media.block.height > 0 ? options.media : null;
    const link = options.webLink ?? null;
    const hasWords = lines.length > 0 || link !== null;
    const boxLeft = rtl ? width - PAD_X - inset - replyWidth : PAD_X + inset;
    const columnX = media?.at === 'left' ? boxLeft : boxLeft + replyWidth - besideWidth;
    /* À côté d'une colonne, la réponse — son nom compris — se resserre dans ce qui reste de la largeur. */
    const textStart = (() => {
      if (media?.at === 'left') return rtl ? boxLeft + replyWidth : boxLeft + besideWidth + BESIDE_GAP;
      if (media?.at === 'right') return rtl ? boxLeft + replyWidth - besideWidth - BESIDE_GAP : boxLeft;
      return start(rtl, inset);
    })();
    const rowTop = y;
    let mediaTop: number | null = null;
    if (media !== null && (media.at === 'left' || media.at === 'right')) {
      mediaTop = rowTop;
      ops.push(...media.block.place(columnX, rowTop));
    }
    const nameTop = frame.authors === 'top' ? y : null;
    if (frame.authors === 'top') meta(options.meta, textStart, rtl, masksOf(part));
    if (media?.at === 'above') {
      mediaTop = y;
      ops.push(...media.block.place(boxLeft, y));
      y += media.block.height + (hasWords ? MEDIA_GAP : 0);
    }
    const centred = input.decor?.alignment === 'center';
    const linkX = link === null ? 0 : centred ? textStart + ((rtl ? -1 : 1) * replyTextWidth) / 2 - link.block.width / 2 : rtl ? textStart - link.block.width : textStart;
    const linkTop = link === null ? null : link.at === 'above' ? y : y + lines.length * options.lineHeight + (lines.length > 0 ? LINK_BLOCK_GAP : 0);
    if (link !== null && linkTop !== null) ops.push(...link.block.place(linkX, linkTop));
    if (link?.at === 'above') y += link.block.height + (lines.length > 0 ? LINK_BLOCK_GAP : 0);
    lines.forEach((line, index) => {
      const row = options.rows?.[index];
      const x = textStart + (rtl ? -1 : 1) * threadShift(row?.level ?? 0);
      if (row?.separator === true) {
        ops.push(...threadSeparatorOps(template.link, { x, y: y + Math.round((options.lineHeight - THREAD_SEPARATOR_ROW) / 2), rtl, level: row.level, accent: palette.accent }));
      } else {
        ops.push({ kind: 'text', text: line, x, y: y + Math.round(options.size), font: options.font, color: options.ink, align: align(rtl), direction, ...(row?.masks === undefined || row.masks.length === 0 ? {} : { masks: row.masks }) });
      }
      y += options.lineHeight;
    });
    if (link?.at === 'below') y += link.block.height + (lines.length > 0 ? LINK_BLOCK_GAP : 0);
    if (media?.at === 'below') {
      y += hasWords ? MEDIA_GAP : 0;
      mediaTop = y;
      ops.push(...media.block.place(boxLeft, y));
      y += media.block.height;
    }
    const signedAt = nameTop ?? y;
    if (frame.authors === 'end') meta(options.meta, textStart, rtl, masksOf(part));
    if (mediaTop !== null && (media?.at === 'left' || media?.at === 'right')) y = Math.max(y, rowTop + media.block.height);
    if (options.bubble !== null) {
      y += BUBBLE_PAD_Y;
      const x = rtl ? width - PAD_X - options.bubble.offset - options.bubble.width : PAD_X + options.bubble.offset;
      ops.splice(panelIndex, 0, { kind: 'panel', x, y: top, width: options.bubble.width, height: y - top, radius: BUBBLE_RADIUS, color: options.bubble.color });
    }
    return {
      top,
      rtl,
      /* Le nom, ou l'heure seule : ce qu'on touche pour régler comment l'auteur se nomme. */
      name: options.meta === null ? null : signedAt,
      mediaTop,
      mediaX: media?.at === 'left' || media?.at === 'right' ? columnX : null,
      webLink: link === null || linkTop === null ? null : { x: linkX, y: linkTop, width: link.block.width, height: link.block.height },
    };
  };

  if (hasHero) {
    ops.push(...heroBlock.place(hero.x, y));
    regions.push({ part: 'media', x: hero.x, y, width: hero.width, height: heroBlock.height });
    y += heroBlock.height + HERO_GAP;
  }

  if (hasQuote && input.quoted !== null) {
    const quote = block(input.quoted, sized.quoteLines, {
      size: sized.quoteSize,
      lineHeight: quoteLineHeight(sized.quoteSize),
      font: sized.quoteFont,
      ink: palette.quoteInk,
      inset: geometry.quoteBar ? QUOTE_INDENT : 0,
      meta: quoteMeta,
      media: null,
      bubble: geometry.bubbles ? { offset: 0, color: palette.quotePanel, width: bubbleWidth } : null,
    });
    if (geometry.quoteBar) ops.push({ kind: 'bar', x: quote.rtl ? width - PAD_X - BAR_WIDTH : PAD_X, y: quote.top, width: BAR_WIDTH, height: y - quote.top, color: palette.accent });
    region('quote', quote.top, y);
    if (quote.name !== null) region('quotedAuthor', quote.name, quote.name + AUTHOR_LINE);
    ops.push(...linkOps(template.link, { y, rtl: quote.rtl, accent: palette.accent, width }));
    region('link', y, y + geometry.block);
    y += geometry.block;
  }

  /* Le fil se lit RETIRÉ, niveau par niveau, et chaque entrée de niveau ≥ 1 suit la SÉPARATION du template — jamais une barre propre au fil. */
  const reply = block(input.reply, sized.replyLines, {
    size: sized.replySize,
    lineHeight: replyLineHeight(sized.replySize),
    font: sized.replyFont,
    ink: palette.replyInk,
    inset: 0,
    meta: replyMeta,
    media: placement === 'backdrop' ? { block: mediaBlock, at: 'above' } : { block: mediaBlock, at: placement },
    bubble: geometry.bubbles ? { offset: BUBBLE_OFFSET, color: palette.replyPanel, width: bubbleWidth } : null,
    rows: sized.replyRows,
    voice: replyVoice,
    webLink: linkBlock === null || webLink === null ? null : { block: linkBlock, at: webLink.place },
  });
  region('reply', reply.top, y);
  if (reply.name !== null) region('author', reply.name, reply.name + AUTHOR_LINE);
  /* Les médias vivent DANS la réponse : leur zone vient après pour se poser au-dessus d'elle. */
  if (reply.mediaTop !== null && reply.mediaX !== null) regions.push({ part: 'media', x: reply.mediaX, y: reply.mediaTop, width: besideWidth, height: mediaBlock.height });
  if (reply.mediaTop !== null && reply.mediaX === null) region('media', reply.mediaTop, reply.mediaTop + mediaBlock.height);
  if (reply.webLink !== null) regions.push({ part: 'webLink', ...reply.webLink });

  const followTop = y + FOLLOW_GAP;
  followUps.forEach((part, index) => {
    y += FOLLOW_GAP;
    const follow = block(part, sized.followLines[index] ?? [], {
      size: sized.quoteSize,
      lineHeight: quoteLineHeight(sized.quoteSize),
      font: sized.quoteFont,
      ink: palette.quoteInk,
      inset: followInset,
      meta: followMetas[index] ?? null,
      media: null,
      bubble: geometry.bubbles ? { offset: 0, color: palette.quotePanel, width: bubbleWidth } : null,
    });
    if (geometry.quoteBar) ops.push({ kind: 'bar', x: follow.rtl ? width - PAD_X - BAR_WIDTH : PAD_X, y: follow.top, width: BAR_WIDTH, height: y - follow.top, color: palette.accent });
  });
  if (followUps.length > 0) region('replies', followTop, y);

  const chosen = input.chosenBackdrop ?? null;
  const linkBackdrop = webLink?.form === 'backdrop' ? webLink.image : null;
  const backdropFace: CardBackdrop | null =
    chosen !== null
      ? { index: media.length, video: chosen.video, veil: veilOf(palette, chosen.veil) }
      : backdropIndex !== null && backdropMedia !== undefined
        ? { index: backdropIndex, video: backdropMedia.kind === 'video', veil: veilOf(palette) }
        : linkBackdrop === null
          ? null
          : { index: linkBackdrop, video: false, veil: veilOf(palette) };
  const framed = <T extends { readonly index: number }>(visual: T): T => {
    const framing = input.framings?.[visual.index];
    return framing === undefined ? visual : { ...visual, framing };
  };
  const backdrop = backdropFace === null ? null : framed(backdropFace);
  const laid: CardLayout = {
    width,
    height,
    ops: input.framings === undefined ? ops : ops.map((op) => (op.kind === 'media' && op.contain !== true ? framed(op) : op)),
    regions,
    watermark: watermarkOf(input.handle),
    truncated,
    tilt: CARD_TILT_RADIANS[frame.tilt],
    backdrop,
    ...(soundBehind === null || soundBehind.kind !== 'audio'
      ? {}
      : { soundBackdrop: { ops: soundBackdropOps(soundBehind, input.audioStyle ?? DEFAULT_AUDIO_STYLE, { width, height: viewport, palette, rtl: replyRtl, measure }), veil: veilOf(palette, chosen?.veil) } }),
    ...(unbounded ? { viewportHeight: height > viewport ? viewport : null } : {}),
  };
  return input.decor === undefined ? laid : decorateCard(laid, input.decor, palette);
}

/** Ce que la liaison peint dans son bloc, entre le bas de la citation (`y`) et la réponse. */
function linkOps(link: CardLinkId, at: { readonly y: number; readonly rtl: boolean; readonly accent: string; readonly width: number }): CardOp[] {
  const { y, rtl, accent, width } = at;
  const block = LINK_GEOMETRY[link].block;
  const edge = rtl ? width - PAD_X : PAD_X;
  const toward = rtl ? -1 : 1;
  switch (link) {
    case 'orbite':
      return [{ kind: 'separator', x1: PAD_X, x2: width - PAD_X, y: y + block / 2, radius: 11, color: accent, dash: [2, 14], lineWidth: 3 }];
    case 'filet': {
      const [x1, x2] = [edge, edge + toward * 160].sort((a, b) => a - b) as [number, number];
      return [{ kind: 'separator', x1, x2, y: y + block / 2, radius: 0, color: accent, dash: [], lineWidth: 5 }];
    }
    case 'guillemets':
      return [{ kind: 'text', text: '“', x: edge - toward * 6, y: y + block - 8, font: canvasFont(GUILLEMET_FONT, 190), color: accent, align: rtl ? 'right' : 'left', direction: 'ltr' }];
    case 'fleche':
      return [{ kind: 'text', text: rtl ? '↲' : '↳', x: edge + toward * QUOTE_INDENT, y: y + Math.round(block * 0.7), font: canvasFont({ family: null, weight: 700, style: 'normal' }, 60), color: accent, align: rtl ? 'right' : 'left', direction: 'ltr' }];
    case 'fil': {
      const x = rtl ? width - PAD_X - BAR_WIDTH / 2 : PAD_X + BAR_WIDTH / 2;
      return [
        { kind: 'bar', x: x - 1.5, y: y + 10, width: 3, height: block - 44, color: accent },
        { kind: 'dot', x, y: y + block - 26, radius: 10, color: accent },
      ];
    }
    case 'bulles':
    case 'silence':
      return [];
    case 'points':
    case 'losange':
    case 'asterisme':
    case 'double':
      return centredLinkOps(link, { middle: y + block / 2, accent, width });
  }
}

/** Les liaisons centrées sur la carte : elles ne dépendent pas du sens de lecture. */
function centredLinkOps(link: 'points' | 'losange' | 'asterisme' | 'double', at: { readonly middle: number; readonly accent: string; readonly width: number }): CardOp[] {
  const { middle, accent, width } = at;
  const centre = width / 2;
  const mark = (text: string, size: number, lift: number): CardOp => ({
    kind: 'text', text, x: centre, y: middle + lift, font: canvasFont({ family: null, weight: 700, style: 'normal' }, size), color: accent, align: 'center', direction: 'ltr',
  });
  const rule = (x1: number, x2: number, y: number): CardOp => ({ kind: 'separator', x1, x2, y, radius: 0, color: accent, dash: [], lineWidth: 3 });
  switch (link) {
    case 'points':
      return [-36, 0, 36].map((dx) => ({ kind: 'dot', x: centre + dx, y: middle, radius: 7, color: accent }));
    case 'losange':
      return [rule(centre - 170, centre - 40, middle), mark('◆', 44, 15), rule(centre + 40, centre + 170, middle)];
    case 'asterisme':
      return [mark('⁂', 72, 26)];
    case 'double':
      return [rule(PAD_X, width - PAD_X, middle - 7), rule(PAD_X, width - PAD_X, middle + 7)];
  }
}
