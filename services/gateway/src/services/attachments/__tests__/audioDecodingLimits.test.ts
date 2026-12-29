/**
 * Un son d'invité est relu élément par élément avant d'être admis. Cette lecture ne garde en mémoire que ce qu'un vrai
 * fichier porte : un conteneur fait de millions d'éléments vides est refusé, un vrai enregistrement reste admis.
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { decodeAudioContent } from '../AudioContentDecoding';

const MEGABYTE = 1024 * 1024;

const sized = (id: readonly number[], body: Buffer): Buffer => {
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(body.length) | (1n << 56n));
  return Buffer.concat([Buffer.from(id), size, body]);
};
const emptyElements = (bytes: number): Buffer => Buffer.alloc(bytes, Buffer.from([0xec, 0x80]));

const audioTrack = Buffer.from([0xae, 0x83, 0x83, 0x81, 0x02]);
const webm = (...elements: readonly Buffer[]): Buffer =>
  Buffer.concat([sized([0x1a, 0x45, 0xdf, 0xa3], Buffer.concat([Buffer.from([0x42, 0x82, 0x84]), Buffer.from('webm')])), sized([0x18, 0x53, 0x80, 0x67], Buffer.concat(elements))]);

const heapGrowth = (run: () => void): number => {
  const before = process.memoryUsage().heapUsed;
  run();
  return process.memoryUsage().heapUsed - before;
};

describe('decodeAudioContent borne ce qu’il garde', () => {
  it('admet un petit WebM audio', () => {
    expect(decodeAudioContent(webm(sized([0x16, 0x54, 0xae, 0x6b], audioTrack)))).toEqual({ ok: true, container: 'webm' });
  });

  it('refuse un WebM dont la liste des pistes porte des millions d’éléments', () => {
    const forged = webm(sized([0x16, 0x54, 0xae, 0x6b], Buffer.concat([audioTrack, emptyElements(5 * MEGABYTE)])));
    let verdict: unknown;
    const growth = heapGrowth(() => { verdict = decodeAudioContent(forged); });
    expect(verdict).toMatchObject({ ok: false });
    expect(growth).toBeLessThan(50 * MEGABYTE);
  });

  it('refuse un MP4 fait de centaines de milliers de boîtes vides', () => {
    const box = Buffer.from([0, 0, 0, 8, ...Buffer.from('free')]);
    const forged = Buffer.concat([Buffer.from([0, 0, 0, 8, ...Buffer.from('ftyp')]), Buffer.alloc(5 * MEGABYTE, box)]);
    expect(decodeAudioContent(forged)).toMatchObject({ ok: false, reason: expect.stringContaining('ISO boxes') });
  });
});

describe('les vrais enregistrements restent admis', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'audio-limites-')); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const recorded = (name: string, args: readonly string[]): Buffer => {
    const file = path.join(dir, name);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120', ...args, file]);
    return readFileSync(file);
  };

  it('un vocal WebM Opus de deux minutes, trames de 2,5 ms', () => {
    expect(decodeAudioContent(recorded('a.webm', ['-c:a', 'libopus', '-frame_duration', '2.5']))).toMatchObject({ ok: true, container: 'webm' });
  });

  it('un m4a fragmenté tous les dixièmes de seconde', () => {
    expect(decodeAudioContent(recorded('a.m4a', ['-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', '-frag_duration', '100000']))).toMatchObject({ ok: true, container: 'iso-bmff' });
  });
});
