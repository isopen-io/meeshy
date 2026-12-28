import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **AUCUN REFUS DE LA PASSERELLE NE PERD SON STATUT** (#26657) — la garde de
 * source de `refused-reads.test.ts`. `new Error(result.error)` ne garde que la
 * phrase : la loi de rejeu (`query-retry.ts`) y voit une panne réseau, donc
 * trois essais en trois secondes, `Retry-After` ignoré, un 403 redemandé.
 * Une lecture se termine par `unwrap(await …)` (`client.ts`), le seul pont
 * entre un `ApiResult` et TanStack Query.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** Un Worker n'est pas la passerelle : son message ne porte qu'une phrase, sans statut ni délai. */
const WORKER_REPLIES = ['lib/device-translation/seal-protocol.ts', 'lib/device-translation/worker-protocol.ts'];

/** `response` est un `fetch` nu : il n'a ni enveloppe ni délai à garder. */
const LOST_REFUSALS: readonly RegExp[] = [
  /* Le refus réduit à un de ses champs, seul ou dans une phrase. */
  /new Error\(\s*(?:`[^`]*\$\{\s*)?(?!response\b)[\w.]+\.(?:error|status|code)\b/g,
  /* Une erreur levée sur un refus sans le lui remettre ENTIER ; `new ApiError(result)` ou `new MaPanne(result)` le gardent. */
  /!\s*(?!response\b)(\w+)\.ok\s*\)\s*\{?\s*(?:throw|return Promise\.reject\()\s*new \w+\((?!\s*\1\s*\))/g,
  /* La même, écrite après la sortie du succès. */
  /if\s*\(\s*(?!response\b)(\w+)\.ok\s*\)\s*return\b[^;]*;\s*throw\s+new \w+\((?!\s*\1\s*\))/g,
];

const lostRefusalsIn = (code: string): readonly number[] =>
  [...new Set(LOST_REFUSALS.flatMap((form) => [...code.matchAll(form)].map((match) => code.slice(0, match.index).split('\n').length)))];

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({ path, code: readFileSync(join(SRC, path), 'utf8') }));

describe('aucun refus de la passerelle ne perd son statut (#26657)', () => {
  test('la garde lit bien les sources', () => {
    expect(sources.length).toBeGreaterThan(1000);
  });

  test('elle reconnaît la forme perdue, sous chacune de ses écritures', () => {
    const lost = [
      'if (!result.ok) throw new Error(result.error);',
      'if (!settled.ok) {\n  throw new Error(\n    settled.error,\n  );\n}',
      'throw new Error(`lecture : ${result.error}`);',
      'return result.ok ? result.data : Promise.reject(new Error(result.error));',
      "if (!result.ok) throw new Error('indisponible');",
      "if (result.ok) return result.data;\nthrow new Error('indisponible');",
      'if (GONE.has(result.status)) return null;\nthrow new Error(`photo ${id}: ${result.status}`);',
      'if (!result.ok) throw new GifLoadError(result.code);',
      'if (!resultat.ok) throw new LectureRefusee(resultat.error, resultat.status);',
    ];
    expect(lost.filter((code) => lostRefusalsIn(code).length === 0)).toEqual([]);
    const kept = [
      'return unwrap(await loadMyStickers(deps));',
      'if (!result.ok) throw new ApiError(result);',
      'if (!result.ok) throw new CardFailure(result);',
      'if (!response.ok) throw new Error(`HTTP ${response.status}`);',
    ];
    expect(kept.filter((code) => lostRefusalsIn(code).length > 0)).toEqual([]);
  });

  test('aucune lecture ne la porte : `unwrap(await …)` garde le statut et le délai', () => {
    const offenders = sources
      .filter(({ path }) => !WORKER_REPLIES.includes(path))
      .flatMap(({ path, code }) => lostRefusalsIn(code).map((line) => `${path}:${line}`));
    expect(offenders).toEqual([]);
  });

  test('les deux dispenses servent encore', () => {
    const unused = WORKER_REPLIES.filter((path) => lostRefusalsIn(sources.find((source) => source.path === path)?.code ?? '').length === 0);
    expect(unused).toEqual([]);
  });
});
