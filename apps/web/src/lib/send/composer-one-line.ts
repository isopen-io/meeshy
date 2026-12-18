import { COMPOSE_LOCK_WORDS, graphemeCount } from './compose-language';

/**
 * LA BARRE TIENT SUR UNE LIGNE, ET LA LIGNE SE LIBÈRE QUAND LE TEXTE GRANDIT (#24424, planche du porteur
 * `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C, H) — jumelle de `ComposerOneLineLayout.swift`.
 *
 * Au repos : `(+)` · champ [micro · baguette · texte · @ · photo ou langue] · bouton de droite. Trois paliers
 * comptés sur le texte du champ décident où chaque icône se pose : court, tout est dans le champ ; long, le micro
 * part, la baguette monte au-dessus de (+), le sticker paraît à droite ; très long, @ monte à son tour et le champ ne
 * porte plus que du texte.
 *
 * LA LIGNE N'A PAS DE PORTE EMOJI (retour porteur du 2026-12-18, iOS #24592) : six portes de 44 px ne laissaient au
 * texte que 14 px à 320 px de large. La rangée d'emojis s'ouvre du sticker à droite, la feuille du panneau (+).
 *
 * AU FOCUS, LE CHAMP NE PORTE QUE LA LANGUE (retour porteur du 2026-12-18, iOS #24546) : micro, baguette et @ le
 * quittent ; la baguette puis @ reviennent au-dessus de (+) dès que le champ, en grandissant, leur fait la place
 * (`lineAboveAddRoom`), et le sticker à droite au palier long.
 *
 * La loi décide, les vues lisent (J3) : aucune vue ne recompte le texte ni ne compare un seuil.
 */

export type LineStage = 'short' | 'long' | 'veryLong';

const RANK: Readonly<Record<LineStage, number>> = { short: 0, long: 1, veryLong: 2 };

/** Au-delà, le micro part, la baguette monte et le sticker paraît à droite (B2). */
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
  /** Le nombre de portes que la hauteur du champ laisse tenir au-dessus de (+), au focus (`lineAboveAddRoom`). */
  readonly aboveAddRoom: number;
  readonly offer: LineOffer;
};

/** Le côté d'une porte de la ligne, et l'écart entre la colonne au-dessus de (+) et (+) (cibles de 44 px, J2). */
const LINE_DOOR_PX = 44;
const LINE_ABOVE_ADD_GAP_PX = 4;

/** Les portes de la colonne au-dessus de (+) que la hauteur du champ laisse tenir sans grandir la ligne. */
export function lineAboveAddRoom(fieldHeight: number): number {
  return Math.max(0, Math.floor((fieldHeight - LINE_DOOR_PX) / (LINE_DOOR_PX + LINE_ABOVE_ADD_GAP_PX)));
}

/** Où une icône se pose. */
export type LineSpot = 'field' | 'aboveAdd' | 'absent';

/** Ce que porte la fin du champ : la photo sans focus (A2), la langue avec le focus jusqu'à dix mots (A3, A4). */
export type LineFieldEnd = 'photo' | 'language' | 'none';

export type LineAboveAdd = 'mention' | 'wand';

export type LinePlacement = {
  readonly mic: boolean;
  readonly wand: LineSpot;
  readonly mention: LineSpot;
  readonly fieldEnd: LineFieldEnd;
  /** Le sticker paraît à droite du champ, qui ouvre la rangée d'emojis (B2, C1). */
  readonly stickerOnRight: boolean;
};

function fieldEndOf(context: LineContext): LineFieldEnd {
  const { offer } = context;
  if (!context.fieldFocused || context.recording) return offer.camera ? 'photo' : 'none';
  return offer.language && context.wordCount <= LINE_LANGUAGE_WORD_LIMIT ? 'language' : 'none';
}

/** Au focus, ce qui tient au-dessus de (+) : la baguette d'abord, la plus proche de (+), puis @. */
function focusedAboveAdd(context: LineContext): readonly LineAboveAdd[] {
  const byPriority: readonly LineAboveAdd[] = [...(context.offer.effects ? (['wand'] as const) : []), ...(context.offer.mentions ? (['mention'] as const) : [])];
  return byPriority.slice(0, Math.max(0, context.aboveAddRoom));
}

function spotOf(item: LineAboveAdd, focused: boolean, risen: readonly LineAboveAdd[], resting: LineSpot): LineSpot {
  if (!focused) return resting;
  return risen.includes(item) ? 'aboveAdd' : 'absent';
}

export function linePlacement(context: LineContext): LinePlacement {
  const { offer } = context;
  const short = context.stage === 'short';
  const veryLong = context.stage === 'veryLong';
  const focused = context.fieldFocused && !context.recording;
  const risen = focused ? focusedAboveAdd(context) : [];
  return {
    mic: offer.voice && short && !focused && !context.recording && !(context.audioAttached && context.hasText),
    wand: offer.effects ? spotOf('wand', focused, risen, short ? 'field' : 'aboveAdd') : 'absent',
    mention: offer.mentions ? spotOf('mention', focused, risen, veryLong ? 'aboveAdd' : 'field') : 'absent',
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
  return !placement.mic && placement.wand !== 'field' && placement.mention !== 'field' && placement.fieldEnd === 'none';
}

/** Le sticker paraît quand un mot appelle un emoji, ou au palier long (C1). */
export function offersSticker({ suggested, placement }: { readonly suggested: boolean; readonly placement: LinePlacement }): boolean {
  return suggested || placement.stickerOnRight;
}

const TRAILING_EMOJI = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\u{FE0F})[\u{FE0F}\u{20E3}\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*\s*$/u;

/** Le texte finit par un emoji (espaces de fin ignorés) : le signe, au web, que le clavier d'emojis est ouvert. */
export const endsWithEmoji = (text: string): boolean => TRAILING_EMOJI.test(text);

/**
 * Envoyer paraît sauf quand la touche Retour d'un clavier logiciel le fait déjà (A5, C2). iOS lit le TYPE du clavier
 * (`UITextInputMode`) ; le web ne le peut pas, il le déduit donc sans jamais retirer Envoyer sur la seule foi d'une
 * hauteur : un texte qui finit par un emoji dit le clavier d'emojis, qui n'a pas de Retour qui envoie ; et la vue qui
 * rétrécit ne dit un clavier logiciel que sur un écran tactile (`pointer: coarse`) — un bureau dont on raccourcit la
 * fenêtre n'en a pas. Écart web consigné dans `apps/web/decisions.md` (D-259, #24597).
 */
export function sendVisible(input: {
  readonly hasContent: boolean;
  readonly softwareKeyboardShown: boolean;
  readonly touchPrimary: boolean;
  readonly emojiPanelOpen: boolean;
  readonly text: string;
}): boolean {
  if (!input.hasContent) return false;
  const returnSends = input.softwareKeyboardShown && input.touchPrimary && !input.emojiPanelOpen && !endsWithEmoji(input.text);
  return !returnSends;
}

/** Le temps d'un double clic : le logement d'Envoyer reste, vide, après un envoi (#7985). */
export const SEND_SLOT_HOLD_MS = 500;

/** La barre réduite porte un point dès qu'un contenu attend — réponse, texte, vocal, pièce jointe (D3). */
export function pendingDot(input: { readonly hasContent: boolean; readonly recording: boolean; readonly replying: boolean }): boolean {
  return input.hasContent || input.recording || input.replying;
}
