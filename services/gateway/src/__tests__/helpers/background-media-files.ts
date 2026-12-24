/**
 * De VRAIS fichiers pour les fonds de conversation (#26356) : ce que la passerelle mesure
 * — format, poids, durée, son — ne se prouve pas sur des octets inventés. ffmpeg et
 * ffprobe sont ceux du système, comme en CI.
 */
import { execFileSync } from 'child_process';
import fs from 'fs/promises';
import path from 'path';

/** Un JPEG minuscule, lisible par ses octets de tête. */
export const TINY_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(200, 1), Buffer.from([0xff, 0xd9])]);
export const TINY_GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(40, 1)]);

export type LoopVideo = { readonly seconds: number; readonly sound: boolean; readonly format?: 'mp4' | 'mov'; readonly location?: string };

/** Une vidéo réelle de `seconds` secondes, avec ou sans piste son. */
export function writeLoopVideo(filePath: string, { seconds, sound, format = 'mp4', location }: LoopVideo): void {
  execFileSync('ffmpeg', [
    '-v', 'error',
    '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=32x32:rate=5`,
    ...(sound ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`] : []),
    '-c:v', 'mpeg4', ...(sound ? ['-c:a', 'aac', '-shortest'] : []),
    ...(location ? ['-metadata', `com.apple.quicktime.location.ISO6709=${location}`, '-movflags', '+faststart+use_metadata_tags'] : ['-movflags', '+faststart']),
    '-f', format, '-y', filePath,
  ]);
}

export const streamKindsOf = (filePath: string): readonly string[] =>
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', filePath]).toString().trim().split('\n').filter(Boolean);

export const imageStreamHashOf = (filePath: string): string =>
  execFileSync('ffmpeg', ['-v', 'error', '-i', filePath, '-map', '0:v', '-c', 'copy', '-f', 'streamhash', '-']).toString();

export async function writeStoredFile(uploadRoot: string, key: string, bytes: Buffer): Promise<string> {
  const filePath = path.join(uploadRoot, key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);
  return filePath;
}
