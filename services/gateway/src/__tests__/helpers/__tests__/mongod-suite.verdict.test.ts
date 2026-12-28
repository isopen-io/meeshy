/**
 * #25158 — ce qu'on fait de l'absence de `mongod`, et l'étape de CI qui
 * l'installe. Une suite SAUTÉE est verte : sous CI, l'absence rougit.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { mongodSuiteVerdict } from '../mongod-suite';

const GATEWAY_SRC = path.join(__dirname, '../../..');
const workflow = readFileSync(path.join(GATEWAY_SRC, '../../../.github/workflows/ci.yml'), 'utf8')
  .split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

describe('le verdict', () => {
  it('tourne quand le binaire est là, saute hors CI, rougit sous CI', () => {
    expect(mongodSuiteVerdict({ onPath: true, env: { CI: 'true' } }).kind).toBe('run');
    expect(mongodSuiteVerdict({ onPath: false, env: {} })).toMatchObject({ kind: 'skip', reason: expect.stringContaining('mongod') });
    expect(mongodSuiteVerdict({ onPath: false, env: { CI: 'true', SKIP_MONGOD: 'true' } })).toMatchObject({ kind: 'fail', reason: expect.stringContaining('Install mongod (gateway)') });
  });
});

describe('la CI', () => {
  const job = workflow.slice(workflow.indexOf('\n  test:'), workflow.length);
  const step = job.split(/\n      - (?=name:|uses:)/).find((candidate) => candidate.startsWith('name: Install mongod (gateway)'));

  it('installe `mongod` là où la suite de la passerelle tourne, et vérifie qu’il démarre', () => {
    expect(step).toContain("matrix.package.path == 'services/gateway'");
    expect(step).toContain('mongod --version');
  });

  it('prend la version de MongoDB que les composes servent', () => {
    const staging = readFileSync(path.join(GATEWAY_SRC, '../../../infrastructure/docker/compose/docker-compose.staging.yml'), 'utf8');
    const [, image] = /image: \$\{DATABASE_IMAGE:-(mongo:[\d.]+)\}/.exec(staging) ?? [];
    expect(image).toBeDefined();
    expect(step).toContain(image);
  });
});

describe('la décision n’a qu’un site', () => {
  const tests = readdirSync(GATEWAY_SRC, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.test.ts'));

  it('aucune suite ne sonde `mongod` elle-même, et une au moins en a besoin', () => {
    const sources = tests.map((file) => [file, readFileSync(path.join(GATEWAY_SRC, file), 'utf8')] as const);
    const probe = new RegExp(['spawnSync', "\\(\\s*['\"`]mongod"].join(''));
    expect(sources.filter(([, source]) => probe.test(source)).map(([file]) => file)).toEqual([]);
    expect(sources.filter(([, source]) => /from\s+'[^']*mongod-suite'/.test(source) && source.includes('describeWithMongod(')).length).toBeGreaterThan(0);
  });
});
