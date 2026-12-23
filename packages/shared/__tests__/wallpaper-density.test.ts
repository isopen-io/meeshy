import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathPoints } from '../utils/frame-motion-svg';

/**
 * #26001 — les fonds clairsemés se remplissent. Le vide d'un fond a été MESURÉ au rendu (part des cases de 24 px d'un
 * écran 360 × 760 sans encre visible, clair et sombre, film compris pour un animé) : les quinze fonds au-dessus de 35 %
 * de vide ont été densifiés, les autres n'ont pas bougé. Les dégradés purs (Aurore, Aube, Soie, Crépuscule) et les
 * illustrations gardent leur champ ouvert : c'est leur caractère.
 *
 * Ce témoin tient la densité sans rendu, par deux mesures que l'on peut relire dans les données :
 * - la STRUCTURE fixe — tuile et couches de profondeur, répétées sur l'écran à leur échelle : la part des cases qui ne
 *   reçoivent aucun sommet de motif reste sous 40 % (elle était de 48 à 77 % avant) ;
 * - le FILM d'un fond animé — le nombre de pièces qui bougent à l'écran ne redescend pas sous son nouveau compte.
 */
const DIR = join(__dirname, '../design/appearance');
const SCREEN = { width: 360, height: 760, cell: 24 } as const;

type Path = { readonly d: string };
type Layer = { readonly width: number; readonly height: number; readonly scale: number; readonly rotation: number; readonly paths: readonly Path[] };
type Design = { readonly key: string; readonly tile?: Layer; readonly depth?: { readonly layers: readonly Layer[] }; readonly lottie?: { readonly src: string } };

const designs = (JSON.parse(readFileSync(join(DIR, 'wallpapers/designs.json'), 'utf8')) as { packs: readonly { readonly designs: readonly Design[] }[] }).packs.flatMap(
  (pack) => pack.designs,
);
const design = (key: string): Design => {
  const found = designs.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`${key} manque au catalogue`);
  return found;
};

const repeats = (from: number, period: number, extent: number): readonly number[] => {
  const first = ((from % period) + period) % period;
  return Array.from({ length: Math.max(0, Math.ceil((extent - first) / period)) }, (_, index) => first + index * period);
};

const cellsOf = (layer: Layer): readonly number[] => {
  const [periodX, periodY] = [layer.width * layer.scale, layer.height * layer.scale];
  return layer.paths
    .flatMap((path) => pathPoints(path.d))
    .flatMap((point) =>
      repeats(point.x * layer.scale, periodX, SCREEN.width).flatMap((x) =>
        repeats(point.y * layer.scale, periodY, SCREEN.height).map((y) => Math.floor(x / SCREEN.cell) * 1000 + Math.floor(y / SCREEN.cell)),
      ),
    );
};

/** La part des cases de l'écran qu'aucun sommet de la tuile ni des couches de profondeur n'atteint. */
const unanchoredShare = (subject: Design): number => {
  const layers = [...(subject.tile === undefined ? [] : [subject.tile]), ...(subject.depth?.layers ?? [])];
  const columns = Math.floor(SCREEN.width / SCREEN.cell);
  const rows = Math.floor(SCREEN.height / SCREEN.cell);
  const anchored = new Set(layers.flatMap(cellsOf).filter((cell) => Math.floor(cell / 1000) < columns && cell % 1000 < rows));
  return 1 - anchored.size / (columns * rows);
};

/** Le nombre de pièces du film : chaque forme de premier rang d'un calque est une pièce qui vit à l'écran. */
const filmPieces = (subject: Design): number => {
  if (subject.lottie === undefined) throw new Error(`${subject.key} n'a pas de film`);
  const film = JSON.parse(readFileSync(join(DIR, 'lottie', subject.lottie.src), 'utf8')) as { readonly layers: readonly { readonly shapes?: readonly unknown[] }[] };
  return film.layers.reduce((total, layer) => total + (layer.shapes?.length ?? 0), 0);
};

const DENSIFIED_STATIC = ['signature-alphabets', 'signature-plume', 'signature-routes'] as const;

/** Les films densifiés et leur compte de pièces ; Pluie de pétales garde le sien, son film tenant déjà le plafond de 8 Ko. */
const DENSIFIED_FILMS: Readonly<Record<string, number>> = {
  lucioles: 21,
  'neige-douce': 26,
  'neige-de-noel': 22,
  'ampoules-de-noel': 18,
  'etincelles-atelier': 24,
  'fond-artifice-vif': 9,
  'fond-confettis-vif': 26,
  'fond-minuit-vif': 20,
  'fond-champagne-vif': 24,
  ondes: 9,
  'bulles-legeres': 10,
  'pluie-de-petales': 8,
};

const DENSIFIED = [...DENSIFIED_STATIC, ...Object.keys(DENSIFIED_FILMS)];

describe('les fonds clairsemés se remplissent (#26001)', () => {
  it('lit les sommets d’un chemin, commandes relatives et répétition implicite comprises', () => {
    expect(pathPoints('M2 3l4 0 0 5zm10 10h2v-2')).toEqual([
      { x: 2, y: 3 },
      { x: 6, y: 3 },
      { x: 6, y: 8 },
      { x: 12, y: 13 },
      { x: 14, y: 13 },
      { x: 14, y: 11 },
    ]);
  });

  it('un fond densifié ne laisse pas 40 % de son écran sans motif, tuile et profondeur comprises', () => {
    DENSIFIED.forEach((key) => {
      const subject = design(key);
      [subject.tile, ...(subject.depth?.layers ?? [])].forEach((layer) => expect({ key, rotation: layer?.rotation ?? 0 }).toEqual({ key, rotation: 0 }));
      expect({ key, sparse: unanchoredShare(subject) > 0.4 }).toEqual({ key, sparse: false });
    });
  });

  it('le film d’un fond animé densifié porte au moins son nouveau compte de pièces', () => {
    Object.entries(DENSIFIED_FILMS).forEach(([key, minimum]) => {
      expect({ key, pieces: filmPieces(design(key)) >= minimum }).toEqual({ key, pieces: true });
    });
  });
});
