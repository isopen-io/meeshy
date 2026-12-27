/**
 * #11267, contre-audit C2 — UN SEAU MUET NE SUSPEND AUCUN EFFACEMENT. Le
 * client S3 n'avait aucun délai et l'effacement de la copie était attendu :
 * un MinIO en pause gardait pendantes la suppression pour tous, la vue
 * unique brûlée et la purge de compte. Le client a désormais des délais de
 * connexion et de requête et des tentatives bornées ; l'effacement d'une copie
 * est borné à quelques secondes, et le balayage rattrape ce qu'il laisse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { createServer, type AddressInfo } from 'node:net';
import { S3Client } from '@aws-sdk/client-s3';
import { s3ClientOptions } from '../mediaObjectStoreFactory';
import { eraseMirroredCopy } from '../mirroredErasure';
import { S3ObjectStore } from '../S3ObjectStore';

const CONFIG = {
  kind: 'mirror' as const,
  endpoint: 'http://media-s3-staging:9000',
  bucket: 'meeshy-media-staging',
  region: 'us-east-1',
  accessKeyId: 'gw',
  secretAccessKey: 'secret',
  forcePathStyle: true,
};

describe('s3ClientOptions — le client S3 n’attend jamais sans fin', () => {
  it('pose des délais de connexion et de requête de quelques secondes, et des tentatives bornées', () => {
    const options = s3ClientOptions(CONFIG);
    const handler = options.requestHandler as { connectionTimeout?: number; requestTimeout?: number };
    expect(handler.connectionTimeout).toBeGreaterThan(0);
    expect(handler.connectionTimeout).toBeLessThanOrEqual(3_000);
    expect(handler.requestTimeout).toBeGreaterThan(0);
    expect(handler.requestTimeout).toBeLessThanOrEqual(30_000);
    expect(options.maxAttempts).toBeGreaterThanOrEqual(1);
    expect(options.maxAttempts).toBeLessThanOrEqual(3);
  });

  it('garde le point d’accès, la région, le style de chemin et les identifiants', () => {
    expect(s3ClientOptions(CONFIG)).toMatchObject({
      endpoint: CONFIG.endpoint,
      region: CONFIG.region,
      forcePathStyle: true,
      credentials: { accessKeyId: 'gw', secretAccessKey: 'secret' },
    });
  });
});

describe('un seau qui accepte la connexion sans répondre (#26476)', () => {
  const withMuteBucket = async <T>(run: (endpoint: string) => Promise<T>): Promise<T> => {
    const sockets = new Set<{ destroy(): void }>();
    const server = createServer((socket) => { sockets.add(socket.on('error', () => undefined)); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolve) => { server.close(resolve); });
    }
  };

  it('fait ÉCHOUER la lecture au bout du délai, au lieu de la laisser pendante', async () => {
    const outcome = await withMuteBucket(async (endpoint) => {
      const options = s3ClientOptions({ ...CONFIG, endpoint });
      const client = new S3Client({ ...options, requestHandler: { ...(options.requestHandler as object), requestTimeout: 100 } });
      const pending = new Promise<string>((resolve) => { setTimeout(() => resolve('pendante'), 2_000).unref(); });
      const answer = new S3ObjectStore({ client, bucket: CONFIG.bucket }).head('2026/10/a.jpg').then(() => 'rendue', (error: Error) => error.name);
      return Promise.race([answer, pending]).finally(() => client.destroy());
    });

    expect(outcome).toBe('TimeoutError');
  });

  it('laisse à un dépôt le temps de sa taille : le délai couvre l’envoi du corps', async () => {
    const timeouts: Array<number | undefined> = [];
    const client = { send: async (_command: unknown, options?: { requestTimeout?: number }) => { timeouts.push(options?.requestTimeout); return {}; } };
    const store = new S3ObjectStore({ client, bucket: CONFIG.bucket });
    const megabyte = 1024 * 1024;
    for (const size of [1, 100 * megabyte, 1024 * megabyte]) await store.write('2026/10/a.mp4', { body: Buffer.from('x'), size });

    const usual = (s3ClientOptions(CONFIG).requestHandler as { requestTimeout: number }).requestTimeout;
    const [small, medium, large] = timeouts as [number, number, number];
    expect(small).toBeGreaterThan(usual);
    expect(medium).toBeGreaterThanOrEqual(small + 100_000);
    expect(large).toBeGreaterThanOrEqual(small + 1_024_000);
  });
});

describe('eraseMirroredCopy — borné, jamais bloquant', () => {
  it('un seau qui ne répond pas rend la main au bout du délai', async () => {
    const silent = { remove: () => new Promise<void>(() => undefined) };
    const started = Date.now();
    await eraseMirroredCopy('/srv/uploads/2026/10/a.jpg', '/srv/uploads', silent, { timeoutMs: 50 });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('un seau qui répond efface, dans le délai', async () => {
    const removed: string[] = [];
    await eraseMirroredCopy('/srv/uploads/2026/10/a.jpg', '/srv/uploads', { remove: async (key: string) => { removed.push(key); } }, { timeoutMs: 1_000 });
    expect(removed).toEqual(['2026/10/a.jpg']);
  });
});
