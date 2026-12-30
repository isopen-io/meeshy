import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { CacheStore } from '../CacheStore';
import type { NotificationService } from '../notifications/NotificationService';

/**
 * Le plafond du JOUR de la récupération par téléphone est atteint : le titulaire
 * l'apprend dans l'app, une fois par jour et dans sa langue (#26845). Aucun
 * e-mail ni SMS ne part, et la réponse à la demande n'en dit rien.
 */
const logger = enhancedLogger.child({ module: 'PhoneRecoveryNotice' });

const NOTICE_SECONDS = 24 * 60 * 60;

type NoticeText = { readonly title: string; readonly notice: string };

const TEXTS: Readonly<Record<string, NoticeText>> = {
  fr: {
    title: 'Trop d’essais de récupération par téléphone aujourd’hui',
    notice: 'La récupération de votre compte par téléphone est en pause pour la journée. Rien n’a changé sur votre compte, et la récupération par e-mail reste possible. Si ces essais ne viennent pas de vous, écrivez à security@meeshy.me.',
  },
  en: {
    title: 'Too many recovery attempts by phone today',
    notice: 'Recovering your account by phone is paused for the day. Nothing has changed on your account, and you can still recover it by email. If these attempts were not yours, write to security@meeshy.me.',
  },
  es: {
    title: 'Demasiados intentos de recuperación por teléfono hoy',
    notice: 'La recuperación de tu cuenta por teléfono está en pausa por hoy. Nada ha cambiado en tu cuenta y todavía puedes recuperarla por correo. Si estos intentos no son tuyos, escribe a security@meeshy.me.',
  },
  pt: {
    title: 'Demasiadas tentativas de recuperação por telefone hoje',
    notice: 'A recuperação da sua conta por telefone está em pausa por hoje. Nada mudou na sua conta e ainda a pode recuperar por e-mail. Se estas tentativas não são suas, escreva para security@meeshy.me.',
  },
  it: {
    title: 'Troppi tentativi di recupero per telefono oggi',
    notice: 'Il recupero del tuo account per telefono è in pausa per oggi. Nulla è cambiato nel tuo account e puoi ancora recuperarlo per e-mail. Se questi tentativi non sono tuoi, scrivi a security@meeshy.me.',
  },
  de: {
    title: 'Heute zu viele Wiederherstellungsversuche per Telefon',
    notice: 'Die Wiederherstellung deines Kontos per Telefon ist für heute pausiert. An deinem Konto hat sich nichts geändert, und per E-Mail kannst du es weiterhin wiederherstellen. Wenn diese Versuche nicht von dir stammen, schreibe an security@meeshy.me.',
  },
};

export type RecoveryNotifier = Pick<NotificationService, 'createNotification'>;

export async function informOfPhoneRecoveryLimit(
  deps: { readonly prisma: Pick<PrismaClient, 'user'>; readonly cache: Pick<CacheStore, 'setnx'>; readonly notifications: RecoveryNotifier | null | undefined },
  userId: string,
): Promise<void> {
  if (!deps.notifications) return;
  try {
    if (!(await deps.cache.setnx(`phone-recovery:limit-notice:${userId}`, '1', NOTICE_SECONDS))) return;
    const user = await deps.prisma.user.findUnique({ where: { id: userId }, select: RECIPIENT_LANG_SELECT });
    if (!user) return;
    const lang = recipientLanguage(user, 'fr');
    const text = TEXTS[lang] ?? TEXTS.fr!;
    await deps.notifications.createNotification({
      userId,
      type: 'security_alert',
      priority: 'normal',
      title: text.title,
      content: text.notice,
      context: {},
      metadata: { action: 'view_details' },
      lang,
    });
  } catch (error) {
    logger.error('avis de plafond de récupération non envoyé', error as Error);
  }
}
