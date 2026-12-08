/**
 * LE FILM D'UN STICKER SUIT LE COMPTE QUI L'A PROPOSÉ (#22860).
 *
 * Un sticker animé garde DEUX fichiers : son image et son film. L'export et la
 * purge des packs (#10151) ne lisaient que le premier : sans ces témoins, le
 * film d'une proposition effacée resterait sur le volume, orphelin, et
 * l'export tairait un fichier que le compte a déposé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { exportPackData, measurePackData, purgePackData } from '../../../services/packs/PackPrivacy';
import { fakeFileStore, fakePackDb, type Row } from './pack-privacy.fakes';

const PARTI = '507f1f77bcf86cd799439011';
const VOISIN = '507f1f77bcf86cd799439022';
const AT = new Date('2026-12-01T10:00:00.000Z');
const FILM_SHA = 'ab'.repeat(32);

const pack = (id: string, slug: string, submitterId: string, status: string): Row => ({
  id, slug, name: `Pack ${slug}`, description: `Le pack ${slug}`, author: `Auteur ${slug}`, submitterId,
  status, reviewNote: null, reviewerId: null, reviewedAt: null, installCount: 0, createdAt: AT,
});

const item = (id: string, packId: string, key: string, film: boolean): Row => ({
  id, packId, key, title: `Titre ${key}`, emoji: '😴', kind: film ? 'cinematic' : 'static', mimeType: 'image/png',
  filePath: `sticker-packs/${packId}-dir/${key}.png`, width: 512, height: 512, sizeBytes: 4096, zones: null, position: 0,
  ...(film ? { filmPath: `sticker-packs/${packId}-dir/${key}.lottie`, filmSha256: FILM_SHA, filmBytes: 1234, filmFrames: 90, filmLoopFrom: 0 } : {}),
});

function seed() {
  const db = fakePackDb({
    stickerPack: [pack('p1', 'en-attente', PARTI, 'pending'), pack('p3', 'publie', PARTI, 'approved'), pack('p4', 'du-voisin', VOISIN, 'pending')],
    stickerPackItem: [item('i1', 'p1', 'dodo', true), item('i2', 'p1', 'bonjour', false), item('i3', 'p3', 'danse', true), item('i4', 'p4', 'saut', true)],
  });
  const files = fakeFileStore([
    'sticker-packs/p1-dir/dodo.png',
    'sticker-packs/p1-dir/dodo.lottie',
    'sticker-packs/p1-dir/bonjour.png',
    'sticker-packs/p3-dir/danse.png',
    'sticker-packs/p3-dir/danse.lottie',
    'sticker-packs/p4-dir/saut.png',
    'sticker-packs/p4-dir/saut.lottie',
  ]);
  return { db, files };
}

describe('exportPackData — le film d’un sticker proposé', () => {
  it('exports the film next to the image, with its served address and its measures', async () => {
    const { db } = seed();
    const data = await exportPackData(db as never, PARTI, { limit: 500, offset: 0 });
    const pending = data.submissions.items.find((submission) => submission.slug === 'en-attente');

    expect(pending?.items.find((sticker) => sticker.key === 'dodo')).toEqual(
      expect.objectContaining({
        filePath: 'sticker-packs/p1-dir/dodo.png',
        filmPath: 'sticker-packs/p1-dir/dodo.lottie',
        filmUrl: expect.stringMatching(/\/api\/v1\/attachments\/file\/sticker-packs%2Fp1-dir%2Fdodo\.lottie$/),
        filmBytes: 1234,
        filmFrames: 90,
        filmLoopFrom: 0,
      }),
    );
  });

  it('announces no film address for a sticker that has none', async () => {
    const { db } = seed();
    const data = await exportPackData(db as never, PARTI, { limit: 500, offset: 0 });
    const still = data.submissions.items.find((submission) => submission.slug === 'en-attente')?.items.find((sticker) => sticker.key === 'bonjour');
    expect(still).not.toHaveProperty('filmUrl');
  });
});

describe('purgePackData — le film part avec la proposition', () => {
  it('deletes the film of an unpublished proposal, and leaves the published pack and the neighbour whole', async () => {
    const { db, files } = seed();
    const summary = await purgePackData(db as never, PARTI, { files: files.store });

    expect([...files.files].sort()).toEqual([
      'sticker-packs/p3-dir/danse.lottie',
      'sticker-packs/p3-dir/danse.png',
      'sticker-packs/p4-dir/saut.lottie',
      'sticker-packs/p4-dir/saut.png',
    ]);
    expect(summary.filesDeleted).toBe(3);
  });

  it('measures the film among the files the purge would delete', async () => {
    const { db, files } = seed();
    const measured = await measurePackData(db as never, PARTI, { files: files.store });
    expect(measured.filesDeleted).toBe(3);
    expect(files.files.size).toBe(7);
  });
});
