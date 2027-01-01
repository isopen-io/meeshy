/**
 * L'INTERRUPTEUR SERVEUR de la Connaissance automatique (#14680) : éteint par
 * défaut, dans tous les environnements, et rallumé seulement par `true` exact.
 * Une seule variable, lue par un seul site ; la configuration porte le défaut,
 * pas le code.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoAcquaintanceSwitchedOn } from '../../../../services/relations/autoAcquaintanceFlag';

const ENV_KEY = 'AUTO_ACQUAINTANCE_ENABLED';

describe('autoAcquaintanceSwitchedOn — éteint par défaut, `true` exact seulement', () => {
  it('absent, vide ou `false` : éteint', () => {
    expect(autoAcquaintanceSwitchedOn({})).toBe(false);
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: '' })).toBe(false);
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: 'false' })).toBe(false);
  });

  it('`TRUE`, espaces, `1` et `yes` restent éteints : la lecture est stricte', () => {
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: 'TRUE' })).toBe(false);
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: ' true ' })).toBe(false);
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: '1' })).toBe(false);
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: 'yes' })).toBe(false);
  });

  it('seul `true` exact allume', () => {
    expect(autoAcquaintanceSwitchedOn({ [ENV_KEY]: 'true' })).toBe(true);
  });

  it('sans argument, il lit l’environnement courant', () => {
    const saved = process.env[ENV_KEY];
    process.env[ENV_KEY] = 'true';
    try {
      expect(autoAcquaintanceSwitchedOn()).toBe(true);
    } finally {
      if (saved === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = saved;
    }
  });
});

describe('#14680 — la configuration déclare le défaut éteint', () => {
  const compose = (name: string): string =>
    readFileSync(join(__dirname, '../../../../../../..', 'infrastructure/docker/compose', name), 'utf8');

  it('staging déclare AUTO_ACQUAINTANCE_ENABLED avec défaut `false`', () => {
    expect(compose('docker-compose.staging.yml')).toMatch(/- AUTO_ACQUAINTANCE_ENABLED=\$\{AUTO_ACQUAINTANCE_ENABLED:-false\}/);
  });

  it('production déclare AUTO_ACQUAINTANCE_ENABLED avec défaut `false`', () => {
    expect(compose('docker-compose.prod.yml')).toMatch(/- AUTO_ACQUAINTANCE_ENABLED=\$\{AUTO_ACQUAINTANCE_ENABLED:-false\}/);
  });
});

afterEach(() => {
  delete process.env[ENV_KEY];
});
