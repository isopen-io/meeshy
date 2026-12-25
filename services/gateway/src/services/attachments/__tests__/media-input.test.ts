/** @jest-environment node */
/**
 * Un fichier reçu se lit seul, et dans un conteneur connu. ffmpeg et ffprobe RÉELS : la
 * preuve n'est pas qu'une option a été écrite, c'est ce que l'outil ouvre et ce qu'il refuse.
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { mediaInput, READABLE_CONTAINERS } from '../media-input';
import { MetadataManager } from '../MetadataManager';
import { ThumbHashGenerator } from '../ThumbHashGenerator';
import { stripVideoMetadataFile } from '../VideoMetadataStrip';
import { buildVideoTranscodeArgs } from '../video-transcode-plan';
import { buildCompatibilityRenditionArgs } from '../video-compat-rendition';
import { runFfmpeg } from '../ffmpeg-run';
import { applyVideoWatermark } from '../../media/mediaWatermark';

let folder: string;
const at = (name: string): string => path.join(folder, name);

const IMAGES = ['-f', 'lavfi', '-i', 'testsrc=duration=1:size=64x64:rate=10'];
const SOUND = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000'];
const record = (name: string, args: readonly string[]): string => {
  execFileSync('ffmpeg', ['-v', 'error', ...args, '-y', at(name)]);
  return at(name);
};
const formatOf = (file: string): string | null => {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', ...mediaInput(file)]);
  return probe.status === 0 ? probe.stdout.toString().trim() : null;
};

const RECORDINGS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['film.mp4', [...IMAGES, ...SOUND, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac']],
  ['film.mov', [...IMAGES, '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
  ['film.3gp', [...IMAGES, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', '3gp']],
  ['film.webm', [...IMAGES, '-c:v', 'libvpx', '-f', 'webm']],
  ['film.mkv', [...IMAGES, '-c:v', 'libx264', '-f', 'matroska']],
  ['film.avi', [...IMAGES, '-c:v', 'mpeg4', '-f', 'avi']],
  ['film.flv', [...IMAGES, '-c:v', 'flv1', '-f', 'flv']],
  ['film.wmv', [...IMAGES, '-c:v', 'wmv2', '-f', 'asf']],
  ['film.mpg', [...IMAGES, '-r', '25', '-c:v', 'mpeg1video', '-f', 'mpeg']],
  ['film.ts', [...IMAGES, '-c:v', 'libx264', '-f', 'mpegts']],
  ['voix.m4a', [...SOUND, '-c:a', 'aac', '-f', 'ipod']],
  ['voix.ogg', [...SOUND, '-c:a', 'libopus', '-f', 'ogg']],
  ['voix.mp3', [...SOUND, '-c:a', 'libmp3lame']],
  ['voix.aac', [...SOUND, '-c:a', 'aac', '-f', 'adts']],
  ['voix.wav', [...SOUND, '-c:a', 'pcm_s16le']],
  ['voix.aiff', [...SOUND, '-c:a', 'pcm_s16be']],
  ['voix.caf', [...SOUND, '-c:a', 'pcm_s16le', '-f', 'caf']],
  ['voix.flac', [...SOUND, '-c:a', 'flac']],
];

beforeAll(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'media-input-'));
  RECORDINGS.forEach(([name, args]) => record(name, args));
  record('long.mp4', ['-f', 'lavfi', '-i', 'testsrc=duration=3:size=64x64:rate=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  // Un format que l'outil connaît, et que Meeshy ne reçoit pas.
  writeFileSync(at('autre.mov'), ['ffconcat version 1.0', 'file long.mp4', 'duration 3', ''].join('\n'));
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('l’entrée d’une commande ffmpeg ou ffprobe', () => {
  it.each(RECORDINGS.map(([name]) => name))('ouvre %s', (name) => {
    expect(formatOf(at(name))).not.toBeNull();
  });

  it('n’ouvre pas un autre format, que l’outil lirait sans elle', () => {
    expect(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', at('autre.mov')]).toString().trim()).toBe('concat');
    expect(formatOf(at('autre.mov'))).toBeNull();
  });

  it('ne lit que le disque', () => {
    expect(formatOf(`data:video/mp4;base64,${Buffer.from('rien').toString('base64')}`)).toBeNull();
    expect(mediaInput('/film.mp4')).toEqual(['-protocol_whitelist', 'file', '-format_whitelist', READABLE_CONTAINERS.join(','), '-i', '/film.mp4']);
  });
});

describe('chaque lecture de la passerelle refuse un autre format', () => {
  const manager = (): MetadataManager => new MetadataManager(folder);

  it('la mesure d’une vidéo', async () => {
    await expect(manager().extractVideoMetadata('film.mp4')).resolves.toMatchObject({ width: 64, height: 64 });
    await expect(manager().extractVideoMetadata('autre.mov')).rejects.toThrow();
  });

  it('le relevé des pistes', async () => {
    await expect(manager().probeMediaStreams(at('film.mp4'))).resolves.toEqual({ video: true, audio: true });
    await expect(manager().probeMediaStreams(at('autre.mov'))).resolves.toBeNull();
  });

  it('la vignette', async () => {
    await expect(manager().generateVideoThumbnail('long.mp4')).resolves.toBe('long_thumb.jpg');
    await expect(manager().generateVideoThumbnail('autre.mov')).resolves.toBeNull();
  });

  it('l’empreinte d’image', async () => {
    await expect(ThumbHashGenerator.generate(at('film.mp4'), 'video/mp4')).resolves.toEqual(expect.any(String));
    await expect(ThumbHashGenerator.generate(at('autre.mov'), 'video/mp4')).resolves.toBeNull();
  });

  it('le retrait des métadonnées, qui laisse le fichier intact', async () => {
    await expect(stripVideoMetadataFile({ filePath: at('film.mov'), mimeType: 'video/quicktime' })).resolves.toBe(true);
    await expect(stripVideoMetadataFile({ filePath: at('autre.mov'), mimeType: 'video/quicktime' })).rejects.toThrow();
  });

  it('les deux encodages', async () => {
    const plan = { maxLongSide: 64, targetVideoBitrateKbps: 200, targetAudioBitrateKbps: 64, crf: 30 };
    await expect(runFfmpeg(buildVideoTranscodeArgs(at('film.mp4'), at('a.mp4'), plan))).resolves.toBeUndefined();
    await expect(runFfmpeg(buildVideoTranscodeArgs(at('autre.mov'), at('b.mp4'), plan))).rejects.toThrow();
    await expect(runFfmpeg(buildCompatibilityRenditionArgs(at('autre.mov'), at('c.mp4'), { maxLongSide: 64, crf: 30, toneMap: false }))).rejects.toThrow();
  });

  it('le filigrane', async () => {
    await expect(applyVideoWatermark({ sourcePath: at('film.mp4'), destPath: at('e.mp4'), handle: '@awa', mediaId: 'm1' })).resolves.toBeUndefined();
    await expect(applyVideoWatermark({ sourcePath: at('autre.mov'), destPath: at('d.mp4'), handle: '@awa', mediaId: 'm1' })).rejects.toThrow();
  });
});
