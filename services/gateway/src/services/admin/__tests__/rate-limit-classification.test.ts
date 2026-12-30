/**
 * Chaque compteur du code est CLASSÉ (#26844). Un compteur nouveau, absent de la table, resterait gardé par la
 * remise à zéro (il se lit comme un essai) ; ce relevé le fait voir le jour où il s’écrit.
 *
 * @jest-environment node
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from '@jest/globals';
import { counterKind, isClassified } from '../rate-limit-classification';

const SRC = join(__dirname, '../../..');

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.ts') && !path.includes('__tests__') && !path.endsWith('.test.ts'))
  .map((path) => readFileSync(join(SRC, path), 'utf8'));

const COUNTER_SITES = [
  /keyPrefix:\s*['"`]([a-z0-9][^'"`]*)['"`]/g,
  /[rR]elationLimiter\([^,()]+,\s*['"`]([^'"`]+)['"`]/g,
  /['"`]ratelimit:([a-z][^'"`]*:[^'"`]*)['"`]/g,
] as const;

const EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
  'auth:phone-code:${scope}': ['auth:phone-code:send:ip', 'auth:phone-code:send:phone', 'auth:phone-code:verify:ip', 'auth:phone-code:verify:phone'],
  'phone-reset:${action}:${seconds}:${subject}': ['phone-reset:identity:3600:account', 'phone-reset:sms:3600:account'],
};

/** Les compteurs dont le nom vient d’une constante, que le relevé ne lit pas. */
const NAMED_ELSEWHERE = ['notif:pair:mention', 'notif:pair:reaction'];

const counters = [...new Set(sources.flatMap((source) => COUNTER_SITES.flatMap((site) => [...source.matchAll(site)].map(([, name]) => name ?? ''))))]
  .flatMap((name) => EXPANSIONS[name] ?? [name])
  .concat(NAMED_ELSEWHERE)
  .sort();

describe('le relevé des compteurs', () => {
  it('voit un corpus substantiel', () => {
    expect(counters.length).toBeGreaterThan(100);
    expect(counters).toEqual(expect.arrayContaining(['kernel:destroy-password', 'auth:password-confirm', 'bring:send:u', 'socket:message:send']));
  });

  it('chacun est classé', () => {
    expect(counters.filter((name) => !isClassified(name))).toEqual([]);
  });

  it('chaque compteur d’un secret ou d’un code est un compteur d’essais', () => {
    const secrets = counters.filter((name) => /password-confirm|destroy-password|2fa|(reset|transfer)-code|reset-verify|verify-email|identity|code:verify|me:hs9:[es]$/.test(name));
    expect(secrets.length).toBeGreaterThanOrEqual(13);
    expect(secrets.filter((name) => counterKind('ratelimit:', name) !== 'attempt')).toEqual([]);
  });
});
