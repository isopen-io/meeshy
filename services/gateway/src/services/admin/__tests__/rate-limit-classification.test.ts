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

  it.each([
    ['usage', [
      'POST/api/v1/posts-social:write:U', 'GET/api/v1/calls/:callId-calls:read:U', 'GET/api/v1/me-me:U',
      'PATCH/api/v1/me/preferences-U', 'POST/api/v1/me/game/chest/claim-U', 'GET/api/v1/link-preview-U', 'GET/api/v1/users/:userId/game/showcase-U', 'GET/api/v1/users/search-U',
    ]],
    ['identity', [
      'POST/api/v1/users/me/change-email-U', 'POST/api/v1/users/me/change-phone-U', 'POST/api/v1/users/me/contact-changes-U', 'POST/api/v1/users/me/contact-changes/:channel/resend-U',
      'POST/api/v1/users/me/resend-email-change-verification-U', 'PUT/api/v1/me/birth-date-U', 'global:1.2.3.4', 'POST/api/v1/une-route-inconnue-U', 'GET/api/v1/postscriptum-U', 'POST/ailleurs/api/v1/posts-U',
      'POST/api/v1/invitations/email-invitations:email:U', 'GET/api/v1/signal/keys/:userId-U', 'POST/api/v1/e2ee/devices/self/verifications-U',
    ]],
    ['attempt', ['POST/api/v1/users/me/verify-email-change-U', 'POST/api/v1/users/me/contact-changes/:channel/verify-U', 'POST/api/v1/me/kernel/code/trial-U', 'POST/api/v1/auth/revoke-all-sessions-U']],
  ] as const)('une limite HTTP se classe par sa route : %s', (kind, keys) => {
    expect(keys.filter((key) => counterKind('fastify-rate-limit-', key) !== kind)).toEqual([]);
  });

  it('chaque compteur d’un secret ou d’un code est un compteur d’essais', () => {
    const secrets = counters.filter((name) => /password-confirm|destroy-password|2fa|(reset|transfer)-code|reset-verify|verify-email|identity|code:verify|me:hs9:[es]$/.test(name));
    expect(secrets.length).toBeGreaterThanOrEqual(13);
    expect(secrets.filter((name) => counterKind('ratelimit:', name) !== 'attempt')).toEqual([]);
  });
});
