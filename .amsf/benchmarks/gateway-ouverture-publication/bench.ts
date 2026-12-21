/**
 * Banc de `PostService.getPostById` (#21499) — l'ouverture d'une publication.
 *
 * Sans MongoDB dans le conteneur, la base est un double dont CHAQUE appel
 * coûte un aller-retour fixe (`RTT_MS`) : le banc mesure donc la latence que
 * la FORME des lectures impose (combien d'allers-retours en série), pas le coût
 * d'un plan de requête. Le compte des lectures par modèle est exact.
 *
 *   bun .amsf/benchmarks/gateway-ouverture-publication/bench.ts
 *   RTT_MS=2 RUNS=400 bun .amsf/benchmarks/gateway-ouverture-publication/bench.ts
 */
import { PostService } from '../../../services/gateway/src/services/PostService';

const RTT_MS = Number(process.env.RTT_MS ?? 2);
const RUNS = Number(process.env.RUNS ?? 300);
const WARMUP = 30;

const VIEWER = '65f000000000000000000001';
const AUTHOR = '65f000000000000000000002';
const POST = {
  id: '65f0000000000000000000aa', authorId: AUTHOR, type: 'POST', visibility: 'PUBLIC',
  isQuote: false, repostOfId: null, originalRepostOfId: null, repostOf: null,
  expiresAt: null, postMentions: [],
};

const answer = (model: string, method: string): unknown => {
  if (model === 'post' && method === 'findFirst') return POST;
  if (model === 'user' && method === 'findUnique') return { blockedUserIds: [] };
  if (method === 'count') return 0;
  if (method.startsWith('findMany')) return [];
  return null;
};

const calls = new Map<string, number>();
const prisma = new Proxy({}, {
  get: (_t, model: string) => new Proxy({}, {
    get: (_m, method: string) => async () => {
      const key = `${model}.${method}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      await new Promise((r) => setTimeout(r, RTT_MS));
      return answer(model, method);
    },
  }),
}) as never;

const service = new PostService(prisma);
const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)];

for (let i = 0; i < WARMUP; i++) await service.getPostById(POST.id, VIEWER);
calls.clear();
const samples: number[] = [];
for (let i = 0; i < RUNS; i++) {
  const t0 = performance.now();
  const out = await service.getPostById(POST.id, VIEWER);
  samples.push(performance.now() - t0);
  if (!out) throw new Error('la publication visible doit s\'ouvrir');
}
samples.sort((a, b) => a - b);
const perOpen = [...calls].sort().map(([k, n]) => `${k}=${n / RUNS}`).join(' ');
console.log(JSON.stringify({
  rttMs: RTT_MS, runs: RUNS,
  p50: +pct(samples, 50).toFixed(2), p95: +pct(samples, 95).toFixed(2), p99: +pct(samples, 99).toFixed(2),
  serialRoundTrips: +(pct(samples, 50) / RTT_MS).toFixed(2),
  readsPerOpen: [...calls.values()].reduce((a, b) => a + b, 0) / RUNS,
}));
console.log(perOpen);
