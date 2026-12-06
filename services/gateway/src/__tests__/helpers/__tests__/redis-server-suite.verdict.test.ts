/**
 * #21126 — le verdict à TROIS états de `redis-server`.
 *
 * Ce que ces témoins gardent n'est pas « le binaire est-il là ? » mais **« que
 * fait-on de son absence ? »**. Les deux réponses se ressemblent et
 * s'arbitrent à l'opposé : hors CI, sauter est honnête ; en CI, sauter affirme
 * une couverture qui n'existe pas, et la propriété sautée est une propriété de
 * SÉCURITÉ (#21081, #16800).
 *
 * Le témoin qui compte est donc celui de la TROISIÈME ligne — absent ET
 * demandé. Les deux premières passeraient aussi sur le code d'avant le lot.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import {
  ciDemandsRedisServer,
  redisServerSuiteVerdict,
  type RedisServerSuiteVerdict,
} from '../redis-server-suite';

const verdict = (onPath: boolean, env: Readonly<Record<string, string | undefined>>): RedisServerSuiteVerdict =>
  redisServerSuiteVerdict({ onPath, env });

describe('redisServerSuiteVerdict — l’absence d’un binaire promis est un ROUGE', () => {
  it('tourne dès que le binaire est là, que la CI le demande ou non', () => {
    expect(verdict(true, {}).kind).toBe('run');
    expect(verdict(true, { CI: 'true' }).kind).toBe('run');
  });

  it('saute hors CI, en le disant', () => {
    const v = verdict(false, {});
    expect(v.kind).toBe('skip');
    expect(v.kind === 'skip' ? v.reason : '').toContain('redis-server');
  });

  it('ÉCHOUE quand la CI tourne, et nomme l’étape qui installe le binaire', () => {
    const v = verdict(false, { CI: 'true' });
    expect(v.kind).toBe('fail');
    const reason = v.kind === 'fail' ? v.reason : '';
    expect(reason).toContain('redis-server');
    expect(reason).toContain('.github/workflows/ci.yml');
  });

  it('n’offre aucune échappatoire : aucune autre variable ne rend le saut acceptable sous CI', () => {
    const escapes = [
      'MEESHY_REDIS_OPTIONAL',
      'SKIP_REDIS',
      'REDIS_SERVER_OPTIONAL',
      'MEESHY_REQUIRE_REDIS',
      'REDIS_URL',
    ];
    for (const key of escapes) {
      expect(verdict(false, { CI: 'true', [key]: 'true' }).kind).toBe('fail');
      expect(verdict(false, { CI: 'true', [key]: 'false' }).kind).toBe('fail');
    }
  });

  it('ne lit « la CI tourne » que sur une valeur qui l’AFFIRME', () => {
    for (const raw of ['true', '1', 'TRUE', 'yes']) {
      expect(ciDemandsRedisServer({ CI: raw })).toBe(true);
    }
    for (const raw of ['', '  ', 'false', 'FALSE', '0']) {
      expect(ciDemandsRedisServer({ CI: raw })).toBe(false);
    }
    expect(ciDemandsRedisServer({})).toBe(false);
  });
});
