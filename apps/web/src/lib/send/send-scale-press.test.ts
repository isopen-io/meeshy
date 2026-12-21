import { describe, expect, test } from 'bun:test';

import {
  SEND_BIGGER_STEP,
  SEND_SCALE_CANCEL_PX,
  SEND_SCALE_DELAY_MS,
  SEND_SCALE_STEP_PX,
  SEND_SCALE_THRESHOLD_PX,
  SEND_SMALLER_STEP,
  sendPressEnd,
  sendPressMoved,
  sendPressStart,
  sendPressStep,
  sendScaleStepOf,
  type SendPress,
} from './send-scale-press';

/**
 * LE GESTE D'ENVOYER (#23153, jumelle web de `ComposerSendPress` iOS, #23152) : un toucher envoie ; un appui bref puis
 * un glissé vertical franc règle la taille, palier par palier ; revenir au départ rend la taille par défaut ; glisser
 * loin de côté annule ; l'appui long immobile envoie comme un toucher.
 */
const moved = (press: SendPress, ...moves: readonly { readonly elapsedMs: number; readonly dx: number; readonly dy: number }[]): SendPress =>
  moves.reduce((state, move) => sendPressMoved(state, move), press);

describe('les constantes sont celles d’iOS', () => {
  test('180 ms, 10 px pour armer, 80 px de côté pour annuler, 28 px par palier ; « plus grand » = +2, « plus petit » = −1', () => {
    expect(SEND_SCALE_DELAY_MS).toBe(180);
    expect(SEND_SCALE_THRESHOLD_PX).toBe(10);
    expect(SEND_SCALE_CANCEL_PX).toBe(80);
    expect(SEND_SCALE_STEP_PX).toBe(28);
    expect(SEND_BIGGER_STEP).toBe(2);
    expect(SEND_SMALLER_STEP).toBe(-1);
  });
});

describe('sendScaleStepOf — le palier suit le doigt, borné à −2…+4', () => {
  test('vers le HAUT agrandit, vers le BAS réduit', () => {
    expect(sendScaleStepOf(-28)).toBe(1);
    expect(sendScaleStepOf(-56)).toBe(2);
    expect(sendScaleStepOf(28)).toBe(-1);
  });

  test('l’arrondi est celui de Swift (au plus proche, la moitié loin de zéro), sans zéro négatif', () => {
    expect(sendScaleStepOf(-14)).toBe(1);
    expect(sendScaleStepOf(14)).toBe(-1);
    expect(Object.is(sendScaleStepOf(3), 0)).toBe(true);
  });

  test('borné : très haut = +4, très bas = −2', () => {
    expect(sendScaleStepOf(-1000)).toBe(4);
    expect(sendScaleStepOf(1000)).toBe(-2);
  });
});

describe('la loi du geste', () => {
  test('un toucher envoie, taille inchangée', () => {
    expect(sendPressEnd(sendPressStart({ scales: true }))).toEqual({ kind: 'send', step: null });
  });

  test('un glissé AVANT le délai ne règle rien : un toucher qui dérive envoie (D-259)', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 60, dx: 0, dy: -40 });
    expect(sendPressStep(press)).toBeNull();
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: null });
  });

  test('appui bref puis glissé vers le haut : le palier suit, lâcher envoie à ce palier', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 200, dx: 0, dy: -12 }, { elapsedMs: 260, dx: 0, dy: -60 });
    expect(sendPressStep(press)).toBe(2);
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: 2 });
  });

  test('un glissé sous le seuil après le délai n’arme pas', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 300, dx: 0, dy: -9 });
    expect(sendPressStep(press)).toBeNull();
  });

  test('revenir au point de départ rend la taille par défaut — le geste est annulable', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 200, dx: 0, dy: -60 }, { elapsedMs: 300, dx: 0, dy: 0 });
    expect(sendPressStep(press)).toBe(0);
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: 0 });
  });

  test('vers le bas réduit, jusqu’à −2', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 200, dx: 0, dy: 20 }, { elapsedMs: 300, dx: 0, dy: 200 });
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: -2 });
  });

  test('glisser loin de côté annule, rien ne part — même en réglage', () => {
    const before = moved(sendPressStart({ scales: true }), { elapsedMs: 10, dx: 81, dy: 0 });
    expect(sendPressEnd(before)).toEqual({ kind: 'none' });
    const during = moved(sendPressStart({ scales: true }), { elapsedMs: 200, dx: 0, dy: -40 }, { elapsedMs: 300, dx: -90, dy: -40 });
    expect(sendPressStep(during)).toBeNull();
    expect(sendPressEnd(during)).toEqual({ kind: 'none' });
  });

  test('une annulation ne se rattrape pas', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 10, dx: 100, dy: 0 }, { elapsedMs: 300, dx: 0, dy: -60 });
    expect(sendPressEnd(press)).toEqual({ kind: 'none' });
  });

  test('l’appui long IMMOBILE envoie comme un toucher (réservé à la programmation, #24574)', () => {
    const press = moved(sendPressStart({ scales: true }), { elapsedMs: 900, dx: 2, dy: 3 });
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: null });
  });

  test('sans texte à agrandir, le glissé ne règle rien (un geste sans effet ne se pose pas)', () => {
    const press = moved(sendPressStart({ scales: false }), { elapsedMs: 200, dx: 0, dy: -80 });
    expect(sendPressStep(press)).toBeNull();
    expect(sendPressEnd(press)).toEqual({ kind: 'send', step: null });
  });
});
