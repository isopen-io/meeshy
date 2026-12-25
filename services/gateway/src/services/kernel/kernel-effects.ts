/**
 * Les effets de bord de My Kernel, branchés sur la passerelle réelle :
 * journal `SecurityEvent`, courriels E1 à E5, événement socket `kernel:state`
 * et effacement des blobs. Le service (`KernelVaultService`) ne connaît que
 * l'interface `KernelSideEffects` : les tests la remplacent.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { getRequestContext } from '../GeoIPService';
import type { EmailService } from '../EmailService';
import { kernelEmailLanguage } from '../email/kernel-email-copy';
import { RECIPIENT_ADDRESS_UNVERIFIED } from '../email/recipient-policy';
import type { MediaObjectStore } from '../storage/objects/MediaObjectStore';
import { broadcastToUser } from '../../utils/socket-broadcast';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { formatInTimeZone, safeTimeZone } from '../../utils/time-zone-format';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { emailSecretLink } from '../../utils/email-secret-link';
import { alertPositionText } from './kernel-alert-position';
import { withDeviceLabel } from './kernel-journal';
import { removeKernelFiles } from './kernel-refused-files';
import type { KernelAlertRequest, KernelAttemptContext, KernelInterruptedNotice, KernelNotices, KernelSideEffects } from './KernelVaultService';

const INTERRUPTED_NOTICE_EVERY_MS = 24 * 60 * 60 * 1000;

const logger = enhancedLogger.child({ module: 'KernelEffects' });

/** L'IP montrée à l'utilisateur dans le journal N13 : jamais entière (deux derniers octets masqués). */
export function partialIp(ip: string | null): string | null {
  if (!ip) return null;
  if (ip.includes('.')) {
    const parts = ip.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.x.x` : null;
  }
  const groups = ip.split(':').filter(Boolean);
  return groups.length >= 2 ? `${groups[0]}:${groups[1]}:…` : null;
}

/**
 * Le contexte d'un essai : IP, lieu DÉDUIT DE L'IP (L6 : jamais de GPS sans
 * consentement), appareil (modèle, système, app ou navigateur), fuseau déclaré.
 */
export async function kernelAttemptContextFrom(request: FastifyRequest): Promise<KernelAttemptContext> {
  try {
    const ctx = await getRequestContext(request, { geoTimeoutMs: 800 });
    const d = ctx.deviceInfo;
    const deviceLabel = [
      ctx.client?.deviceName || ctx.client?.deviceModel || [d?.vendor, d?.model].filter(Boolean).join(' ') || null,
      [d?.os, ctx.client?.osVersion ?? d?.osVersion].filter(Boolean).join(' ') || null,
      ctx.client?.appVersion ? `Meeshy ${ctx.client.appVersion}` : d?.browser ? [d.browser, d.browserVersion].filter(Boolean).join(' ') : null,
    ].filter(Boolean).join(' · ') || null;
    const fingerprint = request.headers['x-device-fingerprint'];
    return {
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent,
      deviceFingerprint: typeof fingerprint === 'string' ? fingerprint.slice(0, 128) : null,
      location: ctx.geoData?.location ?? null,
      deviceLabel,
      timezone: ctx.client?.timezone ?? ctx.geoData?.timezone ?? null,
    };
  } catch (error) {
    logger.warn('kernel attempt context unavailable', { error: error instanceof Error ? error.message : String(error) });
    return { ip: null, userAgent: null, deviceFingerprint: null, location: null, deviceLabel: null, timezone: null };
  }
}

const OWNER_SELECT = { email: true, firstName: true, displayName: true, timezone: true, ...RECIPIENT_LANG_SELECT } as const;

/** La langue du propriétaire et ses dates, dans son fuseau. */
function framedFor(user: RecipientLanguagePrefs & { readonly timezone: string | null }, fallbackZone: string | null) {
  const language = kernelEmailLanguage(recipientLanguage(user, 'en'));
  const tz = safeTimeZone(user.timezone ?? fallbackZone);
  const fmt = (d: Date) => `${formatInTimeZone(d, language, tz, { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })} (${tz})`;
  return { language, fmt };
}

/** Le journal de sécurité et les courriels, sans rien de la requête ni du socket. */
export function kernelNotices(prisma: Pick<PrismaClient, 'securityEvent' | 'user'>, emailService: Pick<EmailService, 'sendKernelAlertEmail' | 'sendKernelInterruptedEmail'> | undefined): KernelNotices {
  const frontendUrl = process.env.FRONTEND_URL || 'https://meeshy.me';

  return {
    async recordSecurityEvent(event) {
      try {
        await prisma.securityEvent.create({
          data: {
            userId: event.userId,
            eventType: event.eventType,
            severity: event.severity,
            status: event.status,
            description: event.description,
            metadata: withDeviceLabel(event.metadata, event.context) as never,
            ipAddress: event.context?.ip ?? null,
            userAgent: event.context?.userAgent ?? null,
            deviceFingerprint: event.context?.deviceFingerprint ?? null,
            geoLocation: event.context?.location ?? null,
          },
        });
        return true;
      } catch (error) {
        logger.error('kernel security event not recorded', error);
        return false;
      }
    },

    async sendAlert(request: KernelAlertRequest) {
      if (!emailService) return true;
      try {
        const user = await prisma.user.findUnique({ where: { id: request.userId }, select: OWNER_SELECT });
        if (!user?.email) return true;
        const { language, fmt } = framedFor(user, request.context?.timezone ?? null);
        const { success, error } = await emailService.sendKernelAlertEmail({
          to: user.email,
          name: user.displayName || user.firstName,
          language,
          kind: request.email,
          consecutiveFailures: request.consecutiveFailures,
          byOwner: request.byOwner,
          destroyAt: request.destroyAt,
          when: fmt(request.at),
          lockedUntil: request.lockedUntil ? fmt(request.lockedUntil) : null,
          location: request.context?.location ?? null,
          device: request.context?.deviceLabel ?? null,
          ip: request.context?.ip ?? null,
          position: request.position ? alertPositionText(request.position) : null,
          // Le jeton voyage dans le FRAGMENT (#10859) : jamais journalisé, jamais dans un Referer.
          destroyUrl: request.destroyToken ? emailSecretLink({ base: frontendUrl, path: '/kernel/destroy', secret: { token: request.destroyToken } }) : null,
        });
        // Une adresse jamais prouvée ne reçoit rien (#8238), comme un compte sans adresse : réessayer n'y
        // change rien. Une adresse qu'on n'a pas pu LIRE se réessaie.
        if (!success && error !== RECIPIENT_ADDRESS_UNVERIFIED) throw new Error(error ?? 'email not sent');
        return true;
      } catch (error) {
        logger.error('kernel alert email failed', error);
        return false;
      }
    },

    async sendInterruptedNotice({ userId, interruptions, retryAt, at }: KernelInterruptedNotice) {
      if (!emailService) return;
      let mark: { id: string } | null = null;
      try {
        const recent = await prisma.securityEvent.findFirst({
          where: { userId, eventType: 'KERNEL_INTERRUPTED_NOTICE', createdAt: { gt: new Date(at.getTime() - INTERRUPTED_NOTICE_EVERY_MS) } },
          select: { id: true },
        });
        if (recent) return;
        const user = await prisma.user.findUnique({ where: { id: userId }, select: OWNER_SELECT });
        if (!user?.email) return;
        const { language, fmt } = framedFor(user, null);
        // La marque précède l'envoi (deux constats ensemble n'en envoient qu'un) ; un envoi raté la retire.
        mark = await prisma.securityEvent.create({
          data: { userId, eventType: 'KERNEL_INTERRUPTED_NOTICE', severity: 'LOW', status: 'SUCCESS', description: 'My Kernel: interrupted openings notice' },
          select: { id: true },
        });
        const { success, error } = await emailService.sendKernelInterruptedEmail({
          to: user.email,
          name: user.displayName || user.firstName,
          language,
          interruptions,
          retryAt: retryAt ? fmt(retryAt) : null,
        });
        if (!success) throw new Error(error ?? 'email not sent');
      } catch (error) {
        logger.error('kernel interrupted notice failed', error);
        if (mark) await prisma.securityEvent.deleteMany({ where: { id: mark.id } }).catch((cause) => logger.error('kernel interrupted notice mark not removed', cause));
      }
    },
  };
}

export function processKernelEffects(fastify: FastifyInstance, store: MediaObjectStore): KernelSideEffects {
  return {
    ...kernelNotices(fastify.prisma, (fastify as unknown as { emailService?: EmailService }).emailService),

    emitState(userId, reason, epoch, origin) {
      broadcastToUser(fastify, userId, SERVER_EVENTS.KERNEL_STATE, { reason, epoch, at: new Date().toISOString(), ...(origin ? { origin } : {}) });
    },

    removeBlobs: (keys) => removeKernelFiles(store, keys, fastify.prisma),
  };
}
