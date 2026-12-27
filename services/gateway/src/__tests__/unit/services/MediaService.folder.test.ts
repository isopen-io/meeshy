/**
 * Les chemins de médias restent dans leur dossier : copie, copie planifiée et effacement.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { MediaService } from '../../../services/MediaService';

const ROUTE = '/api/v1/attachments/file/';
const NEIGHBOUR = 'octets voisins';

let world: string;
let uploads: string;
let service: MediaService;

const put = async (file: string, content: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
};
const snapshots = async () => fs.readdir(path.join(uploads, 'snapshots')).catch(() => [] as string[]);
const outcomeOf = async (work: () => Promise<unknown>) => work().then(() => 'copié', (error: Error & { code?: string }) => error);

beforeEach(async () => {
  world = await fs.mkdtemp(path.join(os.tmpdir(), 'media-folder-'));
  uploads = path.join(world, 'uploads');
  service = new MediaService(uploads);
  await put(path.join(uploads, '2026/12/u1/photo.jpg'), 'photo');
  await put(path.join(uploads, '.envois/en-cours.jpg'), NEIGHBOUR);
  await put(path.join(world, 'voisin.txt'), NEIGHBOUR);
  await put(path.join(world, 'uploads2/voisin.txt'), NEIGHBOUR);
  await fs.symlink(path.join(world, 'voisin.txt'), path.join(uploads, 'lien.txt'));
  await fs.symlink(path.join(world, 'uploads2'), path.join(uploads, 'dossier-lie'));
});

afterEach(async () => {
  await fs.rm(world, { recursive: true, force: true });
});

const ELSEWHERE: ReadonlyArray<readonly [string, () => string]> = [
  ['clé 1', () => '../voisin.txt'],
  ['clé 2', () => '2026/12/../../../voisin.txt'],
  ['clé 3', () => '../uploads2/voisin.txt'],
  ['clé 4', () => `${ROUTE}..%2Fvoisin.txt`],
  ['clé 5', () => `${ROUTE}%2e%2e%2Fvoisin.txt`],
  ['clé 6', () => `https://media.example${ROUTE}..%2Fvoisin.txt`],
  ['clé 7', () => `${ROUTE}%252e%252e%252fvoisin.txt`],
  ['clé 8', () => `${ROUTE}%25252e%25252e%25252fvoisin.txt`],
  ['clé 9', () => `${ROUTE}..%5Cvoisin.txt`],
  ['clé 10', () => `${ROUTE}${encodeURIComponent(path.join(world, 'voisin.txt'))}`],
  ['clé 11', () => `${ROUTE}2026%2F12%2Fu1%2Fphoto.jpg%00.txt`],
  ['clé 12', () => `${ROUTE}2026%2F..`],
  ['clé 13', () => ROUTE],
  ['clé 14', () => '.envois/en-cours.jpg'],
  ['clé 15', () => 'lien.txt'],
  ['clé 16', () => 'dossier-lie/voisin.txt'],
  ['clé 17', () => `%${'25'.repeat(20_000)}`],
];

describe('une clé qui ne désigne pas un fichier du dossier des médias', () => {
  it.each(ELSEWHERE)('%s : la copie échoue comme pour un fichier absent', async (_name, address) => {
    for (const copy of [() => service.duplicateMedia(address()), async () => service.planDuplicate(address()).commit()]) {
      const refused = await outcomeOf(copy);
      const absent = await outcomeOf(() => service.duplicateMedia('2026/12/u1/absent.jpg'));
      expect([refused, absent]).toEqual([expect.objectContaining({ code: 'ENOENT' }), expect.objectContaining({ code: 'ENOENT' })]);
      expect((refused as Error).message).not.toMatch(/voisin|uploads|media-folder/);
    }
    expect(await snapshots()).toEqual([]);
  });

  it.each(ELSEWHERE)('%s : l’effacement ne fait rien', async (_name, address) => {
    await service.deleteMedia(address());
    for (const file of ['voisin.txt', 'uploads2/voisin.txt', 'uploads/.envois/en-cours.jpg']) {
      expect(await fs.readFile(path.join(world, file), 'utf8')).toBe(NEIGHBOUR);
    }
    expect((await fs.lstat(path.join(uploads, 'lien.txt'))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(uploads, '2026/12/u1/photo.jpg'), 'utf8')).toBe('photo');
  });

  it('une adresse étrangère est refusée sans être répétée', async () => {
    const foreign = 'https://ailleurs.example/voisin.jpg';
    expect((await outcomeOf(() => service.duplicateMedia(foreign))) as Error).toMatchObject({ message: expect.not.stringContaining('ailleurs') });
    expect(() => service.planDuplicate(foreign)).toThrow(/cannot parse URL$/);
  });
});

describe('une clé du dossier des médias marche sous ses trois formes', () => {
  const FORMS: ReadonlyArray<readonly [string, (key: string) => string]> = [
    ['clé nue', (key) => key],
    ['adresse relative', (key) => `${ROUTE}${encodeURIComponent(key)}`],
    ['adresse absolue', (key) => `https://media.example${ROUTE}${encodeURIComponent(key)}`],
  ];
  const NAMES = ['photo de famille.jpg', 'été à la plage.jpg', 'remise 100%.jpg', 'remise%20finale.jpg', 'suite..fin.jpg', 'a%2Fb.jpg', 'fin...jpg', '日本語.m4a'];

  it.each(FORMS.flatMap(([form, address]) => NAMES.map((name) => [form, name, address] as const)))('%s, « %s »', async (_form, name, address) => {
    const key = `2026/12/u1/${name}`;
    await put(path.join(uploads, key), name);

    const copied = await service.duplicateMedia(address(key));
    const planned = await service.planDuplicate(address(key)).commit();
    for (const copy of [copied, planned]) expect(await fs.readFile(path.join(uploads, copy.filePath), 'utf8')).toBe(name);

    await service.deleteMedia(address(key));
    await expect(fs.access(path.join(uploads, key))).rejects.toThrow();
  });

  it('une copie se recopie, et un dossier des médias atteint par un lien marche', async () => {
    const linked = path.join(world, 'acces');
    await fs.symlink(uploads, linked);
    const first = await new MediaService(linked).duplicateMedia('2026/12/u1/photo.jpg');
    const second = await new MediaService(linked).duplicateMedia(first.fileUrl);
    expect(await fs.readFile(path.join(uploads, second.filePath), 'utf8')).toBe('photo');
  });

  it('un dossier que le disque refuse de lire ne rend aucune copie', async () => {
    const refusal = jest.spyOn(fs, 'realpath').mockRejectedValue(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
    const outcome = await outcomeOf(() => service.duplicateMedia('2026/12/u1/photo.jpg'));
    refusal.mockRestore();
    expect(outcome).toMatchObject({ code: 'ENOENT' });
    expect(await snapshots()).toEqual([]);
  });
});
