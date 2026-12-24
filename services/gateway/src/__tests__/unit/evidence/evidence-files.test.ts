/** @jest-environment node */
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  eraseEvidenceFolder,
  openEvidenceFile,
  pendingEvidenceFolders,
  placeEvidenceFolder,
  sealEvidenceFile,
} from '../../../services/evidence/evidenceFiles';

const COPY = 'a'.repeat(24);
const OTHER = 'b'.repeat(24);
const TEXT = 'une photo de menace '.repeat(20_000);

const roots: string[] = [];
const aRoot = async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'meeshy-evidence-'));
  roots.push(root);
  return root;
};

const stored = (text: string, size = Buffer.byteLength(text)) => ({
  size,
  open: async () => Readable.from([Buffer.from(text.slice(0, 10)), Buffer.from(text.slice(10))]),
});

const read = async (stream: Readable) => {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};

const everythingUnder = async (folder: string): Promise<string> => {
  const names = await readdir(folder, { recursive: true, withFileTypes: true });
  const bodies = await Promise.all(names.filter((entry) => entry.isFile()).map((entry) => readFile(path.join(entry.parentPath, entry.name), 'latin1')));
  return bodies.join('\n');
};

afterAll(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

describe('les fichiers d’une copie gardée (#26336)', () => {
  it('sont illisibles sur le disque et rendent le clair, entier ou par plage', async () => {
    const uploadRoot = await aRoot();
    const file = await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored(TEXT) });

    expect(await everythingUnder(uploadRoot)).not.toContain('photo de menace');
    expect(file.size).toBe(Buffer.byteLength(TEXT));
    expect(await read(await openEvidenceFile({ uploadRoot, copyId: COPY, index: 0, ...file }))).toBe(TEXT);
    expect(await read(await openEvidenceFile({ uploadRoot, copyId: COPY, index: 0, ...file, range: { start: 4, end: 8 } }))).toBe(TEXT.slice(4, 9));
  });

  it('un fichier vide se garde aussi', async () => {
    const uploadRoot = await aRoot();
    const file = await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored('') });
    expect(await read(await openEvidenceFile({ uploadRoot, copyId: COPY, index: 0, ...file }))).toBe('');
  });

  it('une lecture coupée en route est refusée et ne laisse aucun fichier', async () => {
    const uploadRoot = await aRoot();
    await expect(sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored('court', 5_000) })).rejects.toThrow();
    expect(await everythingUnder(uploadRoot)).toBe('');
  });

  it('ne s’ouvrent ni sous une autre copie, ni sous un autre rang, ni avec une autre clé', async () => {
    const uploadRoot = await aRoot();
    const file = await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored(TEXT) });
    const other = await sealEvidenceFile({ uploadRoot, copyId: OTHER, index: 0, source: stored('autre') });
    await placeEvidenceFolder(uploadRoot, COPY);
    await placeEvidenceFolder(uploadRoot, OTHER);

    await expect(openEvidenceFile({ uploadRoot, copyId: COPY, index: 0, size: file.size, key: other.key })).rejects.toThrow();
    const folder = path.join(uploadRoot, '.evidence');
    await rename(path.join(folder, COPY, '0'), path.join(folder, COPY, '1'));
    await expect(openEvidenceFile({ uploadRoot, copyId: COPY, index: 1, ...file })).rejects.toThrow();
    await rename(path.join(folder, COPY, '1'), path.join(folder, OTHER, '0'));
    await expect(openEvidenceFile({ uploadRoot, copyId: OTHER, index: 0, ...file })).rejects.toThrow();
  });

  it('se lisent avant comme après avoir pris leur place', async () => {
    const uploadRoot = await aRoot();
    const file = await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored(TEXT) });
    expect((await pendingEvidenceFolders(uploadRoot)).map(({ copyId }) => copyId)).toEqual([COPY]);

    await placeEvidenceFolder(uploadRoot, COPY);
    expect(await pendingEvidenceFolders(uploadRoot)).toEqual([]);
    expect(await read(await openEvidenceFile({ uploadRoot, copyId: COPY, index: 0, ...file }))).toBe(TEXT);
    await expect(placeEvidenceFolder(uploadRoot, COPY)).resolves.toBeUndefined();
  });

  it('partent tous, placés ou non, et deux fois sans erreur', async () => {
    const uploadRoot = await aRoot();
    await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored(TEXT) });
    await placeEvidenceFolder(uploadRoot, COPY);
    await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 1, source: stored(TEXT) });

    await eraseEvidenceFolder(uploadRoot, COPY);
    await eraseEvidenceFolder(uploadRoot, COPY);
    expect(await everythingUnder(uploadRoot)).toBe('');
  });

  it('un dossier qui attend dit depuis quand, et un nom étranger n’en est pas un', async () => {
    const uploadRoot = await aRoot();
    await sealEvidenceFile({ uploadRoot, copyId: COPY, index: 0, source: stored('x') });
    const pending = path.join(uploadRoot, '.evidence', '.pending');
    await mkdir(path.join(pending, 'autre-chose'));
    const since = new Date('2026-01-01T00:00:00.000Z');
    await utimes(path.join(pending, COPY), since, since);

    expect(await pendingEvidenceFolders(uploadRoot)).toEqual([{ copyId: COPY, since }]);
  });

  it('sans dossier, rien n’attend', async () => {
    expect(await pendingEvidenceFolders(await aRoot())).toEqual([]);
  });

  it('un nom de copie qui sortirait du dossier est refusé, et rien ne bouge', async () => {
    // Assez profond pour qu'une sortie, si la garde tombait, reste dans le dossier jetable de ce test.
    const root = await aRoot();
    const uploadRoot = path.join(root, 'a', 'b', 'c', 'd', 'uploads');
    await mkdir(uploadRoot, { recursive: true });
    await writeFile(path.join(uploadRoot, 'photo.jpg'), 'une photo servie');

    await expect(eraseEvidenceFolder(uploadRoot, '..')).rejects.toThrow();
    await expect(eraseEvidenceFolder(uploadRoot, '../..')).rejects.toThrow();
    await expect(eraseEvidenceFolder(uploadRoot, '')).rejects.toThrow();
    await expect(sealEvidenceFile({ uploadRoot, copyId: '../x', index: 0, source: stored('x') })).rejects.toThrow();
    expect(await everythingUnder(root)).toBe('une photo servie');
  });
});
