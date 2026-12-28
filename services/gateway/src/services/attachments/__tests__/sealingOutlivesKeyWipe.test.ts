/**
 * L'arrêt remplit de zéros les clés du coffre. Un fichier dont le scellement a
 * commencé finit sous la vraie clé de sa conversation, jamais sous des zéros.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { readStoredFile, sealStoredFile, type AtRestFileAccess, type AtRestFileRecord } from '../atRest/atRestFiles';

const KEY = '2026/10/68f2a81417a557e8ce4ddfc1/note.pdf';
const BINDING = { conversationId: 'd'.repeat(24), attachmentId: 'a'.repeat(24), role: 'original' } as const;
const DATA_KEY = randomBytes(32);

const accessWith = (sealingKey: () => Buffer, openingKey: Buffer): AtRestFileAccess => {
  const records = new Map<string, AtRestFileRecord>();
  return {
    store: {
      find: async (key) => records.get(key) ?? null,
      save: async (record) => { records.set(record.storageKey, record); },
      remove: async (key) => { records.delete(key); },
      ofAttachment: async () => [...records.values()],
      byReplacedKey: async () => null,
      replacingSince: async () => [],
    },
    keyring: { fileSealingKey: async () => ({ keyId: 'k1', key: sealingKey() }), fileOpeningKey: async () => openingKey },
  };
};

describe('une clé effacée pendant le scellement d’un fichier', () => {
  let uploadRoot: string;
  const plain = randomBytes(200_000);
  const file = () => path.join(uploadRoot, KEY);
  const seal = (access: AtRestFileAccess) => sealStoredFile({ uploadRoot, sourceKey: KEY, targetKey: KEY, binding: BINDING, access });

  beforeEach(async () => {
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wipe-'));
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(file(), plain);
  });
  afterEach(async () => { await fs.rm(uploadRoot, { recursive: true, force: true }); });

  it('le scellement commencé finit sous la vraie clé, et le fichier s’ouvre avec elle', async () => {
    const held = Buffer.from(DATA_KEY);
    const access = accessWith(() => {
      setImmediate(() => held.fill(0));
      return held;
    }, DATA_KEY);

    await seal(access);

    expect(held.equals(Buffer.alloc(32))).toBe(true);
    const { bytes, sealed } = await readStoredFile(file(), { uploadRoot, access });
    expect({ sealed, intact: bytes.equals(plain) }).toEqual({ sealed: true, intact: true });
  });

  it('une clé effacée avant de commencer refuse, et le fichier reste tel quel', async () => {
    const access = accessWith(() => Buffer.alloc(32), DATA_KEY);

    await expect(seal(access)).rejects.toMatchObject({ code: 'SERVER_AT_REST_UNAVAILABLE' });

    expect((await fs.readFile(file())).equals(plain)).toBe(true);
    await expect(access.store.find(KEY)).resolves.toBeNull();
  });
});
