/** @jest-environment node */
/**
 * L'empreinte d'une vidéo, sur ffmpeg RÉEL : une image à une demi-seconde, sinon la
 * première, sinon aucune. Chaque essai rend sa réponse à l'appelant, échec compris.
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { ThumbHashGenerator } from '../ThumbHashGenerator';

let folder: string;
const at = (name: string): string => path.join(folder, name);
const film = (name: string, seconds: number): void => {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=64x64:rate=10`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', at(name)]);
};
/** Le conteneur reste juste, les images n'y sont plus. */
const emptyTheImages = (from: string, to: string): void => {
  const bytes = readFileSync(at(from));
  writeFileSync(at(to), bytes.fill(0, bytes.indexOf('mdat', 0, 'latin1') + 4));
};
const afterEveryTry = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600));

beforeAll(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'thumbhash-video-'));
  film('film.mp4', 1);
  film('court.mp4', 0.2);
  emptyTheImages('film.mp4', 'sans-image.mp4');
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('l’empreinte d’une vidéo', () => {
  it('se lit à une demi-seconde', async () => {
    await expect(ThumbHashGenerator.generate(at('film.mp4'), 'video/mp4')).resolves.toEqual(expect.any(String));
  });

  it('se lit sur la première image d’une vidéo plus courte', async () => {
    await expect(ThumbHashGenerator.generate(at('court.mp4'), 'video/mp4')).resolves.toEqual(expect.any(String));
  });

  it('est nulle quand aucune image ne se lit, et aucun essai n’échoue en dehors de l’appel', async () => {
    await expect(ThumbHashGenerator.generate(at('sans-image.mp4'), 'video/mp4')).resolves.toBeNull();
    await afterEveryTry();
  });
});
