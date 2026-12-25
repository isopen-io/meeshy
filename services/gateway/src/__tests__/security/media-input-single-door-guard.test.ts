/** @jest-environment node */
/**
 * UNE SEULE FAÇON D'OUVRIR UN FICHIER REÇU PAR ffmpeg OU ffprobe.
 *
 * `services/attachments/media-input.ts` dit quels conteneurs les deux outils peuvent
 * ouvrir. Une commande qui écrirait son `-i` elle-même, ou une lecture par
 * `fluent-ffmpeg` sans les options, s'ouvrirait sur tous les formats qu'ils connaissent.
 */
import { readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import { isHandWrittenSource, walk } from '../helpers/file-size-sweep';

const GATEWAY = resolve(__dirname, '..', '..');
const DOOR = 'services/attachments/media-input.ts';

const sources = walk(GATEWAY, isHandWrittenSource).map((path) => ({ path: relative(GATEWAY, path), text: readFileSync(path, 'utf8') }));
const naming = (pattern: RegExp): readonly string[] => sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();
const every = (pattern: RegExp): readonly { readonly path: string; readonly call: string }[] =>
  sources.flatMap(({ path, text }) => [...text.matchAll(pattern)].map((match) => ({ path, call: text.slice(match.index, match.index + 400) })));

/** `ffmpeg(chemin)` : la composition d'une commande par `fluent-ffmpeg`. */
const COMPOSED = /(?<![\w.'"`-])ffmpeg(?:Factory)?\((?!input: string\))/g;
const PROBED = /\bffmpeg\.ffprobe\(/g;
const PROBE_ARGS = /(?:spawn\('ffprobe', |runProbe\()\[(?!\.\.\.args\])/g;

describe('un fichier reçu ne s’ouvre que par une porte', () => {
  it('aucun autre module n’écrit l’option d’entrée', () => {
    expect(naming(/['"`]-i['"`]/)).toEqual([DOOR]);
  });

  it('chaque commande composée pose les options avant de lire', () => {
    const calls = every(COMPOSED);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.filter(({ call }) => !/^ffmpeg(?:Factory)?\(\w+\)\s*\.inputOptions\(\[\.\.\.MEDIA_INPUT_OPTIONS\]\)/.test(call))).toEqual([]);
  });

  it('chaque sonde de `fluent-ffmpeg` les porte', () => {
    const calls = every(PROBED);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.filter(({ call }) => !/^ffmpeg\.ffprobe\(\w+, \[\.\.\.MEDIA_INPUT_OPTIONS\], /.test(call))).toEqual([]);
  });

  it('chaque ffprobe lancé à la main passe par la porte', () => {
    const calls = every(PROBE_ARGS);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.filter(({ call }) => !/^[^\]]*\.\.\.mediaInput\(\w+\)\]/.test(call))).toEqual([]);
  });

  it('les outils ne se lancent que là où ce balayage sait lire', () => {
    expect(naming(/spawn\(['"]ff(?:mpeg|probe)['"]|from ['"]fluent-ffmpeg['"]/)).toEqual([
      'services/attachments/MetadataManager.ts',
      'services/attachments/ThumbHashGenerator.ts',
      'services/attachments/audio-normalization.ts',
      'services/attachments/ffmpeg-run.ts',
      'services/attachments/video-compat-rendition.ts',
      'services/media/mediaWatermark.ts',
      'services/posts/SoundCaptureService.ts',
    ]);
  });
});
