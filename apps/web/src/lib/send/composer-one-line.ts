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

/** Une porte du champ est une cible de 44 pt, comme toute cible touchable (#8418 § 3). */
export const LINE_DOOR_WIDTH = 44;
/** Ce que le TEXTE garde, quoi qu'il arrive : sous un doigt, le champ ne se saisit plus (#24670). */
export const LINE_FIELD_TEXT_FLOOR = 44;
/**
 * Ce que la rangée prend autour de la capsule, DANS sa boîte de contenu : la porte `(+)` (44) et deux `gap-2` (16).
 * `px-3` n'y figure pas — `rowWidth` est la largeur de CONTENU de la rangée, padding déjà retiré.
 *
 * **Ses deux sens de dérive n'ont pas le même garde.** S'il GROSSIT, le champ rétrécit et `check-phone-frame.mjs`
 * § 3 le dit, puisqu'il mesure le champ rendu contre 44 px. S'il RÉTRÉCIT — une porte retirée, un `gap` resserré —,
 * la loi déleste alors qu'il y avait la place : le champ reste au-dessus de son plancher, tout est vert, et
 * l'utilisateur a perdu une porte au repos sans que personne l'ait décidé. Ce sens-là est épinglé par
 * `check-composer-band.mjs`, qui mesure le coût RENDU et le compare à cette constante.
 */
export const LINE_ROW_CHROME = 60;
/** Le bouton de droite, quand il paraît (sticker ou Envoyer). */
export const LINE_RIGHT_SLOT_WIDTH = 44;
/** Le trait de la capsule, pris sur le texte des deux côtés (1,5 px chacun). */
export const LINE_FIELD_BORDER = 3;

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
  /** La largeur de CONTENU de la rangée, mesurée par la vue. `0` = pas encore mesurée : une largeur inconnue ne
   * déleste rien, car un délestage à tort coûte une porte que la planche met au repos (#24670). */
  readonly rowWidth: number;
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

function placeAt({ context, stage }: { readonly context: LineContext; readonly stage: LineStage }): LinePlacement {
  const { offer } = context;
  const short = stage === 'short';
  const veryLong = stage === 'veryLong';
  return {
    mic: offer.voice && short && !context.recording && !(context.audioAttached && context.hasText),
    wand: offer.effects ? (short ? 'field' : 'aboveAdd') : 'absent',
    emoji: offer.emoji && short,
    mention: offer.mentions ? (veryLong ? 'aboveAdd' : 'field') : 'absent',
    fieldEnd: veryLong ? 'none' : fieldEndOf(context),
    stickerOnRight: offer.emoji && !short,
  };
}

/** Les portes que ce palier pose DANS le champ : chacune prend sa cible au texte. */
function fieldDoorsOf(placement: LinePlacement): number {
  return [placement.mic, placement.wand === 'field', placement.emoji, placement.mention === 'field', placement.fieldEnd !== 'none'].filter(Boolean).length;
}

/** Ce qui reste au TEXTE dans la capsule, pour ce placement-ci et la largeur que le contexte mesure. */
export function lineFieldWidth({ context, placement }: { readonly context: LineContext; readonly placement: LinePlacement }): number {
  const right = placement.stickerOnRight || context.hasText ? LINE_RIGHT_SLOT_WIDTH : 0;
  return context.rowWidth - LINE_ROW_CHROME - right - fieldDoorsOf(placement) * LINE_DOOR_WIDTH - LINE_FIELD_BORDER;
}

/**
 * CE QU'UN CHAMP TROP ÉTROIT ABANDONNE, DANS L'ORDRE (#24670).
 *
 * **Aucun cran ne monte quoi que ce soit au-dessus de `(+)`**, et c'est la contrainte qui décide de cette liste : la
 * barre tient sur UNE ligne au repos (§ A), or une porte promue en colonne y ajoute une seconde rangée — mesuré,
 * 110 px au lieu des 72 que `check-thread-chrome` autorise. Le palier `long` du TEXTE y monte la baguette ; la place,
 * elle, ne peut pas se le permettre. Les deux délestages ne se confondent donc pas.
 *
 * Chaque cran reste un état que la planche DESSINE — celui que le texte produit en grandissant : le micro quitte la
 * barre à `long` (B2), la fin du champ se vide à `veryLong` (B3). On ne retire que ce qui est déjà retirable.
 */
const SOULAGEMENTS: readonly ((placement: LinePlacement) => LinePlacement)[] = [
  (placement) => ({ ...placement, mic: false }),
  (placement) => ({ ...placement, fieldEnd: 'none' }),
];

/**
 * OÙ CHAQUE PORTE SE POSE. Le palier du TEXTE place (B1–B3), puis la PLACE soulage le champ tant que le texte n'a pas
 * son plancher — jamais l'inverse : une ligne que le texte a dépouillée ne se recharge pas. Une largeur de `0` (pas
 * encore mesurée) ne soulage rien.
 *
 * Le besoin se compte sur les portes réellement POSÉES, donc sur le jeu OFFERT : une conversation sans caméra ni
 * mention garde son micro là où une conversation complète le perd. Aucun littéral « cinq portes ».
 */
export function linePlacement(context: LineContext): LinePlacement {
  const base = placeAt({ context, stage: context.stage });
  if (!(context.rowWidth > 0)) return base;
  return SOULAGEMENTS.reduce(
    (placement, soulager) => (lineFieldWidth({ context, placement }) >= LINE_FIELD_TEXT_FLOOR ? placement : soulager(placement)),
    base,
  );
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
