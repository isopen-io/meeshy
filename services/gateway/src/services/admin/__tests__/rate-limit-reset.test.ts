/**
 * La remise à zéro des limites de débit (#24173) : un seul site, qui parcourt Redis par
 * `SCAN` (jamais `KEYS`) sur les DEUX espaces de noms des limiteurs — `ratelimit:` (le
 * limiteur maison et les services d'authentification) et `fastify-rate-limit-`
 * (`@fastify/rate-limit`, global et par route) — et ne touche RIEN d'autre.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  RATE_LIMIT_NAMESPACES,
  RATE_LIMIT_SCAN_COUNT,
  keyConcernsSubject,
  resetRateLimits,
  type RateLimitKeyStore,
} from '../rate-limit-reset';

const USER_ID = '507f1f77bcf86cd799439011';
const OTHER_ID = '507f1f77bcf86cd799439022';
const ACTOR_ID = '507f1f77bcf86cd799439033';

type ScanCall = { readonly cursor: string; readonly pattern: string; readonly count: number };

/** Un Redis en mémoire qui pagine son `SCAN` par tranches, et compte ce qu'on lui demande. */
function memoryStore(keys: readonly string[], { pageSize = 3 }: { readonly pageSize?: number } = {}) {
  const live = new Set(keys);
  const scans: ScanCall[] = [];
  const unlinked: string[][] = [];
  const store: RateLimitKeyStore = {
    scan: async ({ cursor, pattern, count }) => {
      scans.push({ cursor, pattern, count });
      const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;
      const all = [...keys].sort();
      const start = Number(cursor);
      const page = all.slice(start, start + pageSize).filter((key) => live.has(key) && key.startsWith(prefix));
      const next = start + pageSize >= all.length ? '0' : String(start + pageSize);
      return { cursor: next, keys: page };
    },
    unlink: async (batch) => {
      unlinked.push([...batch]);
      return batch.filter((key) => live.delete(key)).length;
    },
  };
  return { store, live, scans, unlinked };
}

const FOREIGN = [
  'session:abc',
  `user:${USER_ID}`,
  `cache:ratelimit:${USER_ID}`,
  'notif:email:throttle:security:1',
  'status:throttle:x',
];

describe('resetRateLimits — tout', () => {
  it('efface chaque clé des deux espaces de noms, compte par famille, et ne touche rien d’autre', async () => {
    const { store, live } = memoryStore([
      'ratelimit:auth:login:ip:1.2.3.4:jea',
      'ratelimit:auth:login:ip:5.6.7.8:bob',
      `ratelimit:bring:day:${USER_ID}`,
      'ratelimit:magic-link:email:a@b.c',
      'fastify-rate-limit-global:1.2.3.4',
      `fastify-rate-limit-POST/api/v1/posts-social:write:${USER_ID}`,
      ...FOREIGN,
    ]);
    const report = await resetRateLimits({ store, scope: { kind: 'all' } });
    expect(report).toEqual({
      deleted: 6,
      families: { auth: 2, bring: 1, 'magic-link': 1, http: 2 },
      truncated: false,
    });
    expect([...live].sort()).toEqual([...FOREIGN].sort());
  });

  it('parcourt par SCAN sur les deux préfixes, avec un COUNT borné', async () => {
    const { store, scans } = memoryStore(['ratelimit:a:1', 'fastify-rate-limit-global:x']);
    await resetRateLimits({ store, scope: { kind: 'all' } });
    expect(new Set(scans.map((call) => call.pattern))).toEqual(new Set(['ratelimit:*', 'fastify-rate-limit-*']));
    expect(scans.every((call) => call.count === RATE_LIMIT_SCAN_COUNT)).toBe(true);
  });

  it('s’arrête au plafond de tours et le DIT, au lieu de parcourir sans fin', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `ratelimit:auth:global:ip:10.0.0.${i}`);
    const { store, scans } = memoryStore(many, { pageSize: 2 });
    const report = await resetRateLimits({ store, scope: { kind: 'all' }, maxRounds: 4 });
    expect(report.truncated).toBe(true);
    expect(scans.length).toBeLessThanOrEqual(4 * RATE_LIMIT_NAMESPACES.length);
  });

  it('ne recompte pas une clé que SCAN rend deux fois', async () => {
    const keys = ['ratelimit:auth:login:ip:1.1.1.1:abc'];
    const { store, live } = memoryStore(keys);
    const twice: RateLimitKeyStore = {
      scan: async (call) => {
        const page = await store.scan(call);
        return { cursor: page.cursor, keys: [...page.keys, ...page.keys] };
      },
      unlink: store.unlink,
    };
    const report = await resetRateLimits({ store: twice, scope: { kind: 'all' } });
    expect(report.deleted).toBe(1);
    expect(report.families).toEqual({ auth: 1 });
    expect(live.size).toBe(0);
  });

  it('ne compte que ce que Redis a réellement effacé', async () => {
    const { store } = memoryStore(['ratelimit:auth:login:ip:1.1.1.1:abc']);
    const expired: RateLimitKeyStore = { scan: store.scan, unlink: async () => 0 };
    const report = await resetRateLimits({ store: expired, scope: { kind: 'all' } });
    expect(report).toEqual({ deleted: 0, families: {}, truncated: false });
  });
});

describe('resetRateLimits — un utilisateur', () => {
  const subject = { userId: USER_ID, email: 'Jean@Meeshy.me', phoneNumber: '+33612345678' };
  const actor = { userId: ACTOR_ID, email: 'admin@meeshy.me', phoneNumber: '+33699999999' };

  it('efface les clés qui portent son id, son e-mail ou son téléphone, et celles-là seulement', async () => {
    const mine = [
      `ratelimit:bring:day:${USER_ID}`,
      `ratelimit:notifications:user:${USER_ID}`,
      `ratelimit:socket:message:send:${USER_ID}`,
      `ratelimit:e2ee:keys:${USER_ID}:${OTHER_ID}`,
      'ratelimit:password-reset:email:jean@meeshy.me',
      'ratelimit:auth:password-reset-daily:email:jean@meeshy.me',
      'ratelimit:account-from-email:email:jean@meeshy.me:2',
      'ratelimit:phone-reset:lookup:+33612345678',
      `fastify-rate-limit-POST/api/v1/posts-social:write:${USER_ID}`,
    ];
    const theirs = [
      `ratelimit:bring:day:${OTHER_ID}`,
      'ratelimit:password-reset:email:jeanne@meeshy.me',
      'ratelimit:account-from-email:email:jeanne@meeshy.me:2',
      'ratelimit:auth:login:ip:1.2.3.4:jea',
      'fastify-rate-limit-global:1.2.3.4',
      'ratelimit:directory:username:jean',
    ];
    const { store, live } = memoryStore([...mine, ...theirs, ...FOREIGN]);
    const report = await resetRateLimits({ store, scope: { kind: 'user', subject, actor } });
    expect(report.deleted).toBe(mine.length);
    expect([...live].sort()).toEqual([...theirs, ...FOREIGN].sort());
  });

  it('n’atteint les clés indexées par adresse que si l’adresse est donnée', async () => {
    const keys = ['ratelimit:auth:login:ip:1.2.3.4:jea', 'fastify-rate-limit-global:1.2.3.4', 'ratelimit:auth:global:ip:1.2.3.40'];
    const without = memoryStore(keys);
    expect((await resetRateLimits({ store: without.store, scope: { kind: 'user', subject, actor } })).deleted).toBe(0);
    const withIp = memoryStore(keys);
    const report = await resetRateLimits({ store: withIp.store, scope: { kind: 'user', subject: { ...subject, ip: '1.2.3.4' }, actor } });
    expect(report).toEqual({ deleted: 2, families: { auth: 1, http: 1 }, truncated: false });
    expect([...withIp.live]).toEqual(['ratelimit:auth:global:ip:1.2.3.40']);
  });
});

describe('keyConcernsSubject', () => {
  it('reconnaît un identifiant entre séparateurs, jamais comme fragment', () => {
    expect(keyConcernsSubject(`bring:day:${USER_ID}`, { userId: USER_ID })).toBe(true);
    expect(keyConcernsSubject(`bring:day:${USER_ID}0`, { userId: USER_ID })).toBe(false);
    expect(keyConcernsSubject('ip:::ffff:1.2.3.4:abc', { userId: USER_ID, ip: '::ffff:1.2.3.4' })).toBe(true);
  });

});

describe('resetRateLimits — rien d’autre ne tombe (audit #24173)', () => {
  it('chaque espace de noms a son propre budget de tours : le second est parcouru même si le premier sature', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `ratelimit:auth:login:ip:1.1.1.${i}:abc`);
    const { store, live } = memoryStore([...many, 'fastify-rate-limit-global:1.2.3.4'], { pageSize: 1 });

    const report = await resetRateLimits({ store, scope: { kind: 'all' }, maxRounds: 3 });

    expect(live.has('fastify-rate-limit-global:1.2.3.4')).toBe(false);
    expect(report.truncated).toBe(true);
  });
});

describe('resetRateLimits — ce qui prouve l’identité de l’acteur reste (#26844)', () => {
  const actor = { userId: ACTOR_ID, email: 'admin@meeshy.me', phoneNumber: '+33699999999', ip: '9.9.9.9' };
  const guarded = [
    `ratelimit:kernel:destroy-password:user:${ACTOR_ID}`,
    `ratelimit:auth:password-confirm:user:${ACTOR_ID}`,
    'ratelimit:password-reset:email:admin@meeshy.me',
    'ratelimit:auth:phone-code:verify:phone:+33699999999',
    `ratelimit:un-compteur-inconnu:${ACTOR_ID}`,
    `fastify-rate-limit-POST/api/v1/users/me/verify-phone-change-${ACTOR_ID}`,
  ];

  it('sur son propre compte, seul l’usage ordinaire repart', async () => {
    const identity = [`fastify-rate-limit-POST/api/v1/users/me/change-phone-${ACTOR_ID}`, 'fastify-rate-limit-global:9.9.9.9'];
    const { store, live } = memoryStore([...guarded, ...identity, `ratelimit:bring:day:${ACTOR_ID}`, `fastify-rate-limit-POST/api/v1/posts-social:write:${ACTOR_ID}`]);
    const report = await resetRateLimits({ store, scope: { kind: 'user', subject: actor, actor } });
    expect(report).toEqual({ deleted: 2, families: { bring: 1, http: 1 }, truncated: false });
    expect([...live].sort()).toEqual([...guarded, ...identity].sort());
  });

  it('une adresse seule ne remet à zéro aucun essai', async () => {
    const attempts = ['ratelimit:auth:reset-verify:ip:ip:1.2.3.4', 'ratelimit:auth:phone-code:verify:ip:ip:1.2.3.4'];
    const { store, live } = memoryStore([...attempts, 'ratelimit:auth:login:ip:1.2.3.4:empreinte']);
    await resetRateLimits({ store, scope: { kind: 'user', subject: { userId: USER_ID, ip: '1.2.3.4' }, actor } });
    expect([...live].sort()).toEqual([...attempts].sort());
  });

  it('le compte visé partageât-il un identifiant avec l’acteur, ses clés d’identité restent', async () => {
    const { store, live } = memoryStore([...guarded, `ratelimit:auth:password-confirm:user:${USER_ID}`]);
    const subject = { userId: USER_ID, email: 'admin@meeshy.me', phoneNumber: '+33699999999' };
    await resetRateLimits({ store, scope: { kind: 'user', subject, actor } });
    expect([...live].sort()).toEqual([...guarded].sort());
  });
});

describe('resetRateLimits — la remise à zéro générale garde les essais de chaque compte (#26844)', () => {
  it.each([
    `ratelimit:kernel:destroy-password:user:${USER_ID}`,
    'ratelimit:auth:phone-code:verify:phone:+33612345678',
    `ratelimit:phone-reset:identity:3600:account:${USER_ID}`,
    `fastify-rate-limit-POST/api/v1/users/me/verify-phone-change-${USER_ID}`,
    `fastify-rate-limit-POST/api/v1/users/me/verify-email-change-${USER_ID}`,
    `fastify-rate-limit-POST/api/v1/me/kernel/code/trial-kernel:code-change:${USER_ID}`,
    'ratelimit:me:hs9:e:une-empreinte',
    'ratelimit:me:un-reglage-inconnu:une-empreinte',
    `ratelimit:un-compteur-inconnu:${USER_ID}`,
  ])('garde %s', async (key) => {
    const { store, live } = memoryStore([key]);
    expect((await resetRateLimits({ store, scope: { kind: 'all' } })).deleted).toBe(0);
    expect(live.has(key)).toBe(true);
  });
});
