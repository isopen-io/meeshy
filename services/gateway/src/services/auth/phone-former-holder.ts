/**
 * L'ANCIEN TITULAIRE d'un numéro transféré l'apprend (#26845) : un e-mail et une
 * notification de sécurité, dans sa langue, jamais de SMS — le numéro n'est plus
 * le sien.
 *
 * L'e-mail ne part qu'à une adresse VÉRIFIÉE, comme tout avis de contact
 * (#26844). Un compte sans adresse vérifiée apprend par la notification qu'il
 * doit la prouver, et dans quel délai (`account-activation`). L'avis ne nomme
 * pas le nouveau compte et masque le numéro.
 *
 * Les deux envois suivent la réponse, ne dépendent pas l'un de l'autre, et aucun
 * ne fait échouer le transfert.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { deferAfterResponse } from '../../utils/after-response';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import type { EmailService } from '../EmailService';
import type { NotificationService } from '../notifications/NotificationService';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { BLOCK_AFTER_DAYS } from './account-activation';

const logger = enhancedLogger.child({ module: 'PhoneFormerHolder' });

const FORMER_HOLDER_SELECT = {
  id: true,
  username: true,
  email: true,
  emailVerifiedAt: true,
  emailReleasedAt: true,
  ...RECIPIENT_LANG_SELECT,
} as const;

type EmailState = { readonly emailVerifiedAt: Date | null; readonly emailReleasedAt: Date | null };

export type FormerHolderNotices = {
  readonly mailer?: Pick<EmailService, 'sendSecurityAlertEmail'>;
  readonly notifications?: Pick<NotificationService, 'createNotification'>;
};

type NoticeText = { readonly title: string; readonly moved: string; readonly keepAccess: string; readonly notYou: string };

const TEXTS: Readonly<Record<string, NoticeText>> = {
  fr: {
    title: 'Votre numéro de téléphone est passé sur un autre compte',
    moved: 'Le numéro {number} a été confirmé par SMS sur un autre compte Meeshy. Il n’est plus sur le vôtre.',
    keepAccess: 'Confirmez votre adresse e-mail dans les {days} jours pour garder l’accès à votre compte.',
    notYou: 'Si ce n’est pas vous, changez votre mot de passe et écrivez à security@meeshy.me.',
  },
  en: {
    title: 'Your phone number moved to another account',
    moved: 'The number {number} was confirmed by SMS on another Meeshy account. It is no longer on yours.',
    keepAccess: 'Confirm your email address within {days} days to keep access to your account.',
    notYou: 'If this was not you, change your password and write to security@meeshy.me.',
  },
  es: {
    title: 'Tu número de teléfono ha pasado a otra cuenta',
    moved: 'El número {number} se ha confirmado por SMS en otra cuenta de Meeshy. Ya no está en la tuya.',
    keepAccess: 'Confirma tu dirección de correo en un plazo de {days} días para conservar el acceso a tu cuenta.',
    notYou: 'Si no has sido tú, cambia tu contraseña y escribe a security@meeshy.me.',
  },
  pt: {
    title: 'O seu número de telefone passou para outra conta',
    moved: 'O número {number} foi confirmado por SMS noutra conta Meeshy. Já não está na sua.',
    keepAccess: 'Confirme o seu endereço de e-mail no prazo de {days} dias para manter o acesso à sua conta.',
    notYou: 'Se não foi você, altere a sua palavra-passe e escreva para security@meeshy.me.',
  },
  it: {
    title: 'Il tuo numero di telefono è passato a un altro account',
    moved: 'Il numero {number} è stato confermato via SMS su un altro account Meeshy. Non è più sul tuo.',
    keepAccess: 'Conferma il tuo indirizzo e-mail entro {days} giorni per mantenere l’accesso al tuo account.',
    notYou: 'Se non sei stato tu, cambia la password e scrivi a security@meeshy.me.',
  },
  de: {
    title: 'Deine Telefonnummer ist jetzt bei einem anderen Konto',
    moved: 'Die Nummer {number} wurde per SMS für ein anderes Meeshy-Konto bestätigt. Sie gehört nicht mehr zu deinem.',
    keepAccess: 'Bestätige deine E-Mail-Adresse innerhalb von {days} Tagen, um den Zugang zu deinem Konto zu behalten.',
    notYou: 'Wenn du das nicht warst, ändere dein Passwort und schreibe an security@meeshy.me.',
  },
};

const mustProveEmail = (holder: EmailState): boolean => !holder.emailVerifiedAt && !holder.emailReleasedAt;

function noticeFor(holder: EmailState, phoneNumber: string, language: string): { readonly title: string; readonly details: string } {
  const text = TEXTS[language] ?? TEXTS.fr!;
  const details = [
    text.moved.replace('{number}', () => `${'•'.repeat(6)}${phoneNumber.slice(-2)}`),
    ...(mustProveEmail(holder) ? [text.keepAccess.replace('{days}', String(BLOCK_AFTER_DAYS))] : []),
    text.notYou,
  ].join(' ');
  return { title: text.title, details };
}

export function informFormerHolder(
  prisma: Pick<PrismaClient, 'user'>,
  { userId, phoneNumber }: { readonly userId: string; readonly phoneNumber: string },
  notices: FormerHolderNotices = {},
): void {
  deferAfterResponse(async () => {
    const holder = await prisma.user.findUnique({ where: { id: userId }, select: FORMER_HOLDER_SELECT });
    if (!holder) return;
    const language = recipientLanguage(holder, 'fr');
    const { title, details } = noticeFor(holder, phoneNumber, language);

    const mail = async () => {
      if (!holder.emailVerifiedAt || holder.emailReleasedAt) return;
      const mailer = notices.mailer ?? new (await import('../EmailService')).EmailService();
      const sent = await mailer.sendSecurityAlertEmail({
        to: holder.email,
        name: holder.username,
        alertType: 'phone_moved',
        label: title,
        details,
        language,
      });
      if (!sent.success) throw new Error(sent.error ?? 'envoi refusé');
    };
    const notify = async () => {
      await (notices.notifications ?? getSharedNotificationService())?.createNotification({
        userId: holder.id,
        type: 'security_alert',
        // `high` enverrait en plus l'e-mail immédiat des notifications.
        priority: 'normal',
        title,
        content: details,
        context: {},
        metadata: { action: 'view_details' },
        lang: language,
      });
    };

    const outcomes = await Promise.allSettled([mail(), notify()]);
    outcomes.forEach((outcome) => {
      if (outcome.status === 'rejected') logger.error('avis de départ du numéro non envoyé', { userId: holder.id, error: outcome.reason });
    });
  }, 'phone-former-holder-notice');
}
