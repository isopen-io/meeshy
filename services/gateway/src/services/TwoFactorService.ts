/**
 * TwoFactorService - Service complet pour l'authentification à deux facteurs (2FA)
 *
 * Fonctionnalités:
 * - Configuration du 2FA (génération secret + QR code)
 * - Activation du 2FA (vérification du premier code)
 * - Désactivation du 2FA (avec mot de passe)
 * - Vérification des codes TOTP
 * - Génération et utilisation des codes de secours
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import crypto from 'crypto';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { verifyPassword } from '../utils/password-hash.js';
import { getCacheStore } from './CacheStore';
import {
  hashBackupCode,
  isBackupCodeOf,
  takeSecondFactor,
  withSecondFactor,
  type SecondFactorStores,
} from './auth/second-factor';
import { totpSecretToStore } from './auth/totp-secret';
import { EngagementService } from './engagement/EngagementService';

const logger = enhancedLogger.child({ module: 'TwoFactorService' });

// Constants
const APP_NAME = 'Meeshy';
const BACKUP_CODE_COUNT = 10;
const BACKUP_CODE_LENGTH = 8;

export interface TwoFactorSetupResult {
  success: boolean;
  secret?: string; // Base32 encoded (for manual entry)
  qrCodeDataUrl?: string; // Data URL for QR code image
  otpauthUrl?: string; // otpauth:// URL for authenticator apps
  error?: string;
}

export interface TwoFactorEnableResult {
  success: boolean;
  backupCodes?: string[]; // Plain text backup codes (shown only once)
  error?: string;
}

export interface TwoFactorVerifyResult {
  success: boolean;
  error?: string;
  usedBackupCode?: boolean;
}

export interface TwoFactorStatusResult {
  enabled: boolean;
  enabledAt: Date | null;
  hasBackupCodes: boolean;
  backupCodesCount: number;
}

export interface TwoFactorDisableResult {
  success: boolean;
  error?: string;
}

export interface BackupCodesResult {
  success: boolean;
  backupCodes?: string[];
  error?: string;
}

export class TwoFactorService {
  constructor(
    private prisma: PrismaClient,
    /** Le moteur d'engagement — un double en test ; absent ⇒ celui de `prisma`, créé au premier crédit. */
    private engagement?: Pick<EngagementService, 'recordActivity'>,
  ) {}

  /**
   * `profile.two_factor` (#8959) — le geste de l'utilisateur qui arme son
   * second facteur, une fois par compte. L'activation par l'administration
   * (`user-management.service`) ne passe pas par ici et ne crédite rien.
   */
  private creditTwoFactor(userId: string): void {
    try {
      this.engagement ??= new EngagementService(this.prisma);
      this.engagement
        .recordActivity(userId, 'profile.two_factor')
        .catch((error: unknown) => logger.warn('engagement profile.two_factor non crédité', { error }));
    } catch (error) {
      logger.warn('engagement profile.two_factor non crédité', { error });
    }
  }

  private factors(): SecondFactorStores {
    return { prisma: this.prisma, store: getCacheStore() };
  }

  /** Le compte dont le second facteur est armé, ou pourquoi il ne l'est pas. */
  private async armedAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, twoFactorSecret: true, twoFactorBackupCodes: true, twoFactorEnabledAt: true }
    });
    if (!user) return { armed: false, error: 'Utilisateur non trouvé' } as const;
    if (!user.twoFactorEnabledAt || !user.twoFactorSecret) {
      return { armed: false, error: '2FA n\'est pas activé sur ce compte' } as const;
    }
    return { armed: true, secret: user.twoFactorSecret, backupCodes: user.twoFactorBackupCodes } as const;
  }

  /**
   * Génère un code de secours aléatoire
   */
  private generateBackupCode(): string {
    // Generate random alphanumeric code (uppercase for readability)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Exclude confusing chars: 0,O,1,I
    let code = '';
    for (let i = 0; i < BACKUP_CODE_LENGTH; i++) {
      code += chars.charAt(crypto.randomInt(chars.length));
    }
    // Format: XXXX-XXXX for readability
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }

  /**
   * Génère plusieurs codes de secours
   */
  private generateBackupCodes(): string[] {
    const codes: string[] = [];
    for (let i = 0; i < BACKUP_CODE_COUNT; i++) {
      codes.push(this.generateBackupCode());
    }
    return codes;
  }

  /**
   * Étape 1: Configuration du 2FA - Génère un secret et un QR code
   * Le secret est stocké temporairement jusqu'à confirmation
   */
  async setup(userId: string): Promise<TwoFactorSetupResult> {
    try {
      // Récupérer l'utilisateur
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          username: true,
          twoFactorEnabledAt: true
        }
      });

      if (!user) {
        return { success: false, error: 'Utilisateur non trouvé' };
      }

      // Vérifier si 2FA est déjà activé
      if (user.twoFactorEnabledAt) {
        return { success: false, error: '2FA est déjà activé sur ce compte' };
      }

      // Générer un nouveau secret TOTP
      const secret = speakeasy.generateSecret({
        name: `${APP_NAME}:${user.email}`,
        issuer: APP_NAME,
        length: 32 // 256 bits
      });

      // Stocker le secret temporairement (pas encore activé)
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          twoFactorPendingSecret: totpSecretToStore(userId, secret.base32)
        }
      });

      // Générer le QR code
      const otpauthUrl = secret.otpauth_url!;
      const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
        errorCorrectionLevel: 'M',
        type: 'image/png',
        width: 256,
        margin: 2
      });

      logger.debug('2FA setup initiated', { username: user.username });

      return {
        success: true,
        secret: secret.base32,
        qrCodeDataUrl,
        otpauthUrl
      };

    } catch (error) {
      logger.error('2FA setup error', error as Error);
      return { success: false, error: 'Erreur lors de la configuration du 2FA' };
    }
  }

  /**
   * Étape 2: Activer le 2FA - Vérifie le premier code et active le 2FA
   * Génère également les codes de secours
   */
  async enable(userId: string, code: string): Promise<TwoFactorEnableResult> {
    try {
      // Récupérer l'utilisateur avec le secret temporaire
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          twoFactorPendingSecret: true,
          twoFactorEnabledAt: true
        }
      });

      if (!user) {
        return { success: false, error: 'Utilisateur non trouvé' };
      }

      // Vérifier si 2FA est déjà activé
      if (user.twoFactorEnabledAt) {
        return { success: false, error: '2FA est déjà activé sur ce compte' };
      }

      // Vérifier qu'un setup a été initié
      if (!user.twoFactorPendingSecret) {
        return { success: false, error: 'Veuillez d\'abord initier la configuration du 2FA' };
      }

      const factors = this.factors();
      const taken = await takeSecondFactor(factors, {
        userId,
        secret: user.twoFactorPendingSecret,
        code,
        acceptsBackupCode: false
      });
      if (!taken) {
        return { success: false, error: 'Code invalide. Veuillez réessayer.' };
      }

      // Générer les codes de secours
      const backupCodes = this.generateBackupCodes();
      const hashedBackupCodes = backupCodes.map(c => hashBackupCode(c.replace('-', '')));

      // Activer le 2FA
      await withSecondFactor(factors, taken, () => this.prisma.user.update({
        where: { id: userId },
        data: {
          twoFactorSecret: user.twoFactorPendingSecret,
          twoFactorPendingSecret: null, // Clear pending secret
          twoFactorBackupCodes: hashedBackupCodes,
          twoFactorEnabledAt: new Date()
        }
      }));

      logger.debug('2FA enabled', { username: user.username });
      this.creditTwoFactor(userId);

      return {
        success: true,
        backupCodes // Return plain text codes (shown only once!)
      };

    } catch (error) {
      logger.error('2FA enable error', error as Error);
      return { success: false, error: 'Erreur lors de l\'activation du 2FA' };
    }
  }

  /**
   * Désactiver le 2FA - Requiert le mot de passe et optionnellement un code 2FA
   */
  async disable(userId: string, password: string, code?: string): Promise<TwoFactorDisableResult> {
    try {
      // Récupérer l'utilisateur
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          password: true,
          twoFactorSecret: true,
          twoFactorEnabledAt: true
        }
      });

      if (!user) {
        return { success: false, error: 'Utilisateur non trouvé' };
      }

      // Vérifier si 2FA est activé
      if (!user.twoFactorEnabledAt || !user.twoFactorSecret) {
        return { success: false, error: '2FA n\'est pas activé sur ce compte' };
      }

      // Vérifier le mot de passe — `verifyPassword` (`utils/password-hash`),
      // SITE UNIQUE du hachage de mot de passe (#5216), jamais un
      // `bcrypt.compare` direct (#5235).
      const passwordValid = await verifyPassword(password, user.password);
      if (!passwordValid) {
        return { success: false, error: 'Mot de passe incorrect' };
      }

      // Vérifier le code 2FA si fourni
      const factors = this.factors();
      const taken = code
        ? await takeSecondFactor(factors, { userId, secret: user.twoFactorSecret, code, acceptsBackupCode: false })
        : null;
      if (code && !taken) {
        return { success: false, error: 'Code 2FA invalide' };
      }

      // Désactiver le 2FA
      await withSecondFactor(factors, taken, () => this.prisma.user.update({
        where: { id: userId },
        data: {
          twoFactorSecret: null,
          twoFactorPendingSecret: null,
          twoFactorBackupCodes: [],
          twoFactorEnabledAt: null
        }
      }));

      logger.debug('2FA disabled', { username: user.username });

      return { success: true };

    } catch (error) {
      logger.error('2FA disable error', error as Error);
      return { success: false, error: 'Erreur lors de la désactivation du 2FA' };
    }
  }

  /**
   * Vérifier un code TOTP ou un code de secours
   */
  async verify(userId: string, code: string): Promise<TwoFactorVerifyResult> {
    try {
      const account = await this.armedAccount(userId);
      if (!account.armed) return { success: false, error: account.error };

      const taken = await takeSecondFactor(this.factors(), { userId, secret: account.secret, code, acceptsBackupCode: true });
      if (!taken) return { success: false, error: 'Code invalide' };

      if (taken.kind === 'backup') logger.debug('2FA backup code used', { userId, remaining: taken.left.length });
      return { success: true, usedBackupCode: taken.kind === 'backup' };

    } catch (error) {
      logger.error('2FA verify error', error as Error);
      return { success: false, error: 'Erreur lors de la vérification du code' };
    }
  }

  /**
   * Obtenir le statut 2FA d'un utilisateur
   */
  async getStatus(userId: string): Promise<TwoFactorStatusResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        twoFactorBackupCodes: true,
        twoFactorEnabledAt: true
      }
    });

    if (!user) {
      return {
        enabled: false,
        enabledAt: null,
        hasBackupCodes: false,
        backupCodesCount: 0
      };
    }

    const enabled = !!user.twoFactorEnabledAt;
    const backupCodesCount = user.twoFactorBackupCodes?.length || 0;

    return {
      enabled,
      enabledAt: user.twoFactorEnabledAt || null,
      hasBackupCodes: backupCodesCount > 0,
      backupCodesCount
    };
  }

  /**
   * Régénérer les codes de secours (nécessite vérification 2FA)
   */
  async regenerateBackupCodes(userId: string, code: string): Promise<BackupCodesResult> {
    try {
      const account = await this.armedAccount(userId);
      if (!account.armed) return { success: false, error: account.error };

      // Un code de secours ne régénère pas la liste : il n'est ni accepté, ni consommé.
      const factors = this.factors();
      const taken = await takeSecondFactor(factors, { userId, secret: account.secret, code, acceptsBackupCode: false });
      if (!taken) {
        const error = isBackupCodeOf(account.backupCodes, code)
          ? 'Veuillez utiliser votre application d\'authentification pour cette opération'
          : 'Code invalide';
        return { success: false, error };
      }

      // Générer de nouveaux codes
      const backupCodes = this.generateBackupCodes();
      const hashedBackupCodes = backupCodes.map(c => hashBackupCode(c.replace('-', '')));

      await withSecondFactor(factors, taken, () => this.prisma.user.update({
        where: { id: userId },
        data: { twoFactorBackupCodes: hashedBackupCodes }
      }));

      logger.debug('2FA backup codes regenerated', { userId });

      return {
        success: true,
        backupCodes
      };

    } catch (error) {
      logger.error('2FA regenerate backup codes error', error as Error);
      return { success: false, error: 'Erreur lors de la régénération des codes de secours' };
    }
  }

  /**
   * Annuler la configuration en cours (avant activation)
   */
  async cancelSetup(userId: string): Promise<{ success: boolean; error?: string }> {
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: { twoFactorPendingSecret: null }
      });

      logger.debug('2FA setup cancelled', { userId });
      return { success: true };

    } catch (error) {
      logger.error('2FA cancel setup error', error as Error);
      return { success: false, error: 'Erreur lors de l\'annulation' };
    }
  }

  /**
   * Vérifier si un utilisateur a le 2FA activé (pour le flow de login)
   */
  async isEnabled(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        twoFactorEnabledAt: true
      }
    });

    return !!user?.twoFactorEnabledAt;
  }
}
