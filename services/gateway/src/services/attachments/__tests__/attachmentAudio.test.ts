/** @jest-environment node */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { AUDIO_BASE64_SIZE_THRESHOLD } from '../../zmq-translation/types';
import { attachmentAudio } from '../attachmentAudio';
import { configureAtRestFileAccess, sealStoredFile, type AtRestFileAccess, type AtRestFileRecord } from '../atRest/atRestFiles';

const KEY = '2026/12/u1/note_1.m4a';
const SEALED = '2026/12/u1/0123456789abcdef0123456789abcdef.m4a';
const BYTES = Buffer.from('voix');

let root: string;
let previous: string | undefined;

const put = async (key: string) => {
  await fs.mkdir(path.dirname(path.join(root, key)), { recursive: true });
  await fs.writeFile(path.join(root, key), BYTES);
};

function memoryAccess(): AtRestFileAccess {
  const records = new Map<string, AtRestFileRecord>();
  const key = Buffer.alloc(32, 7);
  return {
    store: {
      find: async (storageKey) => records.get(storageKey) ?? null,
      save: async (record) => { records.set(record.storageKey, record); },
      remove: async (storageKey) => { records.delete(storageKey); },
      ofAttachment: async () => [...records.values()],
      replacingSince: async () => [],
      byReplacedKey: async () => null,
    },
    keyring: { fileSealingKey: async () => ({ keyId: 'k1', key }), fileOpeningKey: async () => key },
  };
}

const prismaWith = (conversationMode: string | null) => ({
  message: { findUnique: jest.fn(async () => ({ isEncrypted: conversationMode !== null, encryptionMode: conversationMode, conversation: { encryptionMode: conversationMode } })) },
}) as never;

const audioOf = (overrides: Partial<{ filePath: string; mimeType: string; messageId: string | null }> = {}, mode: string | null = null) =>
  attachmentAudio(prismaWith(mode), { filePath: KEY, mimeType: 'audio/mp4', messageId: 'm1', ...overrides });

beforeEach(async () => {
  previous = process.env.UPLOAD_PATH;
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'audio-piece-'));
  process.env.UPLOAD_PATH = path.join(root, 'medias');
  root = process.env.UPLOAD_PATH;
  await put(KEY);
});

afterEach(async () => {
  configureAtRestFileAccess(null);
  await fs.rm(path.dirname(root), { recursive: true, force: true });
  if (previous === undefined) delete process.env.UPLOAD_PATH;
  else process.env.UPLOAD_PATH = previous;
});

describe('l’audio d’une pièce, tel que le traducteur le reçoit', () => {
  it('les octets de son fichier, le traducteur n’ayant pas le dossier des médias', async () => {
    expect(await audioOf()).toBe(BYTES.toString('base64'));
  });

  it('une pièce pas encore envoyée se lit aussi', async () => {
    expect(await audioOf({ messageId: null })).toBe(BYTES.toString('base64'));
  });

  it('les octets clairs d’un fichier scellé au repos, jamais les octets scellés', async () => {
    const access = memoryAccess();
    await sealStoredFile({ uploadRoot: root, sourceKey: KEY, targetKey: SEALED, binding: { conversationId: 'c1', attachmentId: 'a1', role: 'original' }, access });
    configureAtRestFileAccess(access);
    expect(await audioOf({ filePath: SEALED })).toBe(BYTES.toString('base64'));
  });

  it('un fichier scellé que la passerelle ne peut pas ouvrir : pas d’audio', async () => {
    await put(SEALED);
    expect(await audioOf({ filePath: SEALED })).toBeNull();
  });

  it('un vocal chiffré de bout en bout n’a pas d’audio pour la passerelle', async () => {
    expect(await audioOf({}, 'e2ee')).toBeNull();
  });

  it.each([
    ['un fichier absent', { filePath: '2026/12/u1/absent.m4a' }],
    ['une clé hors du dossier', { filePath: '../autre.m4a' }],
    ['un lien qui sort du dossier', { filePath: '2026/12/u1/lien.m4a' }],
    ['un fichier trop gros pour le traducteur', { filePath: '2026/12/u1/gros.m4a' }],
    ['une pièce qui n’est pas un son', { mimeType: 'application/pdf' }],
  ])('%s : pas d’audio', async (_name, overrides) => {
    await fs.writeFile(path.join(path.dirname(root), 'autre.m4a'), BYTES);
    await fs.symlink(path.join(path.dirname(root), 'autre.m4a'), path.join(root, '2026/12/u1/lien.m4a'));
    await fs.writeFile(path.join(root, '2026/12/u1/gros.m4a'), Buffer.alloc(AUDIO_BASE64_SIZE_THRESHOLD + 1));
    expect(await audioOf(overrides)).toBeNull();
  });
});
