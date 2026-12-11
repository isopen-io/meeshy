/**
 * #23292 — les budgets d'abus en Redis savent qu'ils ont été évincés, à une
 * condition : que la politique d'éviction épargne les clés SANS durée de vie.
 *
 * `utils/identity-lookup-budget.ts` inscrit chaque fenêtre ouverte dans un
 * témoin sans durée de vie ; un ensemble absent dont le témoin dit la fenêtre
 * vivante a été évincé, et la route refuse au lieu de repartir à zéro. Sous
 * `volatile-*` (la production) ou `noeviction` (le défaut, sans `maxmemory`),
 * le témoin survit. Sous `allkeys-*`, il s'évince comme le reste et la
 * détection devient muette. Ce témoin interdit donc `allkeys-*` dans toute la
 * configuration de `infrastructure/` (composes, confs supervisor, scripts),
 * sans rien dire des serveurs, dont le compose diverge du dépôt : là, c'est
 * `redis-cli CONFIG GET maxmemory-policy` qui fait foi.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';

const INFRA_DIR = resolve(__dirname, '../../../../../infrastructure');
const COMPOSE_DIR = join(INFRA_DIR, 'docker/compose');

const configFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    if (statSync(path).isDirectory()) return configFiles(path);
    return /\.(ya?ml|conf|sh|env|template)$/.test(name) || name.startsWith('Dockerfile') ? [path] : [];
  });

const redisPolicies = (text: string): readonly string[] =>
  [...text.matchAll(/--maxmemory-policy\s+([a-z-]+)/g)].map((match) => match[1]);

describe('#23292 — aucune politique Redis du dépôt n’évince les clés sans durée de vie', () => {
  const composes = readdirSync(COMPOSE_DIR).filter((name) => /^docker-compose.*\.ya?ml$/.test(name));
  const files = configFiles(INFRA_DIR);

  it('balaie bien les composes, dont la production qui borne la mémoire', () => {
    expect(composes).toEqual(expect.arrayContaining(['docker-compose.prod.yml', 'docker-compose.staging.yml']));
    expect(redisPolicies(readFileSync(join(COMPOSE_DIR, 'docker-compose.prod.yml'), 'utf8')).length).toBeGreaterThan(0);
  });

  it('chaque politique déclarée est volatile-* ou noeviction', () => {
    expect(files.map((file) => relative(INFRA_DIR, file))).toEqual(expect.arrayContaining(['docker/compose/docker-compose.prod.yml', 'docker/supervisor/redis.conf']));
    const offending = files.flatMap((file) =>
      redisPolicies(readFileSync(file, 'utf8'))
        .filter((policy) => !(policy.startsWith('volatile-') || policy === 'noeviction'))
        .map((policy) => `${relative(INFRA_DIR, file)}: ${policy}`)
    );
    expect(offending).toEqual([]);
  });

  it('la règle rougit sur allkeys-lru', () => {
    expect(redisPolicies('redis-server --maxmemory 2gb --maxmemory-policy allkeys-lru')).toEqual(['allkeys-lru']);
  });
});
