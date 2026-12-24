/**
 * #26356 — un fichier choisi comme fond est jugé sur ses OCTETS : format, poids, durée et
 * son se mesurent, rien ne se croit. ffmpeg et ffprobe réels.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import * as crypto from 'crypto';
import { createReadStream } from 'fs';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { BACKGROUND_MEDIA_LIMITS } from '@meeshy/shared/types/conversation-appearance';
import { imageStreamHashOf, streamKindsOf, TINY_GIF, TINY_JPEG, writeLoopVideo, writeStoredFile } from '../../../__tests__/helpers/background-media-files';
import { sealStoredFile, type AtRestFileAccess, type AtRestFileRecord } from '../../attachments/atRest/atRestFiles';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

import { inspectBackgroundMedia, silenceBackgroundVideo } from '../backgroundMedia';

const DIR = '2026/12/68f2a81417a557e8ce4ddfc1';
const { imageMaxBytes, videoMaxBytes } = BACKGROUND_MEDIA_LIMITS;

let uploadRoot: string;
const key = (name: string) => `${DIR}/${name}`;
const absolute = (name: string) => path.join(uploadRoot, key(name));
const put = (name: string, bytes: Buffer) => writeStoredFile(uploadRoot, key(name), bytes);
const onDisk = () => ({ uploadRoot, mirror: null, atRest: null });
const clearCopies = () => fs.readdir(path.join(uploadRoot, '.at-rest-tmp')).catch(() => []);

beforeAll(async () => {
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'background-media-'));
  await fs.mkdir(path.join(uploadRoot, DIR), { recursive: true });
});
afterAll(() => fs.rm(uploadRoot, { recursive: true, force: true }));

describe('une image', () => {
  it('se mesure par ses octets : son format et son poids', async () => {
    await put('photo.jpg', TINY_JPEG);
    expect(await inspectBackgroundMedia(key('photo.jpg'), 'photo', onDisk())).toEqual({
      kind: 'admitted', media: { mimeType: 'image/jpeg', bytes: TINY_JPEG.length, durationMs: null, hasSound: false },
    });
  });

  it('10 Mio tout juste passe, un octet de plus non', async () => {
    await put('limite.jpg', TINY_JPEG);
    await fs.truncate(absolute('limite.jpg'), imageMaxBytes);
    expect((await inspectBackgroundMedia(key('limite.jpg'), 'photo', onDisk())).kind).toBe('admitted');
    await fs.truncate(absolute('limite.jpg'), imageMaxBytes + 1);
    expect(await inspectBackgroundMedia(key('limite.jpg'), 'photo', onDisk())).toEqual({ kind: 'refused', reason: 'image-too-large' });
  });

  it.each([
    ['un GIF rangé sous un nom de PNG', 'faux.png', TINY_GIF],
    ['un SVG', 'dessin.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['du texte', 'note.jpg', Buffer.from('juste du texte')],
    ['un fichier vide', 'vide.jpg', Buffer.alloc(0)],
  ])('%s n’est pas un fond', async (_label, name, bytes) => {
    await put(name, bytes);
    expect(await inspectBackgroundMedia(key(name), 'photo', onDisk())).toEqual({ kind: 'refused', reason: 'unsupported' });
  });
});

describe('une vidéo', () => {
  it.each([[false], [true]])('sa durée et son son se mesurent (son : %s)', async (sound) => {
    const name = `boucle-${sound}.mp4`;
    writeLoopVideo(absolute(name), { seconds: 2, sound });
    const inspection = await inspectBackgroundMedia(key(name), 'video', onDisk());
    expect(inspection).toMatchObject({ kind: 'admitted', media: { mimeType: 'video/mp4', bytes: (await fs.stat(absolute(name))).size, hasSound: sound } });
    expect(inspection.kind === 'admitted' && inspection.media.durationMs).toBeGreaterThan(1_800);
    expect(inspection.kind === 'admitted' && inspection.media.durationMs).toBeLessThan(2_300);
  });

  it('trente secondes passent, trente et une non', async () => {
    writeLoopVideo(absolute('trente.mov'), { seconds: 30, sound: false, format: 'mov' });
    writeLoopVideo(absolute('trop.mov'), { seconds: 31, sound: false, format: 'mov' });
    expect((await inspectBackgroundMedia(key('trente.mov'), 'video', onDisk())).kind).toBe('admitted');
    expect(await inspectBackgroundMedia(key('trop.mov'), 'video', onDisk())).toEqual({ kind: 'refused', reason: 'video-too-long' });
  });

  it('au-delà de 25 Mio, elle est trop lourde', async () => {
    writeLoopVideo(absolute('lourde.mp4'), { seconds: 1, sound: false });
    await fs.truncate(absolute('lourde.mp4'), videoMaxBytes + 1);
    expect(await inspectBackgroundMedia(key('lourde.mp4'), 'video', onDisk())).toEqual({ kind: 'refused', reason: 'video-too-large' });
  });

  it('une vidéo que rien ne sait mesurer est refusée', async () => {
    const header = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom\0\0\x02\0isomiso2avc1mp41', 'latin1')]);
    await put('cassee.mp4', Buffer.concat([header, Buffer.alloc(500, 7)]));
    expect(await inspectBackgroundMedia(key('cassee.mp4'), 'video', onDisk())).toEqual({ kind: 'refused', reason: 'unsupported' });
  });

  it('l’image demandée doit être celle du fichier : une vidéo n’est pas une photo, ni l’inverse', async () => {
    writeLoopVideo(absolute('une-video.mp4'), { seconds: 1, sound: false });
    await put('une-photo.jpg', TINY_JPEG);
    expect(await inspectBackgroundMedia(key('une-video.mp4'), 'photo', onDisk())).toEqual({ kind: 'refused', reason: 'unsupported' });
    expect(await inspectBackgroundMedia(key('une-photo.jpg'), 'video', onDisk())).toEqual({ kind: 'refused', reason: 'unsupported' });
  });
});

describe('où que soient les octets', () => {
  it.each([
    ['un fichier absent', () => key('disparu.jpg')],
    ['une clé hors du dossier des dépôts', () => '../../etc/passwd'],
  ])('%s ne se mesure pas', async (_label, target) => {
    expect(await inspectBackgroundMedia(target(), 'photo', onDisk())).toEqual({ kind: 'missing' });
  });

  const bucketOf = (name: string, over: Record<string, unknown> = {}) => ({
    head: async () => ({ size: (await fs.stat(absolute(name))).size, etag: 'e' }),
    read: async (_key: string, range?: { start: number; end: number }) => createReadStream(absolute(name), range),
    ...over,
  });

  it('un fichier qui ne vit plus qu’au seau se mesure, sans laisser de copie', async () => {
    writeLoopVideo(absolute('au-seau.mp4'), { seconds: 1, sound: true });
    const inspection = await inspectBackgroundMedia(key('parti.mp4'), 'video', { uploadRoot, atRest: null, mirror: bucketOf('au-seau.mp4') as never });
    expect(inspection).toMatchObject({ kind: 'admitted', media: { mimeType: 'video/mp4', hasSound: true } });
    expect(await clearCopies()).toEqual([]);
  });

  it('trop lourd au seau, il est refusé sans être recopié', async () => {
    writeLoopVideo(absolute('enorme.mp4'), { seconds: 1, sound: false });
    await fs.truncate(absolute('enorme.mp4'), videoMaxBytes + 1);
    const read = jest.fn(bucketOf('enorme.mp4').read);
    expect(await inspectBackgroundMedia(key('parti.mp4'), 'video', { uploadRoot, atRest: null, mirror: bucketOf('enorme.mp4', { read }) as never })).toEqual({ kind: 'refused', reason: 'video-too-large' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('un seau muet ne prouve rien : le fichier manque', async () => {
    const mirror = { head: async () => { throw new Error('injoignable'); }, read: async () => null };
    expect(await inspectBackgroundMedia(key('parti.jpg'), 'photo', { uploadRoot, atRest: null, mirror: mirror as never })).toEqual({ kind: 'missing' });
  });

  describe('scellé au repos', () => {
    const records = new Map<string, AtRestFileRecord>();
    const DATA_KEY = crypto.randomBytes(32);
    const access: AtRestFileAccess = {
      store: {
        find: async (storageKey) => records.get(storageKey) ?? null,
        save: async (record) => { records.set(record.storageKey, record); },
        remove: async (storageKey) => { records.delete(storageKey); },
        ofAttachment: async () => [],
        replacingSince: async () => [],
      },
      keyring: { fileSealingKey: async () => ({ keyId: 'k1', key: DATA_KEY }), fileOpeningKey: async () => DATA_KEY },
    };
    const seal = (name: string) => sealStoredFile({
      uploadRoot, sourceKey: key(name), targetKey: key(name), access,
      binding: { conversationId: 'dddddddddddddddddddddd01', attachmentId: 'aaaaaaaaaaaaaaaaaaaaaaa1', role: 'original' },
    });

    it('il se mesure en clair, sans laisser de copie claire', async () => {
      writeLoopVideo(absolute('scellee.mp4'), { seconds: 1, sound: true });
      const { size } = await fs.stat(absolute('scellee.mp4'));
      await seal('scellee.mp4');
      const inspection = await inspectBackgroundMedia(key('scellee.mp4'), 'video', { uploadRoot, mirror: null, atRest: access });
      expect(inspection).toMatchObject({ kind: 'admitted', media: { mimeType: 'video/mp4', bytes: size, hasSound: true } });
      expect(await clearCopies()).toEqual([]);
    });

    it('sa vidéo ne se réécrit pas : le chiffré reste intact', async () => {
      writeLoopVideo(absolute('intacte.mp4'), { seconds: 1, sound: true });
      await seal('intacte.mp4');
      const sealed = await fs.readFile(absolute('intacte.mp4'));
      expect(await silenceBackgroundVideo(key('intacte.mp4'), 'video/mp4', { uploadRoot, mirror: null, atRest: access })).toBeNull();
      expect((await fs.readFile(absolute('intacte.mp4'))).equals(sealed)).toBe(true);
    });
  });
});

describe('le son d’un fond se retire', () => {
  it('sans toucher à l’image, et ce qui est rendu est mesuré APRÈS', async () => {
    writeLoopVideo(absolute('parlee.mp4'), { seconds: 2, sound: true, location: '+48.8566+002.3522/' });
    expect((await fs.readFile(absolute('parlee.mp4'))).includes(Buffer.from('48.8566'))).toBe(true);
    const before = imageStreamHashOf(absolute('parlee.mp4'));
    const media = await silenceBackgroundVideo(key('parlee.mp4'), 'video/mp4', onDisk());
    expect(streamKindsOf(absolute('parlee.mp4'))).toEqual(['video']);
    expect(imageStreamHashOf(absolute('parlee.mp4'))).toBe(before);
    expect(media).toMatchObject({ mimeType: 'video/mp4', hasSound: false, bytes: (await fs.stat(absolute('parlee.mp4'))).size });
    expect((await fs.readFile(absolute('parlee.mp4'))).includes(Buffer.from('48.8566'))).toBe(false);
  });

  it('un échec laisse le fichier tel quel et le dit', async () => {
    const broken = Buffer.from('pas une vidéo');
    await put('illisible.mp4', broken);
    expect(await silenceBackgroundVideo(key('illisible.mp4'), 'video/mp4', onDisk())).toBeNull();
    expect((await fs.readFile(absolute('illisible.mp4'))).equals(broken)).toBe(true);
    expect((await fs.readdir(path.join(uploadRoot, DIR))).filter((name) => name.includes('.strip-'))).toEqual([]);
  });
});
