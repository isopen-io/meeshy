/** Ce que My Kernel dit au-dehors d'une tentative : courriels, journal, état temps réel. Les contrats seuls ; `kernel-effects.ts` les branche. */
import type { KernelAlertEmail } from '@meeshy/shared/utils/kernel-attempt-policy';
import type { KernelStateReason } from '@meeshy/shared/types/socketio-events/kernel';
import type { KernelAlertPosition } from './kernel-alert-position';
import type { KernelEventType } from './kernel-journal';

/** Ce qui décrit l'appareil qui tente, pour le journal et les courriels. */
export interface KernelAttemptContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly deviceFingerprint: string | null;
  /** « Ville, Pays » déduit de l'IP (L6), jamais une position GPS sans consentement. */
  readonly location: string | null;
  readonly deviceLabel: string | null;
  readonly timezone: string | null;
  /** Ce que l'appareil joint, sans préjuger du consentement ; jamais journalisé (#22777). */
  readonly position?: KernelAlertPosition | null;
}

export interface KernelAlertRequest {
  readonly userId: string;
  readonly vaultId: string;
  readonly email: KernelAlertEmail;
  readonly consecutiveFailures: number;
  readonly lockedUntil: Date | null;
  readonly destroyAt: number;
  readonly context: KernelAttemptContext | null;
  /** Un effacement que le propriétaire a demandé : le courriel ne le lui prête jamais sans cela. */
  readonly byOwner?: boolean;
  /** La position GPS, seulement si le propriétaire y a consenti. */
  readonly position?: KernelAlertPosition | null;
  /** Lien « Tout supprimer maintenant » (jeton en clair, jamais stocké en clair). */
  readonly destroyToken: string | null;
  readonly at: Date;
}

/** Des ouvertures interrompues répétées (#26124) : ni code faux, ni effacement proposé. */
export interface KernelInterruptedNotice {
  readonly userId: string;
  readonly interruptions: number;
  readonly retryAt: Date | null;
  readonly at: Date;
}

export interface KernelSideEffects {
  /** `false` : le courriel n'est pas parti. */
  sendAlert(request: KernelAlertRequest): Promise<boolean | void>;
  /** Prévient au plus une fois par 24 h ; absent, aucun courriel d'interruption ne part. */
  sendInterruptedNotice?(notice: KernelInterruptedNotice): Promise<void>;
  /** `false` : la ligne n'est pas écrite. */
  recordSecurityEvent(event: {
    userId: string;
    eventType: KernelEventType;
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    status: 'SUCCESS' | 'FAILED' | 'BLOCKED';
    description: string;
    metadata?: Record<string, unknown>;
    context: KernelAttemptContext | null;
  }): Promise<boolean | void>;
  /**
   * `origin` : le jeton opaque que l'appareil qui agit a joint à sa requête,
   * rendu tel quel pour qu'il reconnaisse SON écho ; absent ⇒ tout appareil verrouille.
   */
  emitState(userId: string, reason: KernelStateReason, epoch: number, origin?: string): void;
  /** Efface les parts d'un blob ; idempotent (une clé absente ne lève pas). */
  removeBlobs(keys: readonly string[]): Promise<void>;
}

/** Ce qui prévient le propriétaire, sans socket : la reprise planifiée s'en sert aussi. */
export type KernelNotices = Pick<KernelSideEffects, 'sendAlert' | 'sendInterruptedNotice' | 'recordSecurityEvent'>;
