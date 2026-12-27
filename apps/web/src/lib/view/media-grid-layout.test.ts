import { describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { MEDIA_GRID_MAX_WIDTH } from '@/lib/reading-mode/metrics';
import { closeEnough, loadSharedVectors, sharedVectorTestName } from '@/test-support/shared-vectors';

import { MEDIA_GRID_FALLBACK_RATIO } from '@meeshy/shared/utils/media-grid';

import {
  MEDIA_GRID_UNKNOWN_PIECE_RATIO,
  mediaGridPlan,
  mediaGridSlotBox,
  partitionAttachments,
  pieceRatioOf,
  soloVideoSlot,
  videoDurationLabel,
  visibleCount,
} from './media-grid-layout';
import { formatMediaTime } from './seek-track';

/**
 * LA GRILLE SUIT LES RATIOS DE SES PIÈCES (#25144, décision porteur du
 * 2026-12-20). L'ancienne loi posait des hauteurs FIXES (180 pour deux pièces,
 * 240 pour trois et quatre) : un portrait 9:16 y était rogné en paysage. La loi
 * est désormais `@meeshy/shared/utils/media-grid` — `mediaGridLayout` —, que le
 * web CONSOMME (il ne la réécrit pas) et que les vecteurs communs gardent
 * contre un oracle indépendant.
 *
 * Ces témoins gardent ce que le web AJOUTE à la loi : le rapport d'une pièce
 * (lu sur ses dimensions, inconnu ⇒ 4/3), le « +N » de la quatrième case, et les
 * positions en pourcentage qui font suivre la boîte quand elle rétrécit.
 */
type GridVectorInput = { readonly width: number; readonly ratios: readonly (number | null)[]; readonly spacing?: number };
type GridVectorExpected = {
  readonly height: number;
  readonly cells: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
} | null;

/** La tolérance du rejeu — celle que se donnent les trois plateformes (les vecteurs sont arrondis à 6 décimales). */
const GRID_VECTOR_TOLERANCE = 1e-3;

const pieceOf = (id: string, dimensions?: { readonly width: number; readonly height: number }): Attachment => ({
  ...attachmentDefaults,
  id,
  messageId: 'm1',
  fileName: id,
  originalName: id,
  mimeType: 'image/png',
  fileSize: 100,
  fileUrl: 'data:image/png;base64,AA==',
  uploadedBy: 'u1',
  createdAt: new Date().toISOString(),
  ...(dimensions === undefined ? {} : dimensions),
});

/**
 * Le média d'une pièce, reconstruit depuis son RAPPORT : le vecteur dit « 4/3 »,
 * le web lit des dimensions. Un rapport inconnu est une pièce sans dimensions ;
 * un rapport nul ou négatif, des dimensions inutilisables (largeur nulle) — les
 * deux cas que la loi repli sur 4/3.
 */
const pieceOfRatio = (ratio: number | null, index: number): Attachment => {
  if (ratio === null) return pieceOf(`piece-${index}`);
  if (!(ratio > 0)) return pieceOf(`piece-${index}`, { width: ratio, height: 1 });
  return pieceOf(`piece-${index}`, { width: Math.round(ratio * 1_000_000), height: 1_000_000 });
};

const gridVectors = loadSharedVectors<GridVectorInput, GridVectorExpected>('media-grid');

describe('mediaGridPlan — le rejeu des vecteurs communs, de bout en bout (#25144)', () => {
  test('le fichier de vecteurs porte les vingt-trois cas que se partagent les trois plateformes', () => {
    expect(gridVectors).toHaveLength(23);
  });

  gridVectors.forEach((vector, index) => {
    test(sharedVectorTestName(index, vector), () => {
      const { width, ratios, spacing } = vector.input;
      const plan = mediaGridPlan({ pieces: ratios.map(pieceOfRatio), width, ...(spacing === undefined ? {} : { spacing }) });
      if (vector.expected === null) {
        expect(plan).toBeNull();
        return;
      }
      expect(plan).not.toBeNull();
      expect(plan!.width).toBe(width);
      expect(closeEnough(plan!.height, vector.expected.height, GRID_VECTOR_TOLERANCE)).toBe(true);
      expect(plan!.slots).toHaveLength(vector.expected.cells.length);
      vector.expected.cells.forEach((cell, cellIndex) => {
        const { x, y, width: cellWidth, height: cellHeight } = plan!.slots[cellIndex]!;
        expect({ cellIndex, ok: closeEnough({ x, y, width: cellWidth, height: cellHeight }, cell, GRID_VECTOR_TOLERANCE) }).toEqual({ cellIndex, ok: true });
      });
    });
  });

  test('sans largeur donnée, la boîte garde la largeur de référence du fil (MEDIA_GRID_MAX_WIDTH)', () => {
    const plan = mediaGridPlan({ pieces: [pieceOf('a'), pieceOf('b')] });
    expect(plan?.width).toBe(MEDIA_GRID_MAX_WIDTH);
  });
});

describe('pieceRatioOf — le rapport d’une pièce se lit sur ses dimensions, inconnu ⇒ null', () => {
  test('largeur ÷ hauteur', () => {
    expect(pieceRatioOf({ width: 640, height: 427 })).toBeCloseTo(640 / 427, 10);
    expect(pieceRatioOf({ width: 1080, height: 1920 })).toBeCloseTo(0.5625, 10);
  });

  test('une dimension absente, nulle ou négative est un rapport INCONNU — la loi y met 4/3', () => {
    expect(pieceRatioOf({})).toBeNull();
    expect(pieceRatioOf({ width: 640 })).toBeNull();
    expect(pieceRatioOf({ height: 427 })).toBeNull();
    expect(pieceRatioOf({ width: 0, height: 427 })).toBeNull();
    expect(pieceRatioOf({ width: 640, height: 0 })).toBeNull();
    expect(pieceRatioOf({ width: -640, height: 427 })).toBeNull();
  });

  test('le rapport qu’une case DÉCLARE quand la pièce n’a pas de dimensions est celui que la loi lui donne', () => {
    const [width, height] = MEDIA_GRID_UNKNOWN_PIECE_RATIO.split('/').map((part) => Number(part.trim()));
    expect(width! / height!).toBe(MEDIA_GRID_FALLBACK_RATIO);
  });
});

describe('mediaGridPlan — ce que le web ajoute à la loi', () => {
  const landscape = (id: string) => pieceOf(id, { width: 4000, height: 3000 });
  const portrait = (id: string) => pieceOf(id, { width: 3000, height: 4000 });

  test('une pièce, ou aucune : pas de grille (le solo a ses propres lois)', () => {
    expect(mediaGridPlan({ pieces: [] })).toBeNull();
    expect(mediaGridPlan({ pieces: [landscape('a')] })).toBeNull();
  });

  test('deux portraits sont PLUS HAUTS que deux paysages : la boîte suit le rapport des pièces', () => {
    const portraits = mediaGridPlan({ pieces: [portrait('a'), portrait('b')] });
    const landscapes = mediaGridPlan({ pieces: [landscape('a'), landscape('b')] });
    expect(portraits!.height).toBeGreaterThan(landscapes!.height);
  });

  test('deux paysages 4/3 : 149 × 111,75 chacun, côte à côte, sans rognage (le plancher de 0,3 n’y mord pas)', () => {
    const plan = mediaGridPlan({ pieces: [landscape('a'), landscape('b')] });
    expect(plan!.height).toBeCloseTo(111.75, 2);
    expect(plan!.slots.map(({ width }) => width)).toEqual([149, 149]);
  });

  test('des pièces SANS dimensions : la grille de pièces 4/3, jamais une hauteur fixe', () => {
    const unknown = mediaGridPlan({ pieces: [pieceOf('a'), pieceOf('b')] });
    const landscapes = mediaGridPlan({ pieces: [landscape('a'), landscape('b')] });
    expect(unknown!.height).toBeCloseTo(landscapes!.height, 6);
  });

  test('aucune hauteur de boîte ne vaut 180 ni 240 pour des pièces de rapports différents', () => {
    const heights = [
      mediaGridPlan({ pieces: [portrait('a'), portrait('b')] })!.height,
      mediaGridPlan({ pieces: [landscape('a'), portrait('b'), portrait('c')] })!.height,
      mediaGridPlan({ pieces: [landscape('a'), portrait('b'), landscape('c'), portrait('d')] })!.height,
    ];
    for (const height of heights) {
      expect([180, 240]).not.toContain(height);
    }
  });

  test('le « +N » ne tombe QUE sur la quatrième case : 4 pièces → 0, 6 → +2, 7 → +3', () => {
    const overflowsOf = (count: number) =>
      mediaGridPlan({ pieces: Array.from({ length: count }, (_, index) => landscape(`p${index}`)) })!.slots.map(({ overflowCount }) => overflowCount);
    expect(overflowsOf(2)).toEqual([0, 0]);
    expect(overflowsOf(3)).toEqual([0, 0, 0]);
    expect(overflowsOf(4)).toEqual([0, 0, 0, 0]);
    expect(overflowsOf(6)).toEqual([0, 0, 0, 2]);
    expect(overflowsOf(7)).toEqual([0, 0, 0, 3]);
  });

  test('au-delà de quatre pièces, seules les QUATRE PREMIÈRES comptent dans la mise en page', () => {
    const four = mediaGridPlan({ pieces: [landscape('a'), landscape('b'), landscape('c'), landscape('d')] });
    const six = mediaGridPlan({ pieces: [landscape('a'), landscape('b'), landscape('c'), landscape('d'), portrait('e'), portrait('f')] });
    expect(six!.slots).toHaveLength(4);
    expect(six!.height).toBe(four!.height);
  });

  test('les cases remplissent la boîte : aucune ne la déborde', () => {
    for (const pieces of [
      [landscape('a'), portrait('b')],
      [portrait('a'), landscape('b'), landscape('c')],
      [landscape('a'), portrait('b'), landscape('c'), portrait('d')],
    ]) {
      const plan = mediaGridPlan({ pieces })!;
      for (const slot of plan.slots) {
        expect(slot.x).toBeGreaterThanOrEqual(0);
        expect(slot.y).toBeGreaterThanOrEqual(0);
        expect(slot.x + slot.width).toBeLessThanOrEqual(plan.width + 1e-9);
        expect(slot.y + slot.height).toBeLessThanOrEqual(plan.height + 1e-9);
      }
    }
  });
});

describe('mediaGridSlotBox — la case se pose en POURCENTAGE de la boîte, pour la suivre quand elle rétrécit', () => {
  const plan = mediaGridPlan({
    pieces: [pieceOf('a', { width: 3000, height: 4000 }), pieceOf('b', { width: 4000, height: 3000 }), pieceOf('c', { width: 4000, height: 3000 })],
  })!;

  test('la case de gauche du triplet démarre à l’origine et prend ses 60 % de largeur utile', () => {
    const box = mediaGridSlotBox(plan, plan.slots[0]!);
    expect(box.insetInlineStart).toBe('0%');
    expect(box.insetBlockStart).toBe('0%');
    expect(parseFloat(box.width)).toBeCloseTo((178.8 / 300) * 100, 4);
    expect(box.height).toBe('100%');
  });

  test('la seconde case de la colonne de droite part sous la première, écart compris', () => {
    const [, upper, lower] = plan.slots;
    const lowerBox = mediaGridSlotBox(plan, lower!);
    expect(parseFloat(lowerBox.insetBlockStart)).toBeCloseTo(((upper!.height + 2) / plan.height) * 100, 6);
    expect(parseFloat(lowerBox.insetInlineStart)).toBeCloseTo((180.8 / 300) * 100, 4);
  });

  test('chaque cote est un pourcentage — aucune n’est un pixel figé', () => {
    for (const slot of plan.slots) {
      const box = mediaGridSlotBox(plan, slot);
      for (const value of Object.values(box)) {
        expect(value).toMatch(/^-?\d+(\.\d+)?%$/);
      }
    }
  });
});

describe('visibleCount, soloVideoSlot — les lois qui ne changent pas', () => {
  test('visibleCount(n) = min(n, 4)', () => {
    expect(visibleCount(1)).toBe(1);
    expect(visibleCount(4)).toBe(4);
    expect(visibleCount(6)).toBe(4);
    expect(visibleCount(0)).toBe(0);
  });

  test('soloVideoSlot(9/16) : plafond de hauteur mordu (1,6 × 300 = 480)', () => {
    const slot = soloVideoSlot(9 / 16);
    expect(slot.height).toBe(480);
    expect(slot.width).toBeCloseTo(270, 5);
  });

  test('soloVideoSlot(16/9) : largeur pleine, hauteur 168,75 (non arrondie)', () => {
    const slot = soloVideoSlot(16 / 9);
    expect(slot.width).toBe(300);
    expect(slot.height).toBeCloseTo(168.75, 5);
  });

  test('soloVideoSlot(undefined) : repli 16/9', () => {
    const withoutRatio = soloVideoSlot(undefined);
    const explicit169 = soloVideoSlot(16 / 9);
    expect(withoutRatio).toEqual(explicit169);
  });
});

/**
 * T2 — `partitionAttachments`, miroir de `BubbleContentBuilder.swift:221-247`.
 */
describe('partitionAttachments — miroir de BubbleContentBuilder.swift:221-247', () => {
  const attachmentOf = (id: string, mimeType: string): Attachment => ({
    ...attachmentDefaults,
    id,
    messageId: 'm1',
    fileName: id,
    originalName: id,
    mimeType,
    fileSize: 100,
    fileUrl: `data:${mimeType};base64,AA==`,
    uploadedBy: 'u1',
    createdAt: new Date().toISOString(),
  });
  const image = (id: string): Attachment => attachmentOf(id, 'image/png');
  const video = (id: string): Attachment => attachmentOf(id, 'video/webm');
  const audio = (id: string): Attachment => attachmentOf(id, 'audio/webm');
  const file = (id: string): Attachment => attachmentOf(id, 'application/pdf');

  test('image et vidéo vont dans `visual`, ORDRE conservé', () => {
    const a = image('a');
    const b = video('b');
    const c = image('c');
    const { visual, audio: aud, nonMedia } = partitionAttachments([a, b, c]);
    expect(visual).toEqual([a, b, c]);
    expect(aud).toEqual([]);
    expect(nonMedia).toEqual([]);
  });

  test('vocal va dans `audio`, fichier dans `nonMedia`', () => {
    const v = audio('v');
    const f = file('f');
    const result = partitionAttachments([v, f]);
    expect(result.audio).toEqual([v]);
    expect(result.nonMedia).toEqual([f]);
    expect(result.visual).toEqual([]);
  });

  test('mixte : chaque groupe garde SON ordre propre', () => {
    const a = image('a');
    const v = audio('v');
    const b = video('b');
    const f = file('f');
    const result = partitionAttachments([a, v, b, f]);
    expect(result.visual).toEqual([a, b]);
    expect(result.audio).toEqual([v]);
    expect(result.nonMedia).toEqual([f]);
  });

  test('une pièce MASQUÉE reste dans `visual` À SA POSITION — elle occupe sa case', () => {
    const a = image('a');
    const masked: Attachment = { ...image('masked'), isViewOnce: true };
    const c = image('c');
    const { visual } = partitionAttachments([a, masked, c]);
    expect(visual).toEqual([a, masked, c]);
  });

  test('liste vide : trois groupes vides', () => {
    expect(partitionAttachments([])).toEqual({ visual: [], audio: [], nonMedia: [] });
  });
});

/**
 * `videoDurationLabel` — le badge `m:ss` d'une vignette vidéo, d'une durée en
 * MILLISECONDES. Il doit PLANCHER (parité iOS `MediaFormat.duration` défaut
 * `.down`, `MeeshyVideoThumbnail.swift:53`) et parler la MÊME horloge que le
 * reste du produit — le socle `formatMediaTime` (lecteur, citation, accusés) —,
 * jamais arrondir vers le haut ni rendre « NaN:NaN ».
 */
describe('videoDurationLabel — même horloge plancher que le socle', () => {
  test('plancher, jamais arrondi vers le haut : 1,5 s → 0:01', () => {
    expect(videoDurationLabel(1500)).toBe('0:01');
  });

  test('plancher à la minute : 90,5 s → 1:30 (pas 1:31)', () => {
    expect(videoDurationLabel(90_500)).toBe('1:30');
  });

  test('accord byte-à-byte avec le socle formatMediaTime', () => {
    expect(videoDurationLabel(90_500)).toBe(formatMediaTime(90.5));
    expect(videoDurationLabel(125_000)).toBe(formatMediaTime(125));
  });

  test('durée entière : 2:05, 60:00 (minutes sans plafond)', () => {
    expect(videoDurationLabel(125_000)).toBe('2:05');
    expect(videoDurationLabel(3_600_000)).toBe('60:00');
  });

  test('garde : NaN / Infinity / négatif / zéro → 0:00, jamais « NaN:NaN »', () => {
    expect(videoDurationLabel(Number.NaN)).toBe('0:00');
    expect(videoDurationLabel(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(videoDurationLabel(-5000)).toBe('0:00');
    expect(videoDurationLabel(0)).toBe('0:00');
  });
});
