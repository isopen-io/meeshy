/** @jest-environment node */
/**
 * UNE SEULE FAÇON D'OUVRIR UN FICHIER REÇU PAR ffmpeg OU ffprobe.
 *
 * `services/attachments/media-input.ts` dit quels conteneurs les deux outils peuvent
 * ouvrir. Une commande qui écrirait son `-i` elle-même, ou une lecture par
 * `fluent-ffmpeg` sans les options, s'ouvrirait sur tous les formats qu'ils connaissent.
 * Ce balayage lit les lancements que le dépôt emploie ; un module qui en écrirait un
 * autre commence par rejoindre la liste fermée du dernier témoin.
 */
import { readFileSync } from 'fs';
import { relative, resolve } from 'path';
import { isHandWrittenSource, walk } from '../helpers/file-size-sweep';

const GATEWAY = resolve(__dirname, '..', '..');
const DOOR = 'services/attachments/media-input.ts';

const sources = walk(GATEWAY, isHandWrittenSource).map((path) => ({ path: relative(GATEWAY, path), text: readFileSync(path, 'utf8') }));
const naming = (pattern: RegExp): readonly string[] => sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();
const DECLARED = /^(?:export )?(?:async )?(?:function|const) |^  private static /gm;
const declaredBefore = (text: string, index: number): number => [...text.slice(0, index).matchAll(DECLARED)].at(-1)?.index ?? 0;
/** `opening` : ce que la fonction écrit avant l'appel. */
const every = (pattern: RegExp): readonly { readonly path: string; readonly call: string; readonly opening: string }[] =>
  sources.flatMap(({ path, text }) => [...text.matchAll(pattern)].map((match) => ({
    path,
    call: text.slice(match.index, match.index + 400),
    opening: text.slice(declaredBefore(text, match.index), match.index),
  })));

/** `ffmpeg(chemin)` : la composition d'une commande par `fluent-ffmpeg`. */
const COMPOSED = /(?<![\w.'"`-])ffmpeg(?:Factory)?\((?!input: string\))/g;
/** L'outil nommé en premier argument de n'importe quelle fonction, ou en tête d'une commande en texte. */
const LAUNCHED = /\w+\(\s*['"`]ff(?:mpeg|probe)['"`]|\bexec\w*\(\s*['"`]ff(?:mpeg|probe)\b/g;
const PROBE_ARGS = /(?:spawn\('ffprobe', |runProbe\()\[(?!\.\.\.args\])/g;

describe('un fichier reçu ne s’ouvre que par une porte', () => {
  it('aucun autre module n’écrit l’option d’entrée', () => {
    expect(naming(/['"`]-i['"`]/)).toEqual([DOOR]);
  });

  it('chaque commande composée porte son délai, et pose les options avant de lire', () => {
    const calls = every(COMPOSED);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.filter(({ call }) => !/^ffmpeg(?:Factory)?\(\w+, \{ timeout: \w+ \}\)\s*\.inputOptions\(\[\.\.\.MEDIA_INPUT_OPTIONS\]\)/.test(call))).toEqual([]);
  });

  it('`fluent-ffmpeg` ne sonde aucun fichier : `media-probe.ts` lit la réponse en JSON', () => {
    expect(naming(/\.ffprobe\(/)).toEqual([]);
  });

  it('chaque ffprobe lancé passe par la porte', () => {
    const calls = every(PROBE_ARGS);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.filter(({ call }) => !/^[^\]]*\.\.\.mediaInput\(\w+\)\]/.test(call))).toEqual([]);
  });

  it('les deux outils se lancent tous de la même façon, celle que ce balayage sait lire', () => {
    const calls = every(LAUNCHED);
    expect(calls.length).toBeGreaterThanOrEqual(6);
    expect(calls.filter(({ call }) => !/^spawn\('ff(?:mpeg|probe)', /.test(call))).toEqual([]);
  });

  it('chaque outil prend une place avant de partir : leur nombre reste borné', () => {
    const calls = [...every(COMPOSED), ...every(LAUNCHED)];
    expect(calls.length).toBeGreaterThanOrEqual(8);
    expect(calls.filter(({ opening }) => !/with(?:Ffmpeg|Video)Place\b/.test(opening)).map(({ path }) => path)).toEqual([]);
  });

  it('un processus ne se lance que depuis ces modules', () => {
    expect(naming(/(?:from|require\(|import\()\s*['"`](?:(?:node:)?child_process|fluent-ffmpeg)['"`]/)).toEqual([
      'services/attachments/ThumbHashGenerator.ts',
      'services/attachments/audio-normalization.ts',
      'services/attachments/ffmpeg-run.ts',
      'services/attachments/hdr-avif.ts',
      'services/attachments/heif-conversion.ts',
      'services/attachments/media-probe.ts',
      'services/attachments/metadata-strip/jpegtran.ts',
      'services/attachments/video-compat-rendition.ts',
      'services/media/mediaWatermark.ts',
      'services/posts/SoundCaptureService.ts',
      'services/stickers/stickerImage.ts',
    ]);
  });
});
