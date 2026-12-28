/** @jest-environment node */
/**
 * La sonde d'un fichier reçu, sur ffprobe RÉEL : ce qu'elle rend d'un vrai film, et ce
 * qu'elle fait d'une réponse qui ne vient pas, qui déborde ou qui n'a pas la forme attendue.
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { probedMediaOf, probeMedia } from '../media-probe';
import { runFfmpegReadingStderr } from '../ffmpeg-run';
import { mediaInput } from '../media-input';

let folder: string;
const at = (name: string): string => path.join(folder, name);
const running = (name: string): readonly string[] =>
  execFileSync('ps', ['-eo', 'args']).toString().split('\n').filter((line) => line.includes(at(name)));

beforeAll(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'media-probe-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x48:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata', 'title=Un film', '-y', at('film.mp4')]);
  writeFileSync(at('texte.mp4'), 'rien à voir');
  // Un tube sans personne à l'autre bout : l'outil attend, comme sur un fichier qui l'occupe sans fin.
  execFileSync('mkfifo', [at('attente.mp4')]);
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('la sonde d’un fichier reçu', () => {
  it('rend les pistes, la durée et le débit, chacun dans son type', async () => {
    const { streams, format } = await probeMedia(at('film.mp4'), { timeoutMs: 20_000 });
    expect(streams).toEqual([
      expect.objectContaining({ codec_type: 'video', codec_name: 'h264', width: 64, height: 48, r_frame_rate: '10/1' }),
      expect.objectContaining({ codec_type: 'audio', codec_name: 'aac', sample_rate: 48_000, channels: 1, bit_rate: expect.any(Number) }),
    ]);
    expect(format.duration).toBeCloseTo(1, 1);
    expect(format.bit_rate).toBeGreaterThan(0);
  });

  it('rejette un fichier que l’outil ne lit pas, ou qui n’existe pas', async () => {
    await expect(probeMedia(at('texte.mp4'), { timeoutMs: 20_000 })).rejects.toThrow('ffprobe exit 1');
    await expect(probeMedia(at('absent.mp4'), { timeoutMs: 20_000 })).rejects.toThrow('ffprobe exit 1');
  });

  it('arrête l’outil qui ne répond pas dans son délai', async () => {
    await expect(probeMedia(at('attente.mp4'), { timeoutMs: 300 })).rejects.toThrow('ffprobe timeout after 0.3 seconds');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(running('attente.mp4')).toEqual([]);
  });

  it('arrête l’outil dont la réponse déborde', async () => {
    await expect(probeMedia(at('film.mp4'), { timeoutMs: 20_000, maxBytes: 200 })).rejects.toThrow('ffprobe answer too long');
  });
});

describe('la réponse de l’outil, champ par champ', () => {
  it('lit un nombre écrit en toutes lettres, et la rotation là où l’outil la pose', () => {
    expect(probedMediaOf({
      streams: [{ codec_type: 'video', width: 1920, height: 1080, r_frame_rate: '30/1', tags: { rotate: '90', title: 'x' }, side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }],
      format: { duration: '12.480000', bit_rate: '128000' },
    })).toEqual({
      streams: [expect.objectContaining({ codec_type: 'video', width: 1920, height: 1080, r_frame_rate: '30/1', tags: { rotate: 90 }, side_data_list: [{ rotation: -90 }] })],
      format: { duration: 12.48, bit_rate: 128_000 },
    });
  });

  it.each([
    ['rien', undefined], ['un texte', 'film'], ['une liste', []], ['un objet vide', {}],
    ['des pistes qui n’en sont pas', { streams: 'video', format: 3 }],
  ])('ne lève sur aucune forme : %s', (_name, answer) => {
    expect(probedMediaOf(answer)).toEqual({ streams: [], format: { duration: undefined, bit_rate: undefined } });
  });

  it('écarte un champ qui n’a pas le type attendu', () => {
    const [first, second] = probedMediaOf({
      streams: [null, { codec_type: 7, codec_name: [], width: '', height: 'grand', r_frame_rate: 25, tags: 1, side_data_list: 'x' }],
    }).streams;
    expect(first.codec_type).toBeUndefined();
    expect(second).toEqual({
      codec_type: undefined, codec_name: undefined, width: undefined, height: undefined, r_frame_rate: undefined,
      sample_rate: undefined, channels: undefined, bit_rate: undefined, tags: { rotate: undefined }, side_data_list: [],
    });
  });
});

describe('une commande ffmpeg', () => {
  it('est arrêtée quand elle dépasse son délai', async () => {
    await expect(runFfmpegReadingStderr([...mediaInput(at('attente.mp4')), '-f', 'null', '-'], 300)).rejects.toThrow('ffmpeg transcode timeout');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(running('attente.mp4')).toEqual([]);
  });

  it('ne garde que la fin de ce qu’elle écrit au journal', async () => {
    const journal = await runFfmpegReadingStderr(['-hide_banner', '-v', 'trace', ...mediaInput(at('film.mp4')), '-f', 'null', '-']);
    expect(journal.length).toBeGreaterThan(1_000);
    expect(journal.length).toBeLessThanOrEqual(64 * 1024);
  });
});
