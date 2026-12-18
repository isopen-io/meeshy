import { COMPOSE_LOCK_WORDS, graphemeCount } from './compose-language';

/**
 * LA BARRE TIENT SUR UNE LIGNE, ET LA LIGNE SE LIBÈRE QUAND LE TEXTE GRANDIT (#24424, planche du porteur
 * `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C, H) — jumelle de `ComposerOneLineLayout.swift`.
 *
 * Au repos : `(+)` · champ [micro · baguette · texte · emoji · @ · photo ou langue] · bouton de droite. Trois paliers
 * comptés sur le texte du champ décident où chaque icône se pose : court, tout est dans le champ ; long, le micro
 * part, la baguette monte au-dessus de (+), l'emoji devient le sticker à droite ; très long, @ monte à son tour et le
 * champ ne porte plus que du texte.
 *
 * La loi décide, les vues lisent (J3) : aucune vue ne recompte le texte ni ne compare un seuil.
 */

export type LineStage = 'short' | 'long' | 'veryLong';

const RANK: Readonly<Record<LineStage, number>> = { short: 0, long: 1, veryLong: 2 };

/** Au-delà, le micro part, la baguette monte et l'emoji devient le sticker (B2). */
export const LINE_LONG_THRESHOLD = 12;
/** Au-delà, @ monte à son tour et le champ n'a plus d'icône (B3). */
export const LINE_VERY_LONG_THRESHOLD = 60;
/** Un palier ne redescend qu'une fois le texte repassé d'au moins ce nombre de caractères sous son seuil : effacer
 * un mot au seuil ne fait pas sauter la ligne (B5). */
export const LINE_HYSTERESIS = 6;
/** La pastille de langue part au-delà de ce nombre de mots : la langue est alors figée (A4, H1). Le seuil est CELUI
 * du détecteur, jamais un second littéral. */
export const LINE_LANGUAGE_WORD_LIMIT = COMPOSE_LOCK_WORDS;

/** Ce que la loi compte : des graphèmes, comme `String.count`. */
export const lineCharacterCount = graphemeCount;

/** Le palier d'un texte, sans mémoire. */
export function lineStageOf(characterCount: number): LineStage {
  if (characterCount > LINE_VERY_LONG_THRESHOLD) return 'veryLong';
  if (characterCount > LINE_LONG_THRESHOLD) return 'long';
  return 'short';
}

/** Le palier d'un texte avec la mémoire du précédent (B5) : il monte dès le seuil franchi, il ne redescend qu'une
 * fois le texte passé sous le seuil moins l'hystérésis. */
export function nextLineStage({ characterCount, previous }: { readonly characterCount: number; readonly previous: LineStage }): LineStage {
  const raw = lineStageOf(characterCount);
  if (RANK[raw] >= RANK[previous]) return raw;
  const held = lineStageOf(characterCount + LINE_HYSTERESIS);
  return RANK[held] < RANK[previous] ? held : previous;
}

/** Ce que l'hôte sait ouvrir : une icône sans action n'est jamais posée (loi 4 de la barre). */
export type LineOffer = {
  readonly voice: boolean;
  readonly effects: boolean;
  readonly emoji: boolean;
  readonly mentions: boolean;
  readonly camera: boolean;
  readonly language: boolean;
};

export const LINE_OFFER_EVERYTHING: LineOffer = { voice: true, effects: true, emoji: true, mentions: true, camera: true, language: true };

/** L'état de la barre que la loi lit. */
export type LineContext = {
  readonly stage: LineStage;
  readonly fieldFocused: boolean;
  readonly wordCount: number;
  readonly recording: boolean;
  /** Un vocal arrêté est joint au message (I7). */
  readonly audioAttached: boolean;
  readonly hasText: boolean;
  readonly offer: LineOffer;
  /** Un écran de moins de 360 px : le champ garde un doigt de large, la baguette et @ montent au-dessus du (+) dès le palier court. */
  readonly narrow?: boolean;
};

/** Où une icône se pose. */
export type LineSpot = 'field' | 'aboveAdd' | 'absent';

/** Ce que porte la fin du champ : la photo sans focus (A2), la langue avec le focus jusqu'à dix mots (A3, A4). */
export type LineFieldEnd = 'photo' | 'language' | 'none';

export type LineAboveAdd = 'mention' | 'wand';

export type LinePlacement = {
  readonly mic: boolean;
  readonly wand: LineSpot;
  readonly emoji: boolean;
  readonly mention: LineSpot;
  readonly fieldEnd: LineFieldEnd;
  /** L'emoji du champ est devenu le sticker à droite du champ (B2, C1). */
  readonly stickerOnRight: boolean;
};

function fieldEndOf(context: LineContext): LineFieldEnd {
  const { offer } = context;
  if (!context.fieldFocused || context.recording) return offer.camera ? 'photo' : 'none';
  return offer.language && context.wordCount <= LINE_LANGUAGE_WORD_LIMIT ? 'language' : 'none';
}

export function linePlacement(context: LineContext): LinePlacement {
  const { offer } = context;
  const short = context.stage === 'short';
  const veryLong = context.stage === 'veryLong';
  const fieldRoom = short && context.narrow !== true;
  return {
    mic: offer.voice && short && !context.recording && !(context.audioAttached && context.hasText),
    wand: offer.effects ? (fieldRoom ? 'field' : 'aboveAdd') : 'absent',
    emoji: offer.emoji && short,
    mention: offer.mentions ? (veryLong || context.narrow === true ? 'aboveAdd' : 'field') : 'absent',
    fieldEnd: veryLong ? 'none' : fieldEndOf(context),
    stickerOnRight: offer.emoji && !short,
  };
}

/** La colonne au-dessus de (+), dans l'ordre où elle se lit du haut vers le bas (B3). */
export function aboveAddOf(placement: LinePlacement): readonly LineAboveAdd[] {
  return [...(placement.mention === 'aboveAdd' ? (['mention'] as const) : []), ...(placement.wand === 'aboveAdd' ? (['wand'] as const) : [])];
}

/** Le champ ne porte plus que du texte (B3). */
export function fieldHasNoIcon(placement: LinePlacement): boolean {
  return !placement.mic && placement.wand !== 'field' && !placement.emoji && placement.mention !== 'field' && placement.fieldEnd === 'none';
}

/** Le sticker paraît quand un mot appelle un emoji, ou quand l'emoji du champ y est monté (C1). */
export function offersSticker({ suggested, placement }: { readonly suggested: boolean; readonly placement: LinePlacement }): boolean {
  return suggested || placement.stickerOnRight;
}

/** Envoyer paraît sans clavier logiciel, ou avec le panneau d'emojis, où Retour n'envoie pas (A5, C2). */
export function sendVisible(input: { readonly hasContent: boolean; readonly softwareKeyboardShown: boolean; readonly emojiPanelOpen: boolean }): boolean {
  return input.hasContent && (!input.softwareKeyboardShown || input.emojiPanelOpen);
}

/** La barre réduite porte un point dès qu'un contenu attend — réponse, texte, vocal, pièce jointe (D3). */
export function pendingDot(input: { readonly hasContent: boolean; readonly recording: boolean; readonly replying: boolean }): boolean {
  return input.hasContent || input.recording || input.replying;
}
