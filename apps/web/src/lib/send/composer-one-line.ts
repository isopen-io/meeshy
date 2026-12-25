import { COMPOSE_LOCK_WORDS, graphemeCount } from './compose-language';

/**
 * LA BARRE TIENT SUR UNE LIGNE, ET LA LIGNE SE LIBÈRE QUAND LE TEXTE GRANDIT (#24424, planche du porteur
 * `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C, H) — jumelle de `ComposerOneLineLayout.swift`.
 *
 * Au repos : `(+)` · micro · champ [baguette · texte · @ · langue au focus] · caméra · bouton de droite.
 *
 * LA CAMÉRA ET LE MICRO SORTENT DU CHAMP (#25394, miroir iOS #25386, retour porteur du 2026-12-21) : deux portes rondes
 * posées À CÔTÉ de la capsule, le micro à sa gauche, la caméra à sa droite (#25553), au repos comme au focus. Baguette, @ et langue restent dans le champ. Trois paliers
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
/** La pastille de langue part au-delà de ce nombre de mots (A4, H1) : la question à l'envoi prend le relais. */
export const LINE_LANGUAGE_WORD_LIMIT = COMPOSE_LOCK_WORDS;

/** Une porte du champ est une cible de 44 pt, comme toute cible touchable (#8418 § 3). */
export const LINE_DOOR_WIDTH = 44;
/** Ce que le TEXTE garde, quoi qu'il arrive : sous un doigt, le champ ne se saisit plus (#24670). */
export const LINE_FIELD_TEXT_FLOOR = 44;
/** L'invite « Message… » entière : tant qu'elle ne tient pas, @ quitte le champ — taper « @ » ouvre la même liste (#25553). */
export const LINE_PLACEHOLDER_WIDTH = 88;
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
/** L'écart (`gap-2`) qui précède une porte posée à côté du champ (caméra, micro). */
export const LINE_BESIDE_GAP = 8;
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
  /** Le nombre de portes que la hauteur du champ laisse tenir au-dessus de (+), au focus (`lineAboveAddRoom`). */
  readonly aboveAddRoom: number;
  readonly offer: LineOffer;
  /** La largeur de CONTENU de la rangée, mesurée par la vue. `0` = pas encore mesurée : une largeur inconnue ne
   * déleste rien, car un délestage à tort coûte une porte que la planche met au repos (#24670). */
  readonly rowWidth: number;
  /** La barre est au repos (`composerAtRest`) : le sticker paraît à droite, en face de (+) (#25394). */
  readonly atRest: boolean;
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

/** Ce que porte la fin du champ : la langue avec le focus et un texte ou un audio (#26317), jusqu'à dix mots (A3, A4). La photo en est sortie (#25394). */
export type LineFieldEnd = 'language' | 'none';

export type LineAboveAdd = 'mention' | 'wand';

export type LinePlacement = {
  /** Le micro, porte ronde À CÔTÉ du champ (#25394). */
  readonly mic: boolean;
  /** La caméra, porte ronde à côté du champ, au repos comme au focus : toucher ouvre la caméra, l'appui long la
   * photothèque (A2) ; pendant une prise, la photothèque (I5). */
  readonly camera: boolean;
  readonly wand: LineSpot;
  readonly mention: LineSpot;
  readonly fieldEnd: LineFieldEnd;
  /** Le sticker paraît à droite du champ, qui ouvre la rangée d'emojis (B2, C1). */
  readonly stickerOnRight: boolean;
};

function fieldEndOf(context: LineContext): LineFieldEnd {
  const { offer } = context;
  if (!context.fieldFocused || context.recording || !(context.hasText || context.audioAttached)) return 'none';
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

/** Le placement que le palier du TEXTE et le focus décident, avant que la PLACE ne soulage le champ. */
function placeAt(context: LineContext): LinePlacement {
  const { offer } = context;
  const short = context.stage === 'short';
  const veryLong = context.stage === 'veryLong';
  const focused = context.fieldFocused && !context.recording;
  const risen = focused ? focusedAboveAdd(context) : [];
  return {
    mic: offer.voice && short && !context.recording && !(context.audioAttached && context.hasText),
    camera: offer.camera,
    wand: offer.effects ? spotOf('wand', focused, risen, short ? 'field' : 'aboveAdd') : 'absent',
    mention: offer.mentions ? spotOf('mention', focused, risen, veryLong ? 'aboveAdd' : 'field') : 'absent',
    fieldEnd: veryLong ? 'none' : fieldEndOf(context),
    stickerOnRight: offer.emoji && (!short || context.atRest),
  };
}

/** Les portes que ce palier pose DANS le champ : chacune prend sa cible au texte. */
function fieldDoorsOf(placement: LinePlacement): number {
  return [placement.wand === 'field', placement.mention === 'field', placement.fieldEnd !== 'none'].filter(Boolean).length;
}

/** Les portes rondes posées À CÔTÉ du champ (#25394). */
export function besideDoorsOf(placement: LinePlacement): number {
  return [placement.camera, placement.mic].filter(Boolean).length;
}

/** Ce qui reste au TEXTE dans la capsule, pour ce placement-ci et la largeur que le contexte mesure. */
export function lineFieldWidth({ context, placement }: { readonly context: LineContext; readonly placement: LinePlacement }): number {
  const right = placement.stickerOnRight || context.hasText ? LINE_RIGHT_SLOT_WIDTH : 0;
  const beside = besideDoorsOf(placement) * (LINE_DOOR_WIDTH + LINE_BESIDE_GAP);
  return context.rowWidth - LINE_ROW_CHROME - right - beside - fieldDoorsOf(placement) * LINE_DOOR_WIDTH - LINE_FIELD_BORDER;
}

/**
 * CE QU'UN CHAMP TROP ÉTROIT ABANDONNE, DANS L'ORDRE (#24670).
 *
 * **Aucun cran ne monte quoi que ce soit au-dessus de `(+)`**, et c'est la contrainte qui décide de cette liste : la
 * barre tient sur UNE ligne au repos (§ A), or une porte promue en colonne y ajoute une seconde rangée — mesuré,
 * 110 px au lieu des 72 que `check-thread-chrome` autorise. Le palier `long` du TEXTE y monte la baguette ; la place,
 * elle, ne peut pas se le permettre. Les deux délestages ne se confondent donc pas.
 *
 * On retire d'abord ce qui garde un autre chemin (#25553) : @ (taper « @ » ouvre la même liste) dès que l'invite ne tient
 * plus, puis la caméra (appui long de `(+)`, et son panneau), puis la langue. Le micro part en dernier.
 */
const SOULAGEMENTS: readonly { readonly floor: number; readonly soulager: (placement: LinePlacement) => LinePlacement }[] = [
  { floor: LINE_PLACEHOLDER_WIDTH, soulager: (placement) => (placement.mention === 'field' ? { ...placement, mention: 'absent' } : placement) },
  { floor: LINE_FIELD_TEXT_FLOOR, soulager: (placement) => ({ ...placement, camera: false }) },
  { floor: LINE_FIELD_TEXT_FLOOR, soulager: (placement) => ({ ...placement, fieldEnd: 'none' }) },
  { floor: LINE_FIELD_TEXT_FLOOR, soulager: (placement) => ({ ...placement, mic: false }) },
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
  const base = placeAt(context);
  if (!(context.rowWidth > 0)) return base;
  return SOULAGEMENTS.reduce(
    (placement, { floor, soulager }) => (lineFieldWidth({ context, placement }) >= floor ? placement : soulager(placement)),
    base,
  );
}

/** La colonne au-dessus de (+), dans l'ordre où elle se lit du haut vers le bas (B3). */
export function aboveAddOf(placement: LinePlacement): readonly LineAboveAdd[] {
  return [...(placement.mention === 'aboveAdd' ? (['mention'] as const) : []), ...(placement.wand === 'aboveAdd' ? (['wand'] as const) : [])];
}

/** Le champ ne porte plus que du texte (B3). */
export function fieldHasNoIcon(placement: LinePlacement): boolean {
  return placement.wand !== 'field' && placement.mention !== 'field' && placement.fieldEnd === 'none';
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
