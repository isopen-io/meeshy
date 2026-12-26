/**
 * Les parts d'un élément du Kernel ne se lisent que par `/me/kernel/items/:id/parts/:n`, sous la session du coffre
 * (#25158) : la route par chemin répond comme pour un fichier absent. La VRAIE route, sur un VRAI volume temporaire.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import Fastify from 'fastify';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { registerFileStreamRoute } from '../../../routes/attachments/download';
import { kernelStorageKey } from '../../kernel/kernel-deposit-store';
import { LocalObjectStore } from '../../storage/objects/LocalObjectStore';

const noOwner = {
  messageAttachment: { findMany: async () => [], findUnique: async () => null },
  message: { findMany: async () => [] },
};
const PART = `${kernelStorageKey('a'.repeat(24), 'b'.repeat(24))}/0`;
const AVATAR = '2026/12/avatar_8b1f0c1e.jpg';

async function served(run: (get: (path: string) => Promise<{ status: number; body: string }>) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'meeshy-kernel-parts-'));
  const app = Fastify({ logger: false });
  try {
    const store = new LocalObjectStore(root);
    for (const key of [PART, AVATAR]) await store.write(key, { body: Buffer.from('octets'), size: 6, contentType: 'application/octet-stream' });
    registerFileStreamRoute(app, noOwner as never, { uploadRoot: root, mirror: null, atRest: null });
    await app.ready();
    await run(async (path) => {
      const { statusCode, body } = await app.inject({ method: 'GET', url: `/attachments/file/${path}` });
      return { status: statusCode, body };
    });
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe('la route par chemin et les fichiers du Kernel', () => {
  it('une part répond comme un fichier absent, un fichier ordinaire reste servi', () => served(async (get) => {
    expect(await get(AVATAR)).toEqual({ status: 200, body: 'octets' });
    const absent = await get(PART.replace(/0$/, '1'));
    expect(absent.status).toBe(404);
    expect(await get(PART)).toEqual(absent);
  }));

  it('quelle que soit l’écriture de l’adresse', () => served(async (get) => {
    for (const path of [`/${PART}`, `./${PART}`, PART.replace('kernel', '%6bernel'), `2026/%2e%2e/${PART}`]) {
      const { status, body } = await get(path);
      expect([403, 404]).toContain(status);
      expect(body).not.toContain('octets');
    }
  }));
});
