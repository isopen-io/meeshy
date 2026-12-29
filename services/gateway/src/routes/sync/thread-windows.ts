/**
 * LES FENÊTRES DES FILS CHANGÉS, JOINTES AU RATTRAPAGE (C21, #26660, #26647).
 *
 * `GET /sync?…&conversationRow=list&windows=N` rend, pour les conversations de la
 * page, ce que `GET /conversations/:id/messages?limit=N` aurait rendu : au retour,
 * dix fils actifs coûtent une requête au lieu de onze.
 *
 * Chaque fenêtre EST la réponse de cette route : elle est jouée dans le processus,
 * avec les en-têtes de l'appelant. Contiguïté, blocages, effacements personnels,
 * vues uniques, éphémères, présence, curseur de remise et débit s'y appliquent
 * donc sans qu'aucun ne soit réécrit ici. La collection `messages` de `/sync` ne
 * le pouvait pas : elle n'est pas contiguë et n'accuse rien.
 *
 * Un fil absent de `windows` se lit par sa route, comme avant. On cesse d'en lire
 * quand la page a atteint son poids, jamais après avoir lu : une fenêtre lue a
 * fait avancer la remise, donc elle part.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { SYNC_MAX_PAGE_BYTES } from './budget';

export const MAX_WINDOW_MESSAGES = 30;
export const MAX_WINDOWS = 10;
const WINDOWS_AT_ONCE = 5;

/** Ces en-têtes décrivent CETTE requête-ci, pas l'appelant. */
const OWN_HEADERS: ReadonlySet<string> = new Set([
  'if-none-match', 'if-modified-since', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'upgrade', 'accept-encoding',
]);

export type ThreadWindow = Readonly<Record<string, unknown>> & { readonly etag: string | null };

export const threadWindowsSchema = {
  type: 'object',
  additionalProperties: true,
  description: 'With `windows=N` and `conversationRow=list`: per conversation id, the body of `GET /conversations/:id/messages?limit=N&offset=0&total=false`, plus its `etag`. A thread left out is read through that route',
} as const;

type ListedRow = Readonly<Record<string, unknown>>;

const activityOf = (row: ListedRow): number => {
  const at = row.lastMessageAt;
  return at instanceof Date ? at.getTime() : typeof at === 'string' ? Date.parse(at) || 0 : 0;
};

const inGroups = <T>(items: readonly T[], size: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, n) => items.slice(n * size, (n + 1) * size));

export async function readThreadWindows(
  fastify: FastifyInstance,
  request: FastifyRequest,
  options: { readonly rows: readonly ListedRow[]; readonly limit: number; readonly languages: string | undefined },
): Promise<Readonly<Record<string, ThreadWindow>>> {
  const log = enhancedLogger.child({ module: 'SyncThreadWindows' });
  const prefix = (request.routeOptions.url ?? '').replace(/\/sync$/, '');
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !OWN_HEADERS.has(name)));
  const query = {
    limit: String(options.limit), offset: '0', total: 'false',
    ...(options.languages === undefined ? {} : { languages: options.languages }),
  };

  const readOne = async (id: string): Promise<{ readonly id: string; readonly bytes: number; readonly window: ThreadWindow } | null> => {
    try {
      const response = await fastify.inject({
        method: 'GET', url: `${prefix}/conversations/${id}/messages`, query, headers,
        remoteAddress: request.raw.socket.remoteAddress ?? request.ip,
      });
      if (response.statusCode !== 200) return null;
      const etag = response.headers.etag;
      return { id, bytes: Buffer.byteLength(response.payload), window: { ...response.json<object>(), etag: typeof etag === 'string' ? etag : null } };
    } catch (error) {
      log.warn('thread window not joined', { conversationId: id, error });
      return null;
    }
  };

  const ids = [...options.rows]
    .sort((a, b) => activityOf(b) - activityOf(a))
    .flatMap(({ id }) => (typeof id === 'string' ? [id] : []))
    .slice(0, MAX_WINDOWS);

  const read = await inGroups(ids, WINDOWS_AT_ONCE).reduce(async (before, group) => {
    const page = await before;
    if (page.bytes >= SYNC_MAX_PAGE_BYTES) return page;
    const joined = (await Promise.all(group.map(readOne))).flatMap((window) => window ?? []);
    return { bytes: page.bytes + joined.reduce((sum, { bytes }) => sum + bytes, 0), windows: [...page.windows, ...joined] };
  }, Promise.resolve({
    bytes: Buffer.byteLength(JSON.stringify(options.rows)),
    windows: [] as readonly { readonly id: string; readonly window: ThreadWindow }[],
  }));

  return Object.fromEntries(read.windows.map(({ id, window }) => [id, window]));
}
