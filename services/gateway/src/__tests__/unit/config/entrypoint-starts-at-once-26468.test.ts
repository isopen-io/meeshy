/**
 * Le conteneur démarre la passerelle tout de suite (#26468, #26462) : `depends_on`
 * attend déjà une base en bonne santé, dix secondes de plus coupaient l'API et le
 * temps réel à chaque déploiement, puisqu'une seule passerelle tourne.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '../../../../');
const repository = path.resolve(root, '../..');
const entrypoint = readFileSync(path.join(root, 'docker-entrypoint.sh'), 'utf8');
const compose = (name: string) => readFileSync(path.join(repository, 'infrastructure/docker/compose', `docker-compose.${name}.yml`), 'utf8');

describe('docker-entrypoint.sh', () => {
  it('n’attend pas et ne sonde aucune base qui n’est pas la nôtre', () => {
    expect(entrypoint).not.toMatch(/\bsleep\b/);
    expect(entrypoint).not.toMatch(/pg_isready|postgres/i);
  });

  it('remplace le shell par le serveur, qui reçoit ainsi SIGTERM', () => {
    expect(entrypoint.trimEnd().split('\n').at(-1)).toBe('exec node dist/src/server.js');
  });

  it.each([
    ['prod', 'gateway', 'database', 'service_healthy'],
    ['staging', 'gateway-staging', 'mongo-init-staging', 'service_completed_successfully'],
  ])('%s : la passerelle n’est lancée qu’une fois la base prête', (name, service, dependency, condition) => {
    const block = compose(name).split(new RegExp(`^  ${service}:\\s*$`, 'm'))[1].split(/^  [\w-]+:\s*$/m)[0];

    expect(block.replace(/\s+/g, ' ')).toContain(`${dependency}: condition: ${condition}`);
  });
});
