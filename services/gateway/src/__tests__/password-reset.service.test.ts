/**
 * Password Reset Service Unit Tests
 *
 * Run with: npm test -- password-reset.service.test.ts
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { PasswordResetService } from '../services/PasswordResetService';
import type { CacheStore } from '../services/CacheStore';
import { EmailService } from '../services/EmailService';
import { GeoIPService } from '../services/GeoIPService';
import { validatePasswordStrength } from '../utils/password-strength';
import { PASSWORD_MIN_LENGTH } from '@meeshy/shared/utils/validation';

// Mock Prisma Client
const mockPrisma = {
  user: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn()
  },
  passwordResetToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn()
  },
  passwordHistory: {
    findMany: jest.fn(),
    create: jest.fn()
  },
  userSession: {
    updateMany: jest.fn()
  },
  securityEvent: {
    create: jest.fn()
  },
  $transaction: jest.fn((callback) => callback(mockPrisma))
};

describe('PasswordResetService', () => {
  let service: PasswordResetService;
  let cache: CacheStore;
  let emailService: EmailService;
  let geoIPService: GeoIPService;

  function createMockCacheStore(): CacheStore {
    const store = new Map<string, { value: string; expiresAt: number }>();
    return {
      get: async (key) => {
        const entry = store.get(key);
        if (entry && entry.expiresAt > Date.now()) return entry.value;
        if (entry) store.delete(key);
        return null;
      },
      getStrict: async (key) => {
        const entry = store.get(key);
        return entry && entry.expiresAt > Date.now() ? entry.value : null;
      },
      getShared: async (key) => {
        const entry = store.get(key);
        return entry && entry.expiresAt > Date.now() ? entry.value : null;
      },
      set: async (key, value, ttl) => {
        store.set(key, { value, expiresAt: Date.now() + (ttl || 3600) * 1000 });
      },
      setStrict: async (key, value, ttl) => {
        store.set(key, { value, expiresAt: Date.now() + (ttl || 3600) * 1000 });
      },
      setnxStrict: async (key, value, ttl) => {
        const entry = store.get(key);
        if (entry && entry.expiresAt > Date.now()) return false;
        store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return true;
      },
      delIfStrict: async (key, value) => (store.get(key)?.value === value ? store.delete(key) : false),
      swapStrict: async (key, value, ttl) => {
        const entry = store.get(key);
        store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return entry && entry.expiresAt > Date.now() ? entry.value : null;
      },
      swapUnlessStrict: async (key, value, keep, ttl) => {
        const entry = store.get(key);
        const previous = entry && entry.expiresAt > Date.now() ? entry.value : null;
        if (previous !== null && keep.includes(previous)) return previous;
        store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return previous;
      },
      advanceStrict: async (key, from, to, ttl) => {
        const entry = store.get(key);
        if (!entry || entry.expiresAt <= Date.now() || entry.value !== from) return false;
        store.set(key, { value: to, expiresAt: Date.now() + ttl * 1000 });
        return true;
      },
      del: async (key) => { store.delete(key); },
      delStrict: async (key) => { store.delete(key); },
      keys: async (pattern) => {
        const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
        return [...store.keys()].filter(k => regex.test(k));
      },
      setnx: async (key, value, ttl) => {
        const existing = store.get(key);
        if (existing && existing.expiresAt > Date.now()) return false;
        store.set(key, { value, expiresAt: Date.now() + (ttl || 3600) * 1000 });
        return true;
      },
      expire: async () => true,
      publish: async () => 0,
      info: async () => '',
      isAvailable: () => false,
      close: async () => { store.clear(); },
      getNativeClient: () => null,
    };
  }

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();

    cache = createMockCacheStore();
    emailService = new EmailService();
    geoIPService = new GeoIPService();

    service = new PasswordResetService(
      mockPrisma as any,
      cache,
      emailService,
      geoIPService,
      'test-captcha-secret'
    );
  });

  afterEach(async () => {
    await cache.close();
  });

  describe('requestPasswordReset', () => {
    it('should return generic response for invalid CAPTCHA', async () => {
      // Mock CAPTCHA failure
      global.fetch = jest.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: false })
        })
      ) as any;

      const result = await service.requestPasswordReset({
        email: 'test@example.com',
        captchaToken: 'invalid',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(true);
      expect(result.message).toContain('If an account exists');
    });

    it('should return generic response for non-existent email', async () => {
      // Mock successful CAPTCHA
      global.fetch = jest.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true })
        })
      ) as any;

      // Mock user not found
      mockPrisma.user.findFirst.mockResolvedValue(null);

      const result = await service.requestPasswordReset({
        email: 'nonexistent@example.com',
        captchaToken: 'valid',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(true);
      expect(result.message).toContain('If an account exists');
    });

    it('should return generic response for unverified email', async () => {
      // Mock successful CAPTCHA
      global.fetch = jest.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true })
        })
      ) as any;

      // Mock user with unverified email
      mockPrisma.user.findFirst.mockResolvedValue({
        id: 'user-id',
        email: 'test@example.com',
        emailVerifiedAt: null,
        firstName: 'Test',
        lastName: 'User'
      });

      const result = await service.requestPasswordReset({
        email: 'test@example.com',
        captchaToken: 'valid',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(true);
      expect(result.message).toContain('If an account exists');
      expect(mockPrisma.securityEvent.create).toHaveBeenCalled();
    });
  });

  describe('completePasswordReset', () => {
    it('should reject weak passwords', async () => {
      const result = await service.completePasswordReset({
        token: 'valid-token',
        newPassword: 'weak',
        confirmPassword: 'weak',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Password requirements');
    });

    it('should reject mismatched passwords', async () => {
      const result = await service.completePasswordReset({
        token: 'valid-token',
        newPassword: 'StrongPassword123!',
        confirmPassword: 'DifferentPassword123!',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('do not match');
    });

    it('should reject invalid token', async () => {
      mockPrisma.passwordResetToken.findUnique.mockResolvedValue(null);

      const result = await service.completePasswordReset({
        token: 'invalid-token',
        newPassword: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid or expired');
    });

    it('should reject expired token', async () => {
      mockPrisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'token-id',
        userId: 'user-id',
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() - 1000), // Expired
        usedAt: null,
        isRevoked: false,
        user: {
          id: 'user-id',
          email: 'test@example.com',
          firstName: 'Test',
          lastName: 'User'
        }
      });

      const result = await service.completePasswordReset({
        token: 'expired-token',
        newPassword: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid or expired');
    });

    it('should reject already-used token', async () => {
      mockPrisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'token-id',
        userId: 'user-id',
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() + 1000), // Not expired
        usedAt: new Date(), // Already used
        isRevoked: false,
        user: {
          id: 'user-id',
          email: 'test@example.com',
          firstName: 'Test',
          lastName: 'User'
        }
      });

      const result = await service.completePasswordReset({
        token: 'used-token',
        newPassword: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
        ipAddress: '127.0.0.1',
        userAgent: 'Test'
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid or expired');
    });
  });

  describe('Password Validation', () => {
    it('should accept strong passwords', () => {
      const strongPasswords = [
        'MyS3cur3P@ssw0rd!',
        'C0mpl3x&Str0ng#2024',
        'R@nd0m$ecure!Pass123'
      ];

      strongPasswords.forEach(password => {
        const validation = validatePasswordStrength(password);
        expect(validation.isValid).toBe(true);
      });
    });

    it('accepts a password with no uppercase letter, as long as its zxcvbn score clears the bar (#6436)', () => {
      // NIST SP 800-63B : aucune classe de caractères n'est plus exigée —
      // seule la robustesse mesurée par zxcvbn compte.
      const validation = validatePasswordStrength('weakpassword123!');
      expect(validation.isValid).toBe(true);
    });

    it('accepts a password with no lowercase letter, as long as its zxcvbn score clears the bar (#6436)', () => {
      const validation = validatePasswordStrength('WEAKPASSWORD123!');
      expect(validation.isValid).toBe(true);
    });

    it('accepts a password with no digit, as long as its zxcvbn score clears the bar (#6436)', () => {
      const validation = validatePasswordStrength('WeakPassword!');
      expect(validation.isValid).toBe(true);
    });

    it('should reject weak passwords based on zxcvbn score', () => {
      // 'Password12345' réunit longueur et diversité de caractères, et reste
      // un motif trop devinable (score 1) pour sa tranche de longueur
      // (13 caractères ⇒ minimum 2, cf. minPasswordScoreForLength).
      const validation = validatePasswordStrength('Password12345');
      expect(validation.isValid).toBe(false);
      // Check that the password is rejected due to low strength score (uses zxcvbn)
      const scoreError = validation.errors.find((err: string) => err.includes('password strength score'));
      expect(scoreError).toBeDefined();
      expect(scoreError).toContain('minimum: 2/4');
    });

    it('should reject passwords shorter than PASSWORD_MIN_LENGTH', () => {
      const validation = validatePasswordStrength('Sh1!');
      expect(validation.isValid).toBe(false);
      expect(validation.errors).toContain(`minimum ${PASSWORD_MIN_LENGTH} characters`);
    });
  });
});
