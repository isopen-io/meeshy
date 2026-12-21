/**
 * Garde de source — le fantôme global n'est plus « Sang compris » (#25222, décision porteur du
 * 2026-12-20). Le fantôme coupe toute émission de position pour tous, SAUF pour le Sang qui tient le
 * verrou. Un doc-comment qui dit encore « Sang compris » se relit comme une loi et envoie le lot suivant
 * réparer ce qui tient : la garde rougit si la formule (ou sa traduction de schéma, « Blood included »)
 * reparaît dans un fichier de production de la passerelle qui touche au fantôme de position.
 *
 * Le périmètre est DÉRIVÉ, jamais listé : tout fichier hors tests qui nomme `locationGhost`. Les autres
 * « Sang compris » du dépôt (suggestions d'amis, jeu, traces) parlent d'autre chose et restent dehors.
 *
 * Une garde négative meurt en silence : les témoins de non-vacuité prouvent que le balayage atteint les
 * fichiers du fantôme et que le motif attrape la formule.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = join(__dirname, '..');
const FORBIDDEN = /Sang compris|Blood included/i;

function productionFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

const ghostFiles = (): readonly string[] => productionFiles(ROOT).filter((path) => readFileSync(path, 'utf8').includes('locationGhost'));

const offenders = (files: readonly string[]): readonly string[] =>
  files.filter((path) => FORBIDDEN.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path));

describe('#25222 — aucun fichier du fantôme de position ne dit plus « Sang compris »', () => {
  it('le balayage atteint les fichiers du fantôme (non-vacuité)', () => {
    const scanned = ghostFiles().map((path) => relative(ROOT, path));
    expect(scanned.length).toBeGreaterThanOrEqual(10);
    expect(scanned).toEqual(
      expect.arrayContaining([
        join('services', 'sharedLocation', 'locationGhost.ts'),
        join('services', 'callAvailability', 'callAvailabilityAccess.ts'),
        join('routes', 'me', 'location-ghost.ts'),
      ]),
    );
  });

  it('le motif attrape la formule, sous ses deux langues', () => {
    expect(FORBIDDEN.test('masque ma position pour tous, Sang compris')).toBe(true);
    expect(FORBIDDEN.test('temporary shares and Blood included.')).toBe(true);
    expect(FORBIDDEN.test('pour tous, sauf pour le Sang qui tient le verrou')).toBe(false);
  });

  it('aucun fichier du fantôme ne la porte', () => {
    expect(offenders(ghostFiles())).toEqual([]);
  });
});
