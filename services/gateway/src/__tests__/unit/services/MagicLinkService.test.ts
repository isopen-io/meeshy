/**
 * MagicLinkService Unit Tests
 *
 * Comprehensive tests for magic link passwordless authentication service covering:
 * - Magic link request flow
 * - Token validation (expiry, reuse, revocation)
 * - Rate limiting
 * - Session creation
 * - Security event logging
 * - Factory function
 *
 * Run with: bun run test -- --testPathPatterns="MagicLinkService"
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// Mock jsonwebtoken
const mockJwtSign = jest.fn() as jest.Mock<any>;

jest.mock('jsonwebtoken', () => ({
  sign: (payload: any, secret: string, options: any) => mockJwtSign(payload, secret, options)
}));

// Mock SessionService
const mockInitSessionService = jest.fn() as jest.Mock<any>;
const mockCreateSession = jest.fn() as jest.Mock<any>;
const mockGenerateSessionToken = jest.fn() as jest.Mock<any>;

jest.mock('../../../services/SessionService', () => ({
  initSessionService: (prisma: any) => mockInitSessionService(prisma),
  createSession: (input: any) => mockCreateSession(input),
  generateSessionToken: () => mockGenerateSessionToken()
}));

import {
  MagicLinkService,
  createMagicLinkService,
  MagicLinkValidation
} from '../../../services/MagicLinkService';
import { RequestContext } from '../../../services/GeoIPService';

// Mock Prisma Client
const mockPrisma = {
  user: {
    findFirst: jest.fn() as jest.Mock<any>,
    update: jest.fn() as jest.Mock<any>
  },
  magicLinkToken: {
    findUnique: jest.fn() as jest.Mock<any>,
    create: jest.fn() as jest.Mock<any>,
    update: jest.fn() as jest.Mock<any>,
    updateMany: jest.fn() as jest.Mock<any>
  },
  securityEvent: {
    create: jest.fn() as jest.Mock<any>
  }
} as any;

// Mock CacheStore
const mockRedis = {
  get: jest.fn() as jest.Mock<any>,
  set: jest.fn() as jest.Mock<any>,
  del: jest.fn() as jest.Mock<any>,
  keys: jest.fn() as jest.Mock<any>,
  setnx: jest.fn() as jest.Mock<any>,
  expire: jest.fn() as jest.Mock<any>,
  publish: jest.fn() as jest.Mock<any>,
  info: jest.fn() as jest.Mock<any>,
  isAvailable: jest.fn() as jest.Mock<any>,
  close: jest.fn() as jest.Mock<any>,
  getNativeClient: jest.fn() as jest.Mock<any>,
};

// Sample test data
const mockUser = {
  id: 'user-123',
  email: 'test@example.com',
  username: 'testuser',
  firstName: 'Test',
  lastName: 'User',
  displayName: 'Test User',
  bio: 'Test bio',
  avatar: 'avatar.jpg',
  role: 'USER',
  phoneNumber: '+1234567890',
  isActive: true,
  systemLanguage: 'en',
  regionalLanguage: 'en',
  customDestinationLanguage: null,
  emailVerifiedAt: new Date(),
  phoneVerifiedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  // `twoFactorEnabledAt` est PROJETÉ par `validateMagicLink` : Prisma le rend
  // donc toujours — `null` quand le compte n'a pas de second facteur, jamais
  // absent. Il vivait ici sous une clé `userFeature` qui ne correspond à AUCUN
  // modèle du schéma (vérifié) ni à aucune clé du `select` : le champ lu par la
  // production valait `undefined`, c'est-à-dire l'état INDÉTERMINÉ que la garde
  // #4534 refuse. Un double ment aussi par ce qu'il ACCEPTE.
  twoFactorEnabledAt: null
};

const mockGeoData = {
  ip: '192.168.1.1',
  city: 'New York',
  region: 'NY',
  country: 'US',
  countryName: 'United States',
  location: 'New York, United States',
  latitude: 40.7128,
  longitude: -74.006,
  timezone: 'America/New_York'
};

const mockRequestContext: RequestContext = {
  ip: '192.168.1.1',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
  geoData: mockGeoData,
  deviceInfo: {
    type: 'desktop',
    browser: 'Chrome',
    browserVersion: '120.0',
    os: 'Windows',
    osVersion: '10',
    vendor: null,
    model: null,
    isMobile: false,
    isTablet: false,
    rawUserAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0'
  }
};

const mockMagicLinkToken = {
  id: 'token-123',
  userId: 'user-123',
  tokenHash: 'mock-hash',
  expiresAt: new Date(Date.now() + 60 * 1000), // 1 minute from now
  usedAt: null,
  isRevoked: false,
  rememberDevice: false,
  user: mockUser
};

const mockSession = {
  id: 'session-123',
  userId: 'user-123',
  deviceType: 'desktop',
  deviceVendor: null,
  deviceModel: null,
  osName: 'Windows',
  osVersion: '10',
  browserName: 'Chrome',
  browserVersion: '120.0',
  isMobile: false,
  ipAddress: '192.168.1.1',
  country: 'United States',
  city: 'New York',
  location: 'New York, United States',
  createdAt: new Date(),
  lastActivityAt: new Date(),
  isCurrentSession: true,
  isTrusted: false
};

describe('MagicLinkService', () => {
  let service: MagicLinkService;

  beforeEach(() => {
    jest.clearAllMocks();

    // Default mock implementations
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);

    mockJwtSign.mockReturnValue('mock-jwt-token');
    mockGenerateSessionToken.mockReturnValue('mock-session-token');
    mockCreateSession.mockResolvedValue(mockSession);

    mockPrisma.securityEvent.create.mockResolvedValue({ id: 'event-1' });
    mockPrisma.magicLinkToken.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.magicLinkToken.create.mockResolvedValue({ id: 'token-1' });
    mockPrisma.magicLinkToken.update.mockResolvedValue({ id: 'token-1' });
    mockPrisma.user.update.mockResolvedValue(mockUser);

    service = new MagicLinkService(
      mockPrisma,
      mockRedis as any
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================
  // validateMagicLink Tests
  // =========================================

  describe('validateMagicLink', () => {
    const validValidation: MagicLinkValidation = {
      token: 'valid-raw-token',
      requestContext: mockRequestContext, confirmed: true
    };

    describe('Token Not Found', () => {
      it('should return error when token is not found', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue(null);

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Invalid or expired link. Please request a new one.');
      });
    });

    describe('Token Already Used', () => {
      it('should return error when token has already been used', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          usedAt: new Date() // Token already used
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('This link has already been used. Please request a new one.');
      });

      it('should log security event for token reuse attempt', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          usedAt: new Date()
        });

        await service.validateMagicLink(validValidation);

        expect(mockPrisma.securityEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: mockMagicLinkToken.userId,
            eventType: 'MAGIC_LINK_REUSE_ATTEMPT',
            severity: 'MEDIUM'
          })
        });
      });
    });

    describe('Token Revoked', () => {
      it('should return error when token is revoked', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          isRevoked: true
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('This link is no longer valid. Please request a new one.');
      });
    });

    describe('Inactive User', () => {
      it('should reject a valid token when the user is deactivated', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          user: { ...mockUser, isActive: false }
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.token).toBeUndefined();
        expect(mockPrisma.magicLinkToken.update).not.toHaveBeenCalled();
        expect(mockPrisma.magicLinkToken.updateMany).not.toHaveBeenCalledWith(
          expect.objectContaining({ data: { usedAt: expect.any(Date) } })
        );
      });
    });

    describe('Token Expired', () => {
      it('should return error when token is expired', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          expiresAt: new Date(Date.now() - 1000) // Expired 1 second ago
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('This link has expired. Please request a new one.');
      });

      it('should log security event for expired token', async () => {
        const expiredToken = {
          ...mockMagicLinkToken,
          expiresAt: new Date(Date.now() - 1000)
        };
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue(expiredToken);

        await service.validateMagicLink(validValidation);

        expect(mockPrisma.securityEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: mockMagicLinkToken.userId,
            eventType: 'MAGIC_LINK_EXPIRED',
            severity: 'LOW'
          })
        });
      });
    });

    describe('Successful Validation', () => {
      beforeEach(() => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue(mockMagicLinkToken);
      });

      it('should mark token as used', async () => {
        await service.validateMagicLink(validValidation);

        // #10475 — par une écriture CONDITIONNELLE, jamais un `update` nu.
        expect(mockPrisma.magicLinkToken.updateMany).toHaveBeenCalledWith({
          where: {
            id: mockMagicLinkToken.id,
            isRevoked: false,
            OR: [{ usedAt: null }, { usedAt: { isSet: false } }]
          },
          data: { usedAt: expect.any(Date) }
        });
      });

      it('signe un JWT de la MÊME forme que les quatre autres sites — avec `role` et `sid` (#4264)', async () => {
        // Ce site signait sa propre charge à DEUX champs, depuis son propre
        // `require('jsonwebtoken')` : pas de `role`, là où connexion, 2FA,
        // inscription et renouvellement en posent un. Une divergence de forme
        // entre deux jetons du même service, invisible tant qu'aucun appelant
        // ne lisait `role` — et impossible à rattraper sans un site unique.
        await service.validateMagicLink(validValidation);

        expect(mockJwtSign).toHaveBeenCalledWith(
          {
            userId: mockUser.id,
            username: mockUser.username,
            role: mockUser.role,
            sid: mockSession.id, gen: 0
          },
          expect.any(String),
          { expiresIn: '24h' }
        );
      });

      it('crée la session AVANT de signer — sinon il n\'y a aucune session à nommer', async () => {
        // L'ORDRE est le correctif. Signer d'abord rendait le `sid`
        // structurellement impossible : la ligne `UserSession` n'existait pas
        // encore au moment de la signature. Le mode de panne change et c'est
        // voulu — `createSession` en échec ne fabrique plus de JWT du tout.
        mockCreateSession.mockRejectedValueOnce(new Error('session en panne'));

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(mockJwtSign).not.toHaveBeenCalled();
      });

      it('should create session with request context', async () => {
        await service.validateMagicLink(validValidation);

        expect(mockCreateSession).toHaveBeenCalledWith({
          userId: mockUser.id,
          token: 'mock-session-token',
          requestContext: mockRequestContext,
          loginMethod: 'magic_link'
        });
      });

      it('should update user last login info', async () => {
        await service.validateMagicLink(validValidation);

        expect(mockPrisma.user.update).toHaveBeenCalledWith({
          where: { id: mockUser.id },
          data: {
            lastActiveAt: expect.any(Date),
            lastLoginAt: expect.any(Date),
            lastLoginIp: mockRequestContext.ip,
            lastLoginLocation: mockRequestContext.geoData?.location,
            lastLoginDevice: mockRequestContext.deviceInfo?.type
          }
        });
      });

      it('should log success security event', async () => {
        await service.validateMagicLink(validValidation);

        expect(mockPrisma.securityEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            userId: mockUser.id,
            eventType: 'MAGIC_LINK_LOGIN_SUCCESS',
            severity: 'LOW'
          })
        });
      });

      it('should return user data in SocketIOUser format', async () => {
        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(true);
        expect(result.user).toMatchObject({
          id: mockUser.id,
          username: mockUser.username,
          firstName: mockUser.firstName,
          lastName: mockUser.lastName,
          email: mockUser.email,
          role: mockUser.role,
          isOnline: true,
          systemLanguage: mockUser.systemLanguage
        });
      });

      it('should return JWT token', async () => {
        const result = await service.validateMagicLink(validValidation);

        expect(result.token).toBe('mock-jwt-token');
      });

      it('should return session token', async () => {
        const result = await service.validateMagicLink(validValidation);

        expect(result.sessionToken).toBe('mock-session-token');
      });

      it('should return session data', async () => {
        const result = await service.validateMagicLink(validValidation);

        expect(result.session).toBe(mockSession);
      });

      it('should return rememberDevice from server-side storage', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          rememberDevice: true
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.rememberDevice).toBe(true);
      });

      it('should include user feature settings in response', async () => {
        const result = await service.validateMagicLink(validValidation);

        expect(result.user).toMatchObject({
          autoTranslateEnabled: true,
          twoFactorEnabledAt: null
        });
      });

      // `autoTranslateEnabled` n'a qu'un store : `UserPreferences.application`.
      // Le témoin s'écrit sur `false` — sur `true`, la valeur en dur que ce site
      // servait et la lecture rendent le même verdict, et il ne peut pas tomber.
      it('serves autoTranslateEnabled=false when the user preference says so', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          user: { ...mockUser, userPreferences: { application: { autoTranslateEnabled: false } } }
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(true);
        expect(result.user.autoTranslateEnabled).toBe(false);
      });

      it('falls back to the shared default when the user has no preferences row', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
          ...mockMagicLinkToken,
          user: { ...mockUser, userPreferences: null }
        });

        const result = await service.validateMagicLink(validValidation);

        expect(result.user.autoTranslateEnabled).toBe(true);
      });

      // Un mock Prisma rend ce qu'on lui dit quel que soit le `select` : seule
      // une assertion sur la REQUÊTE prouve que la lecture est possible en aval.
      it('projects UserPreferences.application in the token lookup so the preference can be read', async () => {
        await service.validateMagicLink(validValidation);

        expect(mockPrisma.magicLinkToken.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            include: {
              user: {
                select: expect.objectContaining({
                  userPreferences: { select: { application: true } }
                })
              }
            }
          })
        );
      });
    });

    describe('Error Handling', () => {
      it('should return error on database failure', async () => {
        mockPrisma.magicLinkToken.findUnique.mockRejectedValue(new Error('Database error'));

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('An error occurred. Please try again.');
      });

      it('should return error on session creation failure', async () => {
        mockPrisma.magicLinkToken.findUnique.mockResolvedValue(mockMagicLinkToken);
        mockCreateSession.mockRejectedValue(new Error('Session creation failed'));

        const result = await service.validateMagicLink(validValidation);

        expect(result.success).toBe(false);
        expect(result.error).toBe('An error occurred. Please try again.');
      });
    });
  });

  // =========================================
  // issueLoginTokenForUser Tests (digest re-engagement)
  // =========================================

  describe('issueLoginTokenForUser', () => {
    it('should return a raw token string for a known user', async () => {
      const token = await service.issueLoginTokenForUser('user-123');

      expect(typeof token).toBe('string');
      expect((token as string).length).toBeGreaterThan(0);
    });

    it('should NOT look up the user by email (userId already known)', async () => {
      await service.issueLoginTokenForUser('user-123');

      expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('should NOT revoke other unused tokens (interactive + digest share one pool)', async () => {
      await service.issueLoginTokenForUser('user-123');

      expect(mockPrisma.magicLinkToken.updateMany).not.toHaveBeenCalled();
    });

    it('should store a SHA-256 hash of the token (never the raw token)', async () => {
      const token = await service.issueLoginTokenForUser('user-123');

      const createCall = mockPrisma.magicLinkToken.create.mock.calls[0][0];
      expect(createCall.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(createCall.data.tokenHash).not.toBe(token);
    });

    it('should default to a 24h TTL', async () => {
      const before = Date.now();
      await service.issueLoginTokenForUser('user-123');
      const after = Date.now();

      const createCall = mockPrisma.magicLinkToken.create.mock.calls[0][0];
      const expiresAt = new Date(createCall.data.expiresAt).getTime();
      const dayMs = 24 * 60 * 60 * 1000;

      expect(expiresAt).toBeGreaterThanOrEqual(before + dayMs - 1000);
      expect(expiresAt).toBeLessThanOrEqual(after + dayMs + 1000);
    });

    it('should honor a custom ttlMinutes option', async () => {
      const before = Date.now();
      await service.issueLoginTokenForUser('user-123', { ttlMinutes: 60 });
      const after = Date.now();

      const createCall = mockPrisma.magicLinkToken.create.mock.calls[0][0];
      const expiresAt = new Date(createCall.data.expiresAt).getTime();
      const hourMs = 60 * 60 * 1000;

      expect(expiresAt).toBeGreaterThanOrEqual(before + hourMs - 1000);
      expect(expiresAt).toBeLessThanOrEqual(after + hourMs + 1000);
    });

    it('should create the token bound to the given userId', async () => {
      await service.issueLoginTokenForUser('user-123');

      expect(mockPrisma.magicLinkToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-123',
          tokenHash: expect.any(String),
          expiresAt: expect.any(Date)
        })
      });
    });

    it('should return null on database error (caller skips the link gracefully)', async () => {
      mockPrisma.magicLinkToken.create.mockRejectedValueOnce(new Error('DB down'));

      const token = await service.issueLoginTokenForUser('user-123');

      expect(token).toBeNull();
    });
  });

  // =========================================
  // Factory Function Tests
  // =========================================

  describe('createMagicLinkService', () => {
    it('should return an instance of MagicLinkService', () => {
      const instance = createMagicLinkService(
        mockPrisma,
        mockRedis as any
      );

      expect(instance).toBeInstanceOf(MagicLinkService);
    });

    it('should initialize session service with prisma', () => {
      createMagicLinkService(
        mockPrisma,
        mockRedis as any
      );

      expect(mockInitSessionService).toHaveBeenCalledWith(mockPrisma);
    });
  });
});

// =========================================
// Edge Cases and Security Tests
// =========================================

describe('MagicLinkService - Edge Cases', () => {
  let service: MagicLinkService;

  beforeEach(() => {
    jest.clearAllMocks();

    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);
    mockJwtSign.mockReturnValue('mock-jwt-token');
    mockGenerateSessionToken.mockReturnValue('mock-session-token');
    mockCreateSession.mockResolvedValue(mockSession);
    mockPrisma.securityEvent.create.mockResolvedValue({ id: 'event-1' });
    mockPrisma.magicLinkToken.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.magicLinkToken.create.mockResolvedValue({ id: 'token-1' });
    mockPrisma.user.update.mockResolvedValue(mockUser);

    service = new MagicLinkService(
      mockPrisma,
      mockRedis as any
    );
  });

  it('should handle security event logging failure gracefully', async () => {
    mockPrisma.magicLinkToken.findUnique.mockResolvedValue(mockMagicLinkToken);
    mockPrisma.securityEvent.create.mockRejectedValue(new Error('Logging failed'));

    const result = await service.validateMagicLink({
      token: 'valid-raw-token',
      requestContext: mockRequestContext, confirmed: true
    });

    expect(result.success).toBe(true);
  });

  it('should handle validation with null geo data in request context', async () => {
    mockPrisma.magicLinkToken.findUnique.mockResolvedValue(mockMagicLinkToken);

    const validationWithNullGeo: MagicLinkValidation = {
      token: 'valid-raw-token', confirmed: true,
      requestContext: {
        ip: '192.168.1.1',
        geoData: null,
        deviceInfo: null
      } as any
    };

    const result = await service.validateMagicLink(validationWithNullGeo);

    expect(result.success).toBe(true);
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: mockUser.id },
      data: expect.objectContaining({
        lastLoginLocation: null,
        lastLoginDevice: null
      })
    });
  });
});

describe('MagicLinkService - Security Tests', () => {
  let service: MagicLinkService;

  beforeEach(() => {
    jest.clearAllMocks();

    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);
    mockJwtSign.mockReturnValue('mock-jwt-token');
    mockGenerateSessionToken.mockReturnValue('mock-session-token');
    mockCreateSession.mockResolvedValue(mockSession);
    mockPrisma.securityEvent.create.mockResolvedValue({ id: 'event-1' });
    mockPrisma.magicLinkToken.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.magicLinkToken.create.mockResolvedValue({ id: 'token-1' });
    mockPrisma.user.update.mockResolvedValue(mockUser);

    service = new MagicLinkService(
      mockPrisma,
      mockRedis as any
    );
  });

  it('should prevent token reuse', async () => {
    mockPrisma.magicLinkToken.findUnique.mockResolvedValue({
      ...mockMagicLinkToken,
      usedAt: new Date() // Already used
    });

    const result = await service.validateMagicLink({
      token: 'reused-token',
      requestContext: mockRequestContext, confirmed: true
    });

    expect(result.success).toBe(false);
    expect(mockPrisma.securityEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: 'MAGIC_LINK_REUSE_ATTEMPT',
        severity: 'MEDIUM'
      })
    });
  });
});
