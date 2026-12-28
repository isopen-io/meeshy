/** @jest-environment node */
/**
 * Combien de ffmpeg et de ffprobe tournent ensemble, sur les VRAIS outils : un tube sans personne à l'autre bout
 * les fait attendre comme un fichier qui les occupe sans fin, et `ps` compte ceux qui tournent.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { runFfmpeg } from '../ffmpeg-run';
import { probeMedia } from '../media-probe';
import { buildCompatibilityRenditionArgs } from '../video-compat-rendition';

let folder: string;
const at = (name: string): string => path.join(folder, name);
const running = (tool: 'ffmpeg' | 'ffprobe'): number =>
  execFileSync('ps', ['-eo', 'args']).toString().split('\n')
    .filter((line) => path.basename(line.split(' ')[0]) === tool && line.includes(folder)).length;
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const outcomes = async (jobs: readonly Promise<unknown>[]): Promise<readonly string[]> =>
  (await Promise.allSettled(jobs)).map((job) => (job.status === 'fulfilled' ? 'réussi' : String(job.reason.message)));

/** Le plus grand nombre d'outils vus ensemble tant que `jobs` n'est pas fini. */
async function peakDuring(tool: 'ffmpeg' | 'ffprobe', jobs: Promise<unknown>): Promise<number> {
  let peak = 0;
  let over = false;
  const end = jobs.then(() => { over = true; });
  while (!over) {
    peak = Math.max(peak, running(tool));
    await after(40);
  }
  await end;
  return peak;
}

const env = { ...process.env };
beforeAll(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-places-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', '-y', at('vocal.m4a')]);
  execFileSync('mkfifo', [0, 1, 2, 3, 4, 5].map((n) => at(`bloque-${n}.mp4`)));
});
beforeEach(() => { process.env = { ...env, FFMPEG_CONCURRENCY: '2', FFMPEG_VIDEO_CONCURRENCY: '1' }; });
afterEach(() => { process.env = { ...env }; });
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const blockedProbe = (n: number) => probeMedia(at(`bloque-${n}.mp4`), { timeoutMs: 600 });
const blockedEncode = (n: number) =>
  runFfmpeg(buildCompatibilityRenditionArgs(at(`bloque-${n}.mp4`), at(`sortie-${n}.mp4`), { maxLongSide: 1920, crf: 23, toneMap: false }), 900);

describe('les outils tournent en nombre borné', () => {
  it('six fichiers ensemble : deux outils à la fois, et chacun a son délai entier', async () => {
    const started = Date.now();
    const jobs = outcomes([0, 1, 2, 3, 4, 5].map(blockedProbe));

    expect(await peakDuring('ffprobe', jobs)).toBe(2);
    expect(await jobs).toEqual(Array(6).fill('ffprobe timeout after 0.6 seconds'));
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_800);
  }, 20_000);

  it('dix vocaux ensemble aboutissent tous, même après des outils arrêtés de force', async () => {
    await outcomes([0, 1].map(blockedProbe));

    expect(await outcomes(Array.from({ length: 10 }, () => probeMedia(at('vocal.m4a'), { timeoutMs: 20_000 })))).toEqual(Array(10).fill('réussi'));
  }, 60_000);

  it('un encodage vidéo à la fois, et les vocaux passent pendant qu’il dure', async () => {
    const encodes = outcomes([0, 1, 2].map(blockedEncode));
    const peak = peakDuring('ffmpeg', encodes);
    const finishedFirst = await Promise.race([
      encodes.then(() => 'les vidéos'),
      outcomes([1, 2, 3].map(() => probeMedia(at('vocal.m4a'), { timeoutMs: 20_000 }))).then(() => 'les vocaux'),
    ]);

    expect(finishedFirst).toBe('les vocaux');
    expect(await peak).toBe(1);
    expect(await encodes).toEqual(Array(3).fill('ffmpeg transcode timeout'));
  }, 20_000);
});
