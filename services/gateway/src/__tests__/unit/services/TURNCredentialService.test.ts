/**
 * TURNCredentialService — unit tests
 *
 * Regression guard for the "call drops after a few minutes" bug.
 * Also covers RFC 5389 HMAC-SHA1 compliance, security guards, and
 * server parsing edge cases.
 *
 * Root cause: TURN credentials are generated ONCE at call:initiate / call:join
 * and embed an expiration timestamp (`now + credentialTTL`) inside the coturn
 * `use-auth-secret` username. coturn refuses to refresh a relay allocation once
 * that timestamp has passed, so any call whose media is relayed through TURN
 * (symmetric / carrier-grade NAT — common on cellular) loses its relay and
 * tears down at roughly `credentialTTL` seconds.
 *
 * The TTL MUST cover the maximum lifetime the server grants an active call
 * (CallCleanupService MAX_ACTIVE_MS = 2 h).
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// ---------------------------------------------------------------------------
// Mock logger before importing TURNCredentialService
// ---------------------------------------------------------------------------

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

import { TURNCredentialService } from '../../../services/TURNCredentialService';
import { CallCleanupService } from '../../../services/CallCleanupService';
import { logger } from '../../../utils/logger';
import crypto from 'crypto';
import { publishedTurnSecrets } from '../../helpers/published-turn-secrets';

type MockFn = jest.Mock<any>;
const warnMock = logger.warn as MockFn;
const errorMock = logger.error as MockFn;

// Imported (not hand-duplicated) so a future change to either service's
// constant can't silently drift out of sync and reintroduce the "call drops
// after ~10 min behind TURN" regression this suite guards against.
const MAX_ACTIVE_CALL_SECONDS = CallCleanupService.MAX_ACTIVE_MS / 1000;

const DEFAULT_INSECURE_SECRET = 'meeshy-turn-secret-CHANGE-IN-PRODUCTION';
const STRONG_SECRET = 'a9f2c3e4b5d6a7f8c9e0b1d2a3f4c5e60b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e';
const TEST_USER_ID = 'user-abc-123';

const ENV_KEYS = ['TURN_CREDENTIAL_TTL', 'TURN_SERVERS', 'TURN_SECRET', 'TURN_TLS_PORT', 'NODE_ENV'] as const;

const withEnv = <T>(overrides: Record<string, string | undefined>, run: () => T): T => {
  const saved: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
};

const buildService = (env: Record<string, string | undefined> = {}) =>
  withEnv(env, () => new TURNCredentialService());

// ---------------------------------------------------------------------------
// Production security guard
// ---------------------------------------------------------------------------

describe('TURNCredentialService — production security guard', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.clearAllMocks());

  it('throws when NODE_ENV=production and no TURN_SECRET is set', () => {
    withEnv({ NODE_ENV: 'production', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('throws when NODE_ENV=production and TURN_SECRET is the default insecure value', () => {
    withEnv({ NODE_ENV: 'production', TURN_SECRET: DEFAULT_INSECURE_SECRET }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('throws when NODE_ENV=staging and TURN_SECRET is the default insecure value', () => {
    withEnv({ NODE_ENV: 'staging', TURN_SECRET: DEFAULT_INSECURE_SECRET }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('does NOT throw in production when a strong custom TURN_SECRET is provided', () => {
    withEnv({ NODE_ENV: 'production', TURN_SECRET: STRONG_SECRET }, () => {
      expect(() => new TURNCredentialService()).not.toThrow();
    });
  });

  it('throws when NODE_ENV=production and TURN_SECRET is set but shorter than 32 characters', () => {
    withEnv({ NODE_ENV: 'production', TURN_SECRET: 'short_custom_secret' }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
      expect(() => new TURNCredentialService()).toThrow('openssl rand -hex 32');
    });
  });

  it('throws when NODE_ENV=staging and TURN_SECRET is set but shorter than 32 characters', () => {
    withEnv({ NODE_ENV: 'staging', TURN_SECRET: 'too_short_stg' }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('does NOT throw in dev even when no TURN_SECRET is set', () => {
    withEnv({ NODE_ENV: 'development', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).not.toThrow();
    });
  });

  it('does NOT throw in test environment with no TURN_SECRET', () => {
    withEnv({ NODE_ENV: 'test', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).not.toThrow();
    });
  });

  // Audit finding — the production/staging guard matched NODE_ENV with a
  // strict `===`, so a deployment env file setting "Production", "STAGING",
  // or " production" (capitalization/whitespace typo — trivially easy to
  // introduce when copying a value between shell configs) silently fell
  // through to the dev branch and armed the public committed default secret
  // in a real deployment instead of refusing to start. Normalize before
  // comparing so only the literal string differs, not the guard's behavior.
  it('throws when NODE_ENV="Production" (mixed case) and TURN_SECRET is unset', () => {
    withEnv({ NODE_ENV: 'Production', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('throws when NODE_ENV="STAGING" (uppercase) and TURN_SECRET is the default insecure value', () => {
    withEnv({ NODE_ENV: 'STAGING', TURN_SECRET: DEFAULT_INSECURE_SECRET }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('throws when NODE_ENV=" production " has surrounding whitespace and TURN_SECRET is unset', () => {
    withEnv({ NODE_ENV: ' production ', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).toThrow('[SECURITY]');
    });
  });

  it('still does NOT throw for an unrelated NODE_ENV value like "ci" even with no TURN_SECRET', () => {
    withEnv({ NODE_ENV: 'ci', TURN_SECRET: undefined }, () => {
      expect(() => new TURNCredentialService()).not.toThrow();
    });
  });
});

// ---------------------------------------------------------------------------
// The secret has ONE accepted form: the output of `openssl rand -hex 32` (#24188)
// ---------------------------------------------------------------------------
//
// Refusing known markers was a list, and lists leak: `.env.example` shipped a
// 46-character `your-turn-secret-key-here-change-in-production` that passed
// both the length floor and the CHANGE_ME rule (third audit of #24266). In
// production and staging the secret must be 64 lowercase hex characters, and
// every value the repository publishes is checked against the rule, derived
// from the tracked files.

describe('TURNCredentialService — the secret is 64 hex characters in staging and production (#24188)', () => {
  it('refuses every TURN_SECRET value the repository publishes, in staging and production', () => {
    const published = publishedTurnSecrets();
    const files = published.map((entry) => entry.file);
    expect(files).toEqual(expect.arrayContaining(['infrastructure/docker/compose/.env.staging.template', 'services/gateway/.env.example']));
    const accepted = published.filter((entry) =>
      ['staging', 'production'].some((NODE_ENV) =>
        withEnv({ NODE_ENV, TURN_SECRET: entry.value }, () => {
          try {
            new TURNCredentialService();
            return true;
          } catch {
            return false;
          }
        }),
      ),
    );
    expect(accepted.map((entry) => `${entry.file}:${entry.line}`)).toEqual([]);
  });

  it.each([
    ['the .env.example sentence', 'your-turn-secret-key-here-change-in-production'],
    ['a CHANGEME marker without separator', `CHANGEME${'0'.repeat(56)}`],
    ['the staging template marker', '***CHANGE_ME_STAGING_TURN_SECRET***'],
    ['32 hex characters', 'ab'.repeat(16)],
    ['63 hex characters', 'a'.repeat(63)],
    ['65 hex characters', 'a'.repeat(65)],
    ['64 upper-case hex characters', 'AB'.repeat(32)],
    ['64 hex characters and a trailing space', `${'ab'.repeat(32)} `],
    ['64 spaces', ' '.repeat(64)],
    ['an ampersand, which sed would rewrite in coturn', `${'ab'.repeat(31)}a&`],
  ])('refuses %s', (_name, secret) => {
    for (const NODE_ENV of ['staging', 'production']) {
      withEnv({ NODE_ENV, TURN_SECRET: secret }, () => {
        expect(() => new TURNCredentialService()).toThrow('openssl rand -hex 32');
      });
    }
  });

  it('accepts the output of openssl rand -hex 32', () => {
    withEnv({ NODE_ENV: 'production', TURN_SECRET: crypto.randomBytes(32).toString('hex') }, () => {
      expect(() => new TURNCredentialService()).not.toThrow();
    });
  });
});

// ---------------------------------------------------------------------------
// Credential TTL covers max call duration
// ---------------------------------------------------------------------------

describe('TURNCredentialService — credential TTL covers max call duration', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.clearAllMocks());

  it('defaults the credential TTL to at least the max active-call duration', () => {
    withEnv({ TURN_CREDENTIAL_TTL: undefined, NODE_ENV: 'test' }, () => {
      const service = new TURNCredentialService();
      expect(service.getStatus().credentialTTL).toBeGreaterThanOrEqual(MAX_ACTIVE_CALL_SECONDS);
    });
  });

  it('embeds an expiration timestamp that outlives a 2-hour call', () => {
    withEnv(
      { TURN_CREDENTIAL_TTL: undefined, NODE_ENV: 'test', TURN_SERVERS: 'turn.example.com:3478' },
      () => {
        const service = new TURNCredentialService();
        const nowSeconds = Math.floor(Date.now() / 1000);

        const iceServers = service.generateCredentials('user-123');
        const turnServer = iceServers.find((s) =>
          (Array.isArray(s.urls) ? s.urls.join(',') : s.urls).includes('turn:')
        );
        expect(turnServer).toBeDefined();

        const [expiryStr] = String(turnServer!.username).split(':');
        const expirationTimestamp = parseInt(expiryStr, 10);

        expect(expirationTimestamp - nowSeconds).toBeGreaterThanOrEqual(MAX_ACTIVE_CALL_SECONDS);
      }
    );
  });

  it('still honours an explicit TURN_CREDENTIAL_TTL override above the floor', () => {
    withEnv({ TURN_CREDENTIAL_TTL: '99999', NODE_ENV: 'test' }, () => {
      const service = new TURNCredentialService();
      expect(service.getStatus().credentialTTL).toBe(99999);
    });
  });

  it('clamps a below-floor TURN_CREDENTIAL_TTL to MAX_ACTIVE_MS in dev/test instead of reintroducing the 2026-06-25 incident', () => {
    withEnv({ TURN_CREDENTIAL_TTL: '600', NODE_ENV: 'test' }, () => {
      const service = new TURNCredentialService();
      expect(service.getStatus().credentialTTL).toBe(MAX_ACTIVE_CALL_SECONDS);
      expect(warnMock).toHaveBeenCalledWith(expect.stringContaining('TURN_CREDENTIAL_TTL'));
    });
  });

  // A below-floor TTL is self-correctable in the safe direction (clamping UP
  // preserves the "credentials outlive any active call" invariant), so unlike
  // a weak TURN_SECRET it must never take the whole gateway down: the
  // 2026-07-11 incident was a production crash-loop (total platform outage)
  // caused by the previous throw-on-startup guard meeting a stale prod env.
  it('clamps (does NOT throw) in production when TURN_CREDENTIAL_TTL is below MAX_ACTIVE_MS, and logs an error', () => {
    withEnv(
      { TURN_CREDENTIAL_TTL: '600', NODE_ENV: 'production', TURN_SECRET: STRONG_SECRET },
      () => {
        const service = new TURNCredentialService();
        expect(service.getStatus().credentialTTL).toBe(MAX_ACTIVE_CALL_SECONDS);
        expect(errorMock).toHaveBeenCalledWith(expect.stringContaining('TURN_CREDENTIAL_TTL'));
      }
    );
  });

  it('clamps (does NOT throw) in staging when TURN_CREDENTIAL_TTL is below MAX_ACTIVE_MS, and logs an error', () => {
    withEnv(
      { TURN_CREDENTIAL_TTL: '7199', NODE_ENV: 'staging', TURN_SECRET: STRONG_SECRET },
      () => {
        const service = new TURNCredentialService();
        expect(service.getStatus().credentialTTL).toBe(MAX_ACTIVE_CALL_SECONDS);
        expect(errorMock).toHaveBeenCalledWith(expect.stringContaining('TURN_CREDENTIAL_TTL'));
      }
    );
  });

  // Regression guard — parseInt('not-a-number', 10) is NaN, and `NaN <
  // minTTL` is `false` in JS, so the clamp-warning branch above silently
  // never fires and `Math.max(NaN, minTTL)` itself evaluates to `NaN`.
  // credentialTTL must never become NaN: every minted TURN username would
  // become "NaN:<userId>" and coturn would reject every relayed call with
  // no alert, defeating the entire floor-clamp safety net this describe
  // block exists to guard.
  it('falls back to the 86400s default (NOT NaN) when TURN_CREDENTIAL_TTL is not a valid number', () => {
    withEnv({ TURN_CREDENTIAL_TTL: 'not-a-number', NODE_ENV: 'test' }, () => {
      const service = new TURNCredentialService();
      expect(service.getStatus().credentialTTL).not.toBeNaN();
      expect(service.getStatus().credentialTTL).toBe(86400);
      expect(warnMock).toHaveBeenCalledWith(expect.stringContaining('TURN_CREDENTIAL_TTL'));
    });
  });

  it('errors (not just warns) on a non-numeric TURN_CREDENTIAL_TTL in production, and never mints a NaN credentialTTL', () => {
    withEnv(
      { TURN_CREDENTIAL_TTL: 'null', NODE_ENV: 'production', TURN_SECRET: STRONG_SECRET },
      () => {
        const service = new TURNCredentialService();
        expect(service.getStatus().credentialTTL).not.toBeNaN();
        expect(service.getStatus().credentialTTL).toBe(86400);
        expect(errorMock).toHaveBeenCalledWith(expect.stringContaining('TURN_CREDENTIAL_TTL'));
      }
    );
  });

  it('never produces a NaN-timestamped TURN username when TURN_CREDENTIAL_TTL is garbage', () => {
    withEnv(
      { TURN_CREDENTIAL_TTL: 'undefined', NODE_ENV: 'test', TURN_SERVERS: 'turn.example.com:3478' },
      () => {
        const service = new TURNCredentialService();
        const iceServers = service.generateCredentials('user-123');
        const turnServer = iceServers.find((s) =>
          (Array.isArray(s.urls) ? s.urls.join(',') : s.urls).includes('turn:')
        );
        const [expiryStr] = String(turnServer!.username).split(':');
        expect(expiryStr).not.toBe('NaN');
        expect(Number.isNaN(parseInt(expiryStr, 10))).toBe(false);
      }
    );
  });
});

// ---------------------------------------------------------------------------
// TURN server parsing
// ---------------------------------------------------------------------------

describe('TURNCredentialService — parseTURNServers', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.clearAllMocks());

  it('parses a single host:port pair', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry).toBeDefined();
    expect(turnEntry!.urls).toBe('turn:turn.example.com:3478');
  });

  it('uses default port 3478 when port is omitted', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry!.urls).toBe('turn:turn.example.com:3478');
  });

  it('parses multiple servers separated by commas', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn1.example.com:3478,turn2.example.com:5349',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntries = creds.filter(s => (s.urls as string).startsWith('turn:') && !(s.urls as string).includes('transport=tcp'));
    expect(turnEntries).toHaveLength(2);
    expect(turnEntries.map(e => e.urls)).toContain('turn:turn1.example.com:3478');
    expect(turnEntries.map(e => e.urls)).toContain('turn:turn2.example.com:5349');
  });

  it('falls back to port 3478 when port is NaN', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:abc',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry!.urls).toBe('turn:turn.example.com:3478');
    expect(warnMock).toHaveBeenCalledWith(
      expect.stringContaining('out of range'),
      expect.objectContaining({ entry: 'turn.example.com:abc' })
    );
  });

  it('falls back to port 3478 when port is 0 (out of range)', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:0',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry!.urls).toBe('turn:turn.example.com:3478');
  });

  it('falls back to port 3478 when port exceeds 65535', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:99999',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry!.urls).toBe('turn:turn.example.com:3478');
    expect(warnMock).toHaveBeenCalledWith(
      expect.stringContaining('out of range'),
      expect.objectContaining({ parsedPort: 99999 })
    );
  });

  it('skips entries with empty host and logs a warning', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: ':3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntries = creds.filter(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntries).toHaveLength(0);
    expect(warnMock).toHaveBeenCalledWith(
      expect.stringContaining('empty host'),
      expect.any(Object)
    );
  });

  it('skips empty entries from trailing commas', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478,,',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntries = creds.filter(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntries.map(e => e.urls)).toEqual(['turn:turn.example.com:3478', 'turn:turn.example.com:3478?transport=tcp']);
  });

  it('warns (not errors) and returns STUN-only when TURN_SERVERS is empty in development', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: '',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntries = creds.filter(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntries).toHaveLength(0);
    const stunEntries = creds.filter(s => (s.urls as string).startsWith('stun:'));
    expect(stunEntries.length).toBeGreaterThan(0);
    expect(warnMock).toHaveBeenCalledWith(expect.stringContaining('No TURN servers configured'));
    expect(errorMock).not.toHaveBeenCalled();
  });

  // Audit finding — a missing TURN_SERVERS in production previously only
  // logged at `warn`, so a deployment where every call fails behind a
  // symmetric/carrier-grade NAT had no signal an operator would notice via
  // the error-level alerting every environment already has. This does NOT
  // throw (unlike the TURN_SECRET guards above) — some deployments
  // intentionally run STUN-only for LAN-only testing — but production and
  // staging must surface it loudly.
  it('errors (not just warns) when TURN_SERVERS is empty in production', () => {
    const svc = buildService({
      TURN_SECRET: STRONG_SECRET,
      TURN_SERVERS: '',
      NODE_ENV: 'production',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntries = creds.filter(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntries).toHaveLength(0);
    expect(errorMock).toHaveBeenCalledWith(expect.stringContaining('No TURN servers configured'));
  });

  it('errors (not just warns) when TURN_SERVERS is empty in staging', () => {
    const svc = buildService({
      TURN_SECRET: STRONG_SECRET,
      TURN_SERVERS: '',
      NODE_ENV: 'staging',
    });
    const creds = svc.generateCredentials('user-1');
    expect(errorMock).toHaveBeenCalledWith(expect.stringContaining('No TURN servers configured'));
  });
});

// ---------------------------------------------------------------------------
// TURN over TLS (turns:) — coturn TLS infra is live (5349, see
// docs/superpowers/specs/2026-05-11-coturn-tls-via-traefik-design.md §9.3);
// this covers the previously-outstanding follow-up of emitting `turns:` URLs
// so clients behind restrictive firewalls (corporate/mobile networks that
// block plain UDP/TCP) can still reach the relay over 443-like TLS.
// ---------------------------------------------------------------------------

/**
 * Un navigateur ne tente un `turn:` sans `?transport=` qu'en UDP (#19776) :
 * derrière un réseau qui coupe l'UDP sortant (Wi-Fi d'entreprise, hôtel), le
 * relais restait injoignable hors du 5349 TLS. L'entrée TCP vit À CÔTÉ de
 * l'UDP, même hôte, même port, mêmes identifiants.
 */
describe('TURNCredentialService — TURN over TCP (#19776)', () => {
  beforeEach(() => jest.clearAllMocks());

  const urlsOf = (servers: RTCIceServer[]): string[] => servers.flatMap((server) => [server.urls].flat());

  it('sert turn:<hôte>:<port>?transport=tcp juste après l’entrée UDP de chaque relais', () => {
    const svc = buildService({ TURN_SECRET: 'test-secret', TURN_SERVERS: 'turn1.example.com:3478,turn2.example.com:3480', NODE_ENV: 'development' });
    const urls = urlsOf(svc.generateCredentials('user-1')).filter((url) => url.startsWith('turn:'));
    expect(urls).toEqual([
      'turn:turn1.example.com:3478',
      'turn:turn1.example.com:3478?transport=tcp',
      'turn:turn2.example.com:3480',
      'turn:turn2.example.com:3480?transport=tcp',
    ]);
  });

  it('signe l’entrée TCP avec les MÊMES identifiants éphémères que l’entrée UDP', () => {
    const servers = buildService({ TURN_SECRET: 'test-secret', TURN_SERVERS: 'turn.example.com:3478', NODE_ENV: 'development' }).generateCredentials('user-42');
    const udp = servers.find((server) => server.urls === 'turn:turn.example.com:3478');
    const tcp = servers.find((server) => server.urls === 'turn:turn.example.com:3478?transport=tcp');
    expect(tcp?.username).toBe(udp?.username);
    expect(tcp?.credential).toBe(udp?.credential);
  });

  it('ne sert aucune entrée TCP sans relais configuré', () => {
    const urls = urlsOf(buildService({ TURN_SECRET: 'test-secret', TURN_SERVERS: '', NODE_ENV: 'development' }).generateCredentials('user-1'));
    expect(urls.some((url) => url.includes('transport=tcp') && url.startsWith('turn:'))).toBe(false);
  });
});

describe('TURNCredentialService — TURN over TLS (turns:)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('emits a turns: entry alongside each turn: entry using the default TLS port 5349', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      TURN_TLS_PORT: undefined,
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const tlsEntry = creds.find(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntry).toBeDefined();
    expect(tlsEntry!.urls).toBe('turns:turn.example.com:5349?transport=tcp');
  });

  it('reuses the same username/credential for the turns: entry as the turn: entry', () => {
    const svc = buildService({
      TURN_SECRET: STRONG_SECRET,
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials(TEST_USER_ID);
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    const tlsEntry = creds.find(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntry!.username).toBe(turnEntry!.username);
    expect(tlsEntry!.credential).toBe(turnEntry!.credential);
  });

  it('emits one turns: entry per configured TURN host', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn1.example.com:3478,turn2.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const tlsEntries = creds.filter(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntries).toHaveLength(2);
    expect(tlsEntries.map(e => e.urls)).toContain('turns:turn1.example.com:5349?transport=tcp');
    expect(tlsEntries.map(e => e.urls)).toContain('turns:turn2.example.com:5349?transport=tcp');
  });

  it('honours a TURN_TLS_PORT override', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      TURN_TLS_PORT: '5350',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const tlsEntry = creds.find(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntry!.urls).toBe('turns:turn.example.com:5350?transport=tcp');
  });

  it('emits no turns: entries when TURN_TLS_PORT is explicitly disabled (0)', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      TURN_TLS_PORT: '0',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const tlsEntries = creds.filter(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntries).toHaveLength(0);
  });

  it('emits no turns: entries when there are no configured TURN hosts', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: '',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const tlsEntries = creds.filter(s => (s.urls as string).startsWith('turns:'));
    expect(tlsEntries).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// generateCredentials — RFC 5389 + HMAC-SHA1 compliance
// ---------------------------------------------------------------------------

describe('TURNCredentialService — generateCredentials', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns RFC 5389 username in "timestamp:userId" format', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const userId = TEST_USER_ID;
    const creds = svc.generateCredentials(userId);
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry).toBeDefined();
    const username = (turnEntry as any).username as string;
    expect(username).toMatch(/^\d+:user-abc-123$/);
  });

  it('credential is a non-empty base64 string', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(typeof (turnEntry as any).credential).toBe('string');
    expect((turnEntry as any).credential.length).toBeGreaterThan(0);
  });

  it('expiration timestamp is in the future', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      TURN_CREDENTIAL_TTL: undefined,
      NODE_ENV: 'development',
    });
    const now = Math.floor(Date.now() / 1000);
    const creds = svc.generateCredentials('user-1');
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    const [expirationStr] = ((turnEntry as any).username as string).split(':');
    const expiration = parseInt(expirationStr, 10);
    expect(expiration).toBeGreaterThan(now);
    expect(expiration).toBeLessThanOrEqual(now + 86400 + 60); // default 24h TTL + 60s slack
  });

  it('credential is valid HMAC-SHA1 of username using the configured secret', () => {
    const svc = buildService({
      TURN_SECRET: STRONG_SECRET,
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials(TEST_USER_ID);
    const turnEntry = creds.find(s => (s.urls as string).startsWith('turn:'));
    expect(turnEntry).toBeDefined();
    const username = String((turnEntry as any).username);
    const credential = String((turnEntry as any).credential);
    const expected = crypto.createHmac('sha1', STRONG_SECRET)
      .update(username)
      .digest('base64');
    expect(credential).toBe(expected);
  });

  it('different userIds produce different credentials', () => {
    const svc = buildService({
      TURN_SECRET: STRONG_SECRET,
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const ice1 = svc.generateCredentials('user-1');
    const ice2 = svc.generateCredentials('user-2');
    const turn1 = ice1.find(s => (s.urls as string).startsWith('turn:'));
    const turn2 = ice2.find(s => (s.urls as string).startsWith('turn:'));
    expect((turn1 as any).credential).not.toBe((turn2 as any).credential);
  });

  it('always includes STUN servers regardless of TURN config', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const stunEntries = creds.filter(s => (s.urls as string).startsWith('stun:'));
    expect(stunEntries.length).toBeGreaterThanOrEqual(1);
  });

  // Audit finding — the iOS client's STUN-only fallback list already mixes
  // Google + Cloudflare "for resilience against Google STUN outages", but
  // that redundancy only existed in the rarely-hit fallback path. The
  // server-issued list used on every call was Google-only.
  it('includes a non-Google STUN provider for redundancy against a single-vendor outage', () => {
    const svc = buildService({
      TURN_SECRET: 'test-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    const creds = svc.generateCredentials('user-1');
    const stunUrls = creds
      .filter(s => (s.urls as string).startsWith('stun:'))
      .map(s => s.urls as string);
    expect(stunUrls.some(url => !url.includes('l.google.com'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isConfigured
// ---------------------------------------------------------------------------

describe('TURNCredentialService — isConfigured', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns true when a custom secret and TURN servers are configured', () => {
    const svc = buildService({
      TURN_SECRET: 'my-real-secret',
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    expect(svc.isConfigured()).toBe(true);
  });

  it('returns false when using the default insecure secret', () => {
    const svc = buildService({
      TURN_SECRET: DEFAULT_INSECURE_SECRET,
      TURN_SERVERS: 'turn.example.com:3478',
      NODE_ENV: 'development',
    });
    expect(svc.isConfigured()).toBe(false);
  });

  it('returns false when no TURN servers are configured', () => {
    const svc = buildService({
      TURN_SECRET: 'my-real-secret',
      TURN_SERVERS: '',
      NODE_ENV: 'development',
    });
    expect(svc.isConfigured()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getStatus
// ---------------------------------------------------------------------------

describe('TURNCredentialService — getStatus', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reflects the number of configured TURN servers', () => {
    const svc = buildService({
      TURN_SERVERS: 'turn1.example.com:3478,turn2.example.com:3478',
      TURN_SECRET: STRONG_SECRET,
      NODE_ENV: 'development',
    });
    const status = svc.getStatus();
    expect(status.turnServersCount).toBe(2);
  });

  it('reports hasCustomSecret correctly', () => {
    const svc = buildService({ TURN_SECRET: STRONG_SECRET, NODE_ENV: 'development' });
    expect(svc.getStatus().hasCustomSecret).toBe(true);
  });

  it('reports hasCustomSecret false when using the default', () => {
    const svc = buildService({ TURN_SECRET: undefined, NODE_ENV: 'test' });
    expect(svc.getStatus().hasCustomSecret).toBe(false);
  });

  it('exposes credentialTTL in seconds', () => {
    const svc = buildService({ TURN_CREDENTIAL_TTL: undefined, NODE_ENV: 'test' });
    expect(svc.getStatus().credentialTTL).toBe(86400);
  });
});
