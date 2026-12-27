import { spawn } from 'child_process';
import Redis from 'ioredis';

export type RedisServerProcess = { readonly port: number; readonly redis: Redis; readonly stop: () => Promise<void> };

/** Un `redis-server` à soi, vide, sur un port libre au hasard. À lancer sous `describeWithRedisServer`. */
export async function startRedisServer(): Promise<RedisServerProcess> {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const child = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: 'ignore' });
  const redis = new Redis(`redis://127.0.0.1:${port}`, { retryStrategy: () => 100, maxRetriesPerRequest: null });
  redis.on('error', () => undefined);
  await redis.ping();
  return {
    port,
    redis,
    stop: async () => {
      redis.disconnect();
      const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGKILL');
      await gone;
    },
  };
}
