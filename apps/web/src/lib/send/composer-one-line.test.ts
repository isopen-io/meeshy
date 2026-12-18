import { describe, expect, test } from 'bun:test';

import { COMPOSE_LOCK_WORDS, composeWordCount } from './compose-language';
import {
  LINE_HYSTERESIS,
  LINE_LANGUAGE_WORD_LIMIT,
  LINE_LONG_THRESHOLD,
  LINE_OFFER_EVERYTHING,
  LINE_FIELD_TEXT_FLOOR,
  LINE_VERY_LONG_THRESHOLD,
  aboveAddOf,
  fieldHasNoIcon,
  lineCharacterCount,
  lineFieldWidth,
  linePlacement,
  lineStageForWidth,
  lineStageOf,
  nextLineStage,
  offersSticker,
  pendingDot,
  sendVisible,
  type LineContext,
} from './composer-one-line';

/**
 * LA BARRE TIENT SUR UNE LIGNE ET SE LIBÈRE QUAND LE TEXTE GRANDIT (#24424,
 * `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C, H) — jumelle
 * de `ComposerOneLineLayout.swift`. La loi décide, la vue lit (J3).
 */

const context = (overrides: Partial<LineContext> = {}): LineContext => ({
  stage: 'short',
  fieldFocused: false,
  wordCount: 0,
  recording: false,
  audioAttached: false,
  hasText: false,
  offer: LINE_OFFER_EVERYTHING,
  rowWidth: 0,
  ...overrides,
});

describe('les paliers comptés sur le texte du champ (B1–B3)', () => {
  test('les seuils sont ceux de la planche : 12 puis 60 caractères', () => {
    expect(LINE_LONG_THRESHOLD).toBe(12);
    expect(LINE_VERY_LONG_THRESHOLD).toBe(60);
  });

  test('court jusqu’à 12, long au-delà, très long au-delà de 60', () => {
    expect(lineStageOf(0)).toBe('short');
    expect(lineStageOf(12)).toBe('short');
    expect(lineStageOf(13)).toBe('long');
    expect(lineStageOf(60)).toBe('long');
    expect(lineStageOf(61)).toBe('veryLong');
  });

  test('un emoji composé compte pour UN caractère, comme sur iOS', () => {
    expect(lineCharacterCount('👨‍👩‍👧‍👦')).toBe(1);
    expect(lineCharacterCount('é')).toBe(1);
    expect(lineCharacterCount('')).toBe(0);
  });
});

describe('le palier ne redescend pas d’un seul caractère au seuil (B5)', () => {
  test('il monte dès le seuil franchi', () => {
    expect(nextLineStage({ characterCount: 13, previous: 'short' })).toBe('long');
    expect(nextLineStage({ characterCount: 61, previous: 'long' })).toBe('veryLong');
    expect(nextLineStage({ characterCount: 61, previous: 'short' })).toBe('veryLong');
  });

  test('effacer un caractère au seuil garde le palier', () => {
    expect(nextLineStage({ characterCount: 12, previous: 'long' })).toBe('long');
    expect(nextLineStage({ characterCount: 60, previous: 'veryLong' })).toBe('veryLong');
  });

  test('l’hystérésis vaut au moins un mot, et le palier redescend une fois passée', () => {
    expect(LINE_HYSTERESIS).toBeGreaterThanOrEqual(5);
    expect(nextLineStage({ characterCount: LINE_LONG_THRESHOLD - LINE_HYSTERESIS + 1, previous: 'long' })).toBe('long');
    expect(nextLineStage({ characterCount: LINE_LONG_THRESHOLD - LINE_HYSTERESIS, previous: 'long' })).toBe('short');
    expect(nextLineStage({ characterCount: LINE_VERY_LONG_THRESHOLD - LINE_HYSTERESIS, previous: 'veryLong' })).toBe('long');
  });

  test('un champ vidé repart au palier court, quelle que soit la mémoire', () => {
    expect(nextLineStage({ characterCount: 0, previous: 'veryLong' })).toBe('short');
  });
});

describe('au repos, tout tient dans le champ (A1, A2, B1)', () => {
  test('court et sans focus : micro, baguette, emoji, @ dans le champ, la photo au bout', () => {
    const placement = linePlacement(context());
    expect(placement).toEqual({ mic: true, wand: 'field', emoji: true, mention: 'field', fieldEnd: 'photo', stickerOnRight: false });
    expect(aboveAddOf(placement)).toEqual([]);
  });

  test('avec le focus, la pastille de langue remplace la photo (A3)', () => {
    expect(linePlacement(context({ fieldFocused: true })).fieldEnd).toBe('language');
  });

  test('au-delà de dix mots, la pastille part (A4, H1) — le seuil est celui du verrou du détecteur', () => {
    expect(LINE_LANGUAGE_WORD_LIMIT).toBe(COMPOSE_LOCK_WORDS);
    expect(linePlacement(context({ fieldFocused: true, wordCount: 10 })).fieldEnd).toBe('language');
    expect(linePlacement(context({ fieldFocused: true, wordCount: 11 })).fieldEnd).toBe('none');
  });

  test('une porte sans action n’est jamais posée (loi 4)', () => {
    const placement = linePlacement(
      context({ offer: { voice: false, effects: false, emoji: false, mentions: false, camera: false, language: false } }),
    );
    expect(placement).toEqual({ mic: false, wand: 'absent', emoji: false, mention: 'absent', fieldEnd: 'none', stickerOnRight: false });
  });
});

describe('la ligne se libère quand le texte grandit (B2, B3)', () => {
  test('long : le micro part, la baguette monte au-dessus de (+), l’emoji devient le sticker à droite', () => {
    const placement = linePlacement(context({ stage: 'long', fieldFocused: true, wordCount: 3, hasText: true }));
    expect(placement.mic).toBe(false);
    expect(placement.wand).toBe('aboveAdd');
    expect(placement.emoji).toBe(false);
    expect(placement.stickerOnRight).toBe(true);
    expect(placement.mention).toBe('field');
    expect(placement.fieldEnd).toBe('language');
    expect(aboveAddOf(placement)).toEqual(['wand']);
  });

  test('très long : @ monte au-dessus de la baguette et le champ ne porte plus que du texte', () => {
    const placement = linePlacement(context({ stage: 'veryLong', fieldFocused: true, wordCount: 4, hasText: true }));
    expect(aboveAddOf(placement)).toEqual(['mention', 'wand']);
    expect(placement.fieldEnd).toBe('none');
    expect(fieldHasNoIcon(placement)).toBe(true);
  });
});

describe('le vocal (I3, I9, I12)', () => {
  test('pendant une prise, le micro quitte le champ', () => {
    expect(linePlacement(context({ recording: true })).mic).toBe(false);
  });

  test('un vocal joint et du texte : le micro ne revient pas (un message porte un seul vocal)', () => {
    expect(linePlacement(context({ audioAttached: true, hasText: true })).mic).toBe(false);
    expect(linePlacement(context({ audioAttached: true, hasText: false })).mic).toBe(true);
  });

  test('pendant une prise, la fin du champ reste la photo, même avec le focus', () => {
    expect(linePlacement(context({ recording: true, fieldFocused: true })).fieldEnd).toBe('photo');
  });
});

describe('le bouton de droite : sticker ou Envoyer (A5, C1, C2)', () => {
  test('le sticker paraît quand un mot appelle un emoji, ou au palier long', () => {
    const short = linePlacement(context());
    const long = linePlacement(context({ stage: 'long' }));
    expect(offersSticker({ suggested: false, placement: short })).toBe(false);
    expect(offersSticker({ suggested: true, placement: short })).toBe(true);
    expect(offersSticker({ suggested: false, placement: long })).toBe(true);
  });

  test('Envoyer paraît sans clavier logiciel, ou avec le panneau d’emojis ; jamais sans contenu', () => {
    expect(sendVisible({ hasContent: true, softwareKeyboardShown: false, emojiPanelOpen: false })).toBe(true);
    expect(sendVisible({ hasContent: true, softwareKeyboardShown: true, emojiPanelOpen: false })).toBe(false);
    expect(sendVisible({ hasContent: true, softwareKeyboardShown: true, emojiPanelOpen: true })).toBe(true);
    expect(sendVisible({ hasContent: false, softwareKeyboardShown: false, emojiPanelOpen: true })).toBe(false);
  });
});

describe('la barre réduite porte un point dès qu’un contenu attend (D3)', () => {
  test('texte, vocal, pièce jointe ou réponse', () => {
    expect(pendingDot({ hasContent: false, recording: false, replying: false })).toBe(false);
    expect(pendingDot({ hasContent: true, recording: false, replying: false })).toBe(true);
    expect(pendingDot({ hasContent: false, recording: true, replying: false })).toBe(true);
    expect(pendingDot({ hasContent: false, recording: false, replying: true })).toBe(true);
  });
});

describe('le compte de mots est celui du détecteur de langue (H1)', () => {
  test('les espaces et retours séparent, rien ne compte un champ vide', () => {
    expect(composeWordCount('')).toBe(0);
    expect(composeWordCount('   ')).toBe(0);
    expect(composeWordCount('un deux\ntrois')).toBe(3);
  });
});

/**
 * LA LIGNE SE DÉLESTE AUSSI PAR MANQUE DE PLACE (#24670) — à 320 px, les cinq
 * portes du palier `short` laissaient 14 px au texte, soit moins qu'un doigt.
 * Le palier de LARGEUR se compose avec celui du TEXTE : le rang retenu est le
 * plus haut des deux, et l'ordre de délestage reste celui de la planche.
 */
describe('le palier de largeur (#24670)', () => {
  const large = (rowWidth: number, overrides: Partial<LineContext> = {}) => context({ rowWidth, ...overrides });

  test('une largeur inconnue ne déleste rien : le palier du texte vaut seul', () => {
    expect(lineStageForWidth(large(0))).toBe('short');
    expect(linePlacement(large(0)).mic).toBe(true);
  });

  test('à 390 et 375 px, les cinq portes du repos tiennent avec un champ d’au moins 44 px', () => {
    expect(lineStageForWidth(large(390))).toBe('short');
    expect(lineStageForWidth(large(375))).toBe('short');
  });

  test('à 320 px, le palier du repos ne tient pas : la ligne se déleste d’un cran', () => {
    expect(lineStageForWidth(large(320))).toBe('long');
  });

  test('le délestage suit l’ordre de la planche : le micro part, la baguette monte, l’emoji passe à droite', () => {
    const placement = linePlacement(large(320));
    expect(placement.mic).toBe(false);
    expect(placement.wand).toBe('aboveAdd');
    expect(placement.stickerOnRight).toBe(true);
    expect(placement.mention).toBe('field');
  });

  test('à 320 px, le champ délesté garde au moins son plancher', () => {
    expect(lineFieldWidth({ ...large(320), stage: lineStageForWidth(large(320)) })).toBeGreaterThanOrEqual(LINE_FIELD_TEXT_FLOOR);
  });

  test('le besoin se compte sur les portes OFFERTES, jamais sur un littéral : sans caméra ni mention, le repos tient à 320 px', () => {
    expect(lineStageForWidth(large(320, { offer: { ...LINE_OFFER_EVERYTHING, camera: false, mentions: false } }))).toBe('short');
  });

  test('la largeur ne fait jamais DESCENDRE le palier que le texte a monté', () => {
    expect(linePlacement(large(430, { stage: 'veryLong' })).mention).toBe('aboveAdd');
    expect(linePlacement(large(430, { stage: 'long' })).mic).toBe(false);
  });

  test('le palier de largeur n’entre pas dans l’hystérésis du texte', () => {
    expect(nextLineStage({ characterCount: 0, previous: 'short' })).toBe('short');
  });
});
