import { describe, expect, test } from 'bun:test';

import { SCENE_OBJECT_MIN_RENDERED_SIDE } from '@meeshy/shared/utils/scene-object-scale';

import {
  IDENTITY_POSE,
  clampPose,
  committedPose,
  movedBy,
  rotatedBy,
  scaledBy,
  type StudioPose,
} from './studio-pose';

const pose = (partial: Partial<StudioPose> = {}): StudioPose => ({ ...IDENTITY_POSE, ...partial });

describe('clampPose — une pose ÉCRITE telle que le studio la lit', () => {
  test('la pose neutre est le centre, à l’échelle 1, sans rotation', () => {
    expect(IDENTITY_POSE).toEqual({ x: 0.5, y: 0.5, scale: 1, rotation: 0 });
  });

  test('l’ancre reste DANS la scène — un objet ne se perd jamais hors cadre', () => {
    expect(clampPose(pose({ x: 1.4, y: -0.3 }))).toEqual({ x: 1, y: 0, scale: 1, rotation: 0 });
  });

  test('une échelle écrite se lit TELLE QUELLE — ni plafond ni plancher (loi de taille partagée, #22967)', () => {
    expect(clampPose(pose({ scale: 12 })).scale).toBe(12);
    expect(clampPose(pose({ scale: 1e6 })).scale).toBe(1e6);
    expect(clampPose(pose({ scale: 0.01 })).scale).toBe(0.01);
  });

  test('une échelle NULLE, négative ou non finie revient à 1, jamais à une borne', () => {
    expect(clampPose(pose({ scale: 0 })).scale).toBe(1);
    expect(clampPose(pose({ scale: Number.NaN })).scale).toBe(1);
    expect(clampPose(pose({ scale: -2 })).scale).toBe(1);
    expect(clampPose(pose({ scale: Number.POSITIVE_INFINITY })).scale).toBe(1);
  });

  test('la rotation se ramène dans (−180, 180] — deux tours ne valent pas 720°', () => {
    expect(clampPose(pose({ rotation: 450 })).rotation).toBe(90);
    expect(clampPose(pose({ rotation: -450 })).rotation).toBe(-90);
    expect(clampPose(pose({ rotation: 180 })).rotation).toBe(180);
  });

  test('une rotation non finie retombe à zéro', () => {
    expect(clampPose(pose({ rotation: Number.NaN })).rotation).toBe(0);
  });
});

describe('les trois gestes rendent une pose LISIBLE, sans plafond d’échelle', () => {
  test('déplacer ajoute une fraction de scène et reste dans le cadre', () => {
    expect(movedBy(pose(), 0.25, -0.25)).toEqual({ x: 0.75, y: 0.25, scale: 1, rotation: 0 });
    expect(movedBy(pose(), 9, 9)).toEqual({ x: 1, y: 1, scale: 1, rotation: 0 });
  });

  test('l’échelle est MULTIPLICATIVE — un pincement compose, il ne remplace pas', () => {
    expect(scaledBy(pose({ scale: 2 }), 1.5).scale).toBe(3);
  });

  test('agrandir n’a AUCUN plafond — l’ancien 4 ne retient plus rien', () => {
    expect(scaledBy(pose({ scale: 3 }), 10).scale).toBe(30);
    expect(scaledBy(pose({ scale: 1000 }), 1000).scale).toBe(1e6);
  });

  test('un facteur nul, négatif ou non fini laisse l’objet où il était', () => {
    [0, -1, Number.NaN, Number.POSITIVE_INFINITY].forEach((factor) => {
      expect(scaledBy(pose({ scale: 2.5 }), factor).scale).toBe(2.5);
    });
  });

  test('un produit qui déborde laisse l’objet où il était', () => {
    expect(scaledBy(pose({ scale: Number.MAX_VALUE }), 10).scale).toBe(Number.MAX_VALUE);
  });

  test('tourner ajoute des degrés et se ramène dans le tour', () => {
    expect(rotatedBy(pose({ rotation: 170 }), 20).rotation).toBe(-170);
  });

  test('un geste ne touche QUE sa dimension', () => {
    expect(movedBy(pose({ scale: 2, rotation: 30 }), 0.1, 0)).toEqual({ x: 0.6, y: 0.5, scale: 2, rotation: 30 });
    expect(rotatedBy(pose({ x: 0.2, scale: 2 }), 15)).toEqual({ x: 0.2, y: 0.5, scale: 2, rotation: 15 });
  });
});

describe('committedPose — la pose qu’un geste COMMET sur un objet dont on connaît le côté', () => {
  const TEXT_SIDE = 96;

  test('agrandir n’a aucun plafond', () => {
    expect(committedPose({ current: pose(), requested: pose({ scale: 30 }), unitSide: TEXT_SIDE }).scale).toBe(30);
  });

  test('réduire s’arrête quand le plus petit côté RENDU vaut 5 px de la scène de référence', () => {
    const committed = committedPose({ current: pose(), requested: pose({ scale: 0.001 }), unitSide: TEXT_SIDE });
    expect(committed.scale).toBe(SCENE_OBJECT_MIN_RENDERED_SIDE / TEXT_SIDE);
    expect(committed.scale * TEXT_SIDE).toBeCloseTo(SCENE_OBJECT_MIN_RENDERED_SIDE, 9);
  });

  test('au-dessus du plancher, sous l’ancien 0,3 : l’échelle demandée est retenue', () => {
    expect(committedPose({ current: pose(), requested: pose({ scale: 0.1 }), unitSide: TEXT_SIDE }).scale).toBe(0.1);
  });

  test('une échelle que le geste n’a pas changée n’est jamais relevée — le plancher est une règle du GESTE', () => {
    const tiny = pose({ scale: 0.01 });
    expect(committedPose({ current: tiny, requested: { ...tiny, x: 0.7 }, unitSide: TEXT_SIDE })).toEqual({ ...tiny, x: 0.7 });
  });

  test('sans côté mesurable, l’objet grandit encore et ne réduit plus', () => {
    expect(committedPose({ current: pose({ scale: 2 }), requested: pose({ scale: 5 }), unitSide: 0 }).scale).toBe(5);
    expect(committedPose({ current: pose({ scale: 2 }), requested: pose({ scale: 0.5 }), unitSide: Number.NaN }).scale).toBe(2);
  });

  test('l’ancre reste dans la scène et la rotation dans le tour', () => {
    const committed = committedPose({ current: pose(), requested: { x: 3, y: -1, scale: 99, rotation: 540 }, unitSide: TEXT_SIDE });
    expect(committed).toEqual({ x: 1, y: 0, scale: 99, rotation: 180 });
  });
});
