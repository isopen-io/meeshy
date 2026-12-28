/**
 * Les deux supports du Kernel se parcourent de la même façon (#26615) : élément
 * par élément, dans l'ordre des clés, et reprennent après le dernier vu.
 *
 * @jest-environment node
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { kernelShelves } from '../kernel-shelves';
import { VAULT, bucketWorld, diskWorld, hex, listed, partKey } from './kernel-stored-world';

const OTHER_VAULT = hex(0xb);
const AT = new Date('2026-12-01T00:00:00Z');

/** Ce que rien d'autre que le Kernel n'aurait écrit, ou qui n'a pas sa forme : personne n'y touche. */
const FOREIGN = ['2026/12/photo.jpg', 'kernelle/x/y/0', `kernel/${VAULT}/pas-un-element/0`, `kernel/${VAULT}/${hex(1)}/note.txt`, `kernel/${VAULT}/${hex(1)}/01`, 'kernel/seul'];

describe('les supports du Kernel', () => {
  let disk: Awaited<ReturnType<typeof diskWorld>>;
  beforeEach(async () => { disk = await diskWorld(); });
  afterEach(() => disk.dispose());

  const supports = () => {
    const bucket = bucketWorld();
    return [
      { name: 'disk', shelf: disk.shelf, put: (key: string) => disk.put(key, { at: AT }), has: disk.has },
      { name: 'bucket', shelf: bucket.shelf, put: async (key: string) => bucket.put(key, { at: AT }), has: async (key: string) => bucket.objects.has(key) },
    ];
  };

  it.each([0, 1])('rend chaque élément une fois, avec ses parts, leur taille et leur date (support %i)', async (n) => {
    const { name, shelf, put } = supports()[n]!;
    for (const key of [partKey(hex(2)), partKey(hex(1), 10), partKey(hex(1), 0), partKey(hex(1), 2), partKey(hex(1), 0, OTHER_VAULT), ...FOREIGN]) await put(key);

    const items = await listed(shelf);
    expect(shelf.name).toBe(name);
    expect(items.map(({ key }) => key)).toEqual([`kernel/${VAULT}/${hex(1)}`, `kernel/${VAULT}/${hex(2)}`, `kernel/${OTHER_VAULT}/${hex(1)}`]);
    expect(items[0]).toMatchObject({ vaultId: VAULT, itemId: hex(1) });
    expect(items[0]!.files.map(({ key }) => key).sort()).toEqual([partKey(hex(1), 0), partKey(hex(1), 10), partKey(hex(1), 2)]);
    expect(items[0]!.files.every(({ size, lastModified }) => size === 7 && lastModified?.getTime() === AT.getTime())).toBe(true);
  });

  it.each([0, 1])('reprend après le dernier élément vu, sans le rendre ni en sauter (support %i)', async (n) => {
    const { shelf, put } = supports()[n]!;
    const items = [hex(1), hex(2), hex(0x10), hex(0x11)];
    for (const item of items) for (const part of [0, 1, 2]) await put(partKey(item, part));
    await put(partKey(hex(1), 0, OTHER_VAULT));
    const all = (await listed(shelf)).map(({ key }) => key);
    for (const [index, key] of all.entries()) expect((await listed(shelf, key)).map((item) => item.key)).toEqual(all.slice(index + 1));
  });

  it.each([0, 1])('efface une part, et elle seule (support %i)', async (n) => {
    const { shelf, put, has } = supports()[n]!;
    await put(partKey(hex(1), 0));
    await put(partKey(hex(1), 1));
    await shelf.remove(partKey(hex(1), 0));
    expect([await has(partKey(hex(1), 0)), await has(partKey(hex(1), 1))]).toEqual([false, true]);
  });

  it('un disque sans Kernel n’a rien à rendre ; un dossier illisible est une panne, pas un vide', async () => {
    expect(await listed(disk.shelf)).toEqual([]);
    await mkdir(path.join(disk.root, 'kernel'), { recursive: true });
    await writeFile(path.join(disk.root, 'kernel', VAULT), 'un fichier là où un coffre range ses éléments');
    expect(await listed(disk.shelf)).toEqual([]);
    const unreadable = { ...disk.store, pathOf: () => path.join(disk.root, 'kernel', VAULT, 'dessous') };
    await expect(listed(kernelShelves({ local: unreadable as never, mirror: null })[0]!)).rejects.toMatchObject({ code: 'ENOTDIR' });
  });

  it('un fichier en cours d’écriture, encore sous son nom temporaire, ne se voit pas', async () => {
    await disk.put(partKey(hex(1)));
    await writeFile(path.join(disk.root, 'kernel', VAULT, hex(1), '.1.abc.tmp'), 'moitié');
    expect((await listed(disk.shelf))[0]!.files.map(({ key }) => key)).toEqual([partKey(hex(1))]);
  });

  it('ne demande au seau que les clés du Kernel', async () => {
    const bucket = bucketWorld();
    bucket.put('2026/12/photo.jpg');
    bucket.put(partKey(hex(1)));
    await listed(bucket.shelf);
    expect(bucket.asked.every(({ Prefix }) => Prefix === 'kernel/')).toBe(true);
  });

  it('le disque seul, ou le disque puis le seau quand il y en a un', () => {
    const { store } = bucketWorld();
    expect(kernelShelves({ local: disk.store, mirror: null }).map(({ name }) => name)).toEqual(['disk']);
    expect(kernelShelves({ local: disk.store, mirror: store }).map(({ name }) => name)).toEqual(['disk', 'bucket']);
  });
});
