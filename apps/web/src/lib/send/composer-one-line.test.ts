import { describe, expect, test } from 'bun:test';

import { COMPOSE_LOCK_WORDS, composeWordCount } from './compose-language';
import {
  LINE_HYSTERESIS,
  LINE_LANGUAGE_WORD_LIMIT,
  LINE_LONG_THRESHOLD,
  LINE_OFFER_EVERYTHING,
  LINE_FIELD_TEXT_FLOOR,
  LINE_PLACEHOLDER_WIDTH,
  LINE_BESIDE_GAP,
  LINE_DOOR_WIDTH,
  LINE_VERY_LONG_THRESHOLD,
  aboveAddOf,
  fieldHasNoIcon,
  lineCharacterCount,
  lineFieldWidth,
  linePlacement,
  lineStageOf,
  nextLineStage,
  offersSticker,
  pendingDot,
  sendVisible,
  endsWithEmoji,
  lineAboveAddRoom,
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
  aboveAddRoom: 0,
  offer: LINE_OFFER_EVERYTHING,
  rowWidth: 0,
  atRest: false,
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
  test('court et sans focus : baguette et @ dans le champ ; caméra et micro À CÔTÉ du champ (#25394, iOS #25386)', () => {
    const placement = linePlacement(context());
    expect(placement).toEqual({ mic: true, camera: true, wand: 'field', mention: 'field', fieldEnd: 'none', stickerOnRight: false });
    expect(aboveAddOf(placement)).toEqual([]);
  });

  test('avec le focus, la pastille de langue paraît au bout du champ dès qu’il y a un texte ou un audio (A3, #26317)', () => {
    expect(linePlacement(context({ fieldFocused: true })).fieldEnd).toBe('none');
    expect(linePlacement(context({ fieldFocused: true, hasText: true })).fieldEnd).toBe('language');
    expect(linePlacement(context({ fieldFocused: true, audioAttached: true })).fieldEnd).toBe('language');
  });

  test('la caméra et le micro restent à côté du champ au focus : le focus ne les retire plus (#25394)', () => {
    const placement = linePlacement(context({ fieldFocused: true }));
    expect(placement.camera).toBe(true);
    expect(placement.mic).toBe(true);
  });

  test('au repos, le sticker paraît à droite : (+) à gauche, le sticker à droite (#25394)', () => {
    expect(linePlacement(context({ atRest: true })).stickerOnRight).toBe(true);
    expect(linePlacement(context({ atRest: true, offer: { ...LINE_OFFER_EVERYTHING, emoji: false } })).stickerOnRight).toBe(false);
  });

  test('au-delà de dix mots, la pastille part (A4, H1) ', () => {
    expect(LINE_LANGUAGE_WORD_LIMIT).toBe(COMPOSE_LOCK_WORDS);
    expect(linePlacement(context({ fieldFocused: true, hasText: true, wordCount: 10 })).fieldEnd).toBe('language');
    expect(linePlacement(context({ fieldFocused: true, hasText: true, wordCount: 11 })).fieldEnd).toBe('none');
  });

  test('une porte sans action n’est jamais posée (loi 4)', () => {
    const placement = linePlacement(
      context({ offer: { voice: false, effects: false, emoji: false, mentions: false, camera: false, language: false } }),
    );
    expect(placement).toEqual({ mic: false, camera: false, wand: 'absent', mention: 'absent', fieldEnd: 'none', stickerOnRight: false });
  });
});

describe('la ligne se libère quand le texte grandit (B2, B3)', () => {
  test('long : le micro part, la baguette monte au-dessus de (+), le sticker paraît à droite', () => {
    const placement = linePlacement(context({ stage: 'long', wordCount: 3, hasText: true }));
    expect(placement.mic).toBe(false);
    expect(placement.wand).toBe('aboveAdd');
    expect(placement.stickerOnRight).toBe(true);
    expect(placement.mention).toBe('field');
    expect(placement.camera).toBe(true);
    expect(aboveAddOf(placement)).toEqual(['wand']);
  });

  test('très long : @ monte au-dessus de la baguette et le champ ne porte plus que du texte', () => {
    const placement = linePlacement(context({ stage: 'veryLong', wordCount: 4, hasText: true }));
    expect(aboveAddOf(placement)).toEqual(['mention', 'wand']);
    expect(placement.fieldEnd).toBe('none');
    expect(fieldHasNoIcon(placement)).toBe(true);
  });
});

describe('au focus, le champ ne porte que la langue (retour porteur #24546, iOS `ComposerOneLineLayout`)', () => {
  test('ni baguette, ni @ : la langue seule dans le champ, quel que soit le palier', () => {
    for (const stage of ['short', 'long'] as const) {
      const placement = linePlacement(context({ stage, fieldFocused: true, wordCount: 2, hasText: true }));
      expect({ stage, wand: placement.wand, mention: placement.mention, fieldEnd: placement.fieldEnd }).toEqual({
        stage,
        wand: 'absent',
        mention: 'absent',
        fieldEnd: 'language',
      });
    }
  });

  test('la baguette puis @ remontent au-dessus de (+), selon la place que la hauteur du champ leur fait', () => {
    expect(aboveAddOf(linePlacement(context({ fieldFocused: true, aboveAddRoom: 1 })))).toEqual(['wand']);
    expect(aboveAddOf(linePlacement(context({ fieldFocused: true, aboveAddRoom: 2 })))).toEqual(['mention', 'wand']);
    expect(aboveAddOf(linePlacement(context({ fieldFocused: true, aboveAddRoom: 5, offer: { ...LINE_OFFER_EVERYTHING, effects: false } })))).toEqual(['mention']);
  });

  test('le sticker à droite garde son palier long, focus ou non', () => {
    expect(linePlacement(context({ stage: 'long', fieldFocused: true })).stickerOnRight).toBe(true);
  });

  test('pendant une prise, le focus ne change rien : la ligne est celle de la prise', () => {
    const placement = linePlacement(context({ recording: true, fieldFocused: true }));
    expect(placement.wand).toBe('field');
    expect(placement.mention).toBe('field');
    expect(placement.fieldEnd).toBe('none');
  });

  test('la place au-dessus de (+) : une porte de 44 px et son écart par palier de hauteur au-delà de la ligne', () => {
    expect(lineAboveAddRoom(0)).toBe(0);
    expect(lineAboveAddRoom(47)).toBe(0);
    expect(lineAboveAddRoom(91)).toBe(0);
    expect(lineAboveAddRoom(92)).toBe(1);
    expect(lineAboveAddRoom(140)).toBe(2);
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

  test('pendant une prise, la caméra reste à côté du champ et la fin du champ reste vide, même avec le focus', () => {
    expect(linePlacement(context({ recording: true, fieldFocused: true })).fieldEnd).toBe('none');
    expect(linePlacement(context({ recording: true, fieldFocused: true })).camera).toBe(true);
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

  const keyboard = (overrides: Partial<Parameters<typeof sendVisible>[0]> = {}) =>
    sendVisible({ hasContent: true, softwareKeyboardShown: true, touchPrimary: true, emojiPanelOpen: false, text: 'Bonjour', ...overrides });

  test('Envoyer paraît sans clavier logiciel, ou avec le panneau d’emojis ; jamais sans contenu', () => {
    expect(keyboard({ softwareKeyboardShown: false })).toBe(true);
    expect(keyboard()).toBe(false);
    expect(keyboard({ emojiPanelOpen: true })).toBe(true);
    expect(keyboard({ hasContent: false, softwareKeyboardShown: false, emojiPanelOpen: true })).toBe(false);
  });

  test('un texte qui finit par un emoji dit le clavier d’emojis, qui n’a pas de Retour : Envoyer paraît (A5, C2)', () => {
    expect(keyboard({ text: 'Bonjour 😂' })).toBe(true);
    expect(keyboard({ text: 'Bravo 👍🏽 ' })).toBe(true);
    expect(keyboard({ text: 'On part 🇫🇷' })).toBe(true);
    expect(keyboard({ text: 'Rendez-vous à 10' })).toBe(false);
    expect(keyboard({ text: 'Meeshy®' })).toBe(false);
  });

  test('sans écran tactile, la vue qui rétrécit n’est pas un clavier : Envoyer reste (fenêtre raccourcie au bureau)', () => {
    expect(keyboard({ touchPrimary: false })).toBe(true);
  });

  test('endsWithEmoji : le dernier graphème du texte, espaces de fin ignorés', () => {
    expect(endsWithEmoji('😂')).toBe(true);
    expect(endsWithEmoji('ok 👨‍👩‍👧')).toBe(true);
    expect(endsWithEmoji('❤️')).toBe(true);
    expect(endsWithEmoji('😂 merci')).toBe(false);
    expect(endsWithEmoji('')).toBe(false);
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
 * LA PLACE SOULAGE LE CHAMP (#24670) — à 320 px, les cinq portes du repos laissaient 14 px au texte, soit moins
 * qu'un doigt. La porte emoji partie (iOS #24592), les quatre qui restent tiennent au repos ; c'est le bouton de
 * droite d'un texte court, ou une rangée plus étroite, qui demande encore à la place de soulager. La place déleste à son tour, mais JAMAIS en montant une porte au-dessus de `(+)` : la barre tient sur
 * une ligne au repos (§ A), et une porte promue en colonne coûte une seconde rangée — 110 px mesurés contre 72.
 */
describe('la place soulage le champ (#24670)', () => {
  const a = (rowWidth: number, overrides: Partial<LineContext> = {}) => context({ rowWidth, ...overrides });
  const champ = (c: LineContext) => lineFieldWidth({ context: c, placement: linePlacement(c) });

  test('une largeur inconnue ne soulage rien : le palier du texte vaut seul', () => {
    expect(linePlacement(a(0)).mic).toBe(true);
    expect(linePlacement(a(0)).camera).toBe(true);
  });

  test('à 375, 390 et 430 px, le micro, la caméra et la baguette tiennent, et l’invite du champ se lit entière (#25553)', () => {
    for (const largeur of [375 - 24, 390 - 24, 430 - 24]) {
      const placement = linePlacement(a(largeur, { atRest: true }));
      expect({ largeur, mic: placement.mic, camera: placement.camera, wand: placement.wand }).toEqual({ largeur, mic: true, camera: true, wand: 'field' });
      expect(champ(a(largeur, { atRest: true }))).toBeGreaterThanOrEqual(LINE_PLACEHOLDER_WIDTH);
    }
  });

  test('@ cède sa place à l’invite, et revient dès que la rangée est assez large (#25553)', () => {
    expect(linePlacement(a(375 - 24, { atRest: true })).mention).toBe('absent');
    expect(linePlacement(a(600, { atRest: true })).mention).toBe('field');
  });

  test('les portes posées À CÔTÉ du champ se comptent sur sa place, avec leur écart', () => {
    const placement = linePlacement(a(1000));
    const sans = { ...placement, mic: false, camera: false };
    expect(lineFieldWidth({ context: a(1000), placement }) - lineFieldWidth({ context: a(1000), placement: sans })).toBe(-2 * (LINE_DOOR_WIDTH + LINE_BESIDE_GAP));
  });

  test('à 320 px, sticker de droite compris, le micro reste : la caméra cède, l’appui long de (+) et son panneau la gardent (#25553)', () => {
    const placement = linePlacement(a(320 - 24, { atRest: true }));
    expect(placement.mic).toBe(true);
    expect(placement.camera).toBe(false);
    expect(placement.wand).toBe('field');
    expect(placement.mention).toBe('absent');
    expect(champ(a(320 - 24, { atRest: true }))).toBeGreaterThanOrEqual(LINE_FIELD_TEXT_FLOOR);
    expect(champ(a(320 - 24))).toBeGreaterThanOrEqual(LINE_FIELD_TEXT_FLOOR);
  });

  test('aucun soulagement ne monte une porte au-dessus de (+) : la ligne reste UNE ligne', () => {
    for (const largeur of [320 - 24, 280, 200, 120]) {
      for (const hasText of [false, true]) {
        expect(aboveAddOf(linePlacement(a(largeur, { hasText })))).toEqual([]);
        expect(linePlacement(a(largeur, { hasText })).wand).toBe('field');
      }
    }
  });

  test('à 320 px, un texte court occupe le bouton de droite : le micro reste, @ puis la caméra cèdent', () => {
    const placement = linePlacement(a(320 - 24, { hasText: true }));
    expect(placement.mic).toBe(true);
    expect(placement.mention).toBe('absent');
    expect(placement.camera).toBe(false);
    expect(champ(a(320 - 24, { hasText: true }))).toBeGreaterThanOrEqual(LINE_FIELD_TEXT_FLOOR);
  });

  test('plus étroit encore, au focus, la langue quitte la fin du champ à son tour', () => {
    const placement = linePlacement(a(240, { hasText: true, fieldFocused: true }));
    expect(placement.mic).toBe(true);
    expect(placement.camera).toBe(false);
    expect(placement.fieldEnd).toBe('none');
    expect(champ(a(240, { hasText: true, fieldFocused: true }))).toBeGreaterThanOrEqual(LINE_FIELD_TEXT_FLOOR);
  });

  test('le besoin se compte sur les portes OFFERTES : sans caméra ni mention, le micro reste à 320 px', () => {
    expect(linePlacement(a(320 - 24, { hasText: true, offer: { ...LINE_OFFER_EVERYTHING, camera: false, mentions: false } })).mic).toBe(true);
  });

  test('la place ne RECHARGE jamais une ligne que le texte a dépouillée', () => {
    expect(linePlacement(a(430 - 24, { stage: 'veryLong' })).mention).toBe('aboveAdd');
    expect(linePlacement(a(430 - 24, { stage: 'long' })).mic).toBe(false);
  });

  test('la place n’entre pas dans l’hystérésis du texte', () => {
    expect(nextLineStage({ characterCount: 0, previous: 'short' })).toBe('short');
  });
});
