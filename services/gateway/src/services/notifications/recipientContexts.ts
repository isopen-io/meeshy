/**
 * Ce qu'un éventail doit savoir de ses destinataires, lu EN LOT (#26453).
 *
 * La langue, le réglage de traduction (compte et conversation) et les préférences
 * de notification sont trois tables indexées par compte : trois lectures servent
 * une tranche entière, là où chaque création en refaisait quatre pour elle seule.
 *
 * Une panne rend une carte VIDE : chaque création relit alors pour son
 * destinataire, et le hoquet d'une lecture ne prive personne de sa notification.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { NOTIFICATION_PREFERENCE_DEFAULTS, type NotificationPreference } from '@meeshy/shared/types/preferences';
import { RECIPIENT_LANG_SELECT, recipientLanguage, recipientLanguages } from '../../utils/recipient-language';
import { notificationLogger } from '../../utils/logger-enhanced';
import { contentPrismFromSettings, type RecipientPrism } from './recipient-prism';

export type RecipientContext = {
  readonly prism: RecipientPrism;
  readonly preferences: NotificationPreference;
};

/** Compte disparu entre l'audience et l'éventail : le verdict de `resolveRecipientPrism`. */
const UNKNOWN_ACCOUNT: RecipientPrism = { lang: 'fr', ordered: [] };

/**
 * Assez petite pour que les préférences lues soient encore fraîches quand la
 * dernière création de la tranche part, assez grande pour ne coûter que trois
 * lectures par tranche.
 */
export const RECIPIENT_CONTEXT_BATCH = 200;

export type RecipientContextPrisma = Pick<PrismaClient, 'user' | 'userPreferences' | 'userConversationPreferences'>;

export async function loadRecipientContexts(
  prisma: RecipientContextPrisma,
  userIds: readonly string[],
  conversationId: string,
): Promise<ReadonlyMap<string, RecipientContext>> {
  try {
    const among = { in: [...userIds] };
    const [users, accounts, displays] = await Promise.all([
      prisma.user.findMany({ where: { id: among }, select: { id: true, ...RECIPIENT_LANG_SELECT } }),
      prisma.userPreferences.findMany({ where: { userId: among }, select: { userId: true, application: true, notification: true } }),
      prisma.userConversationPreferences.findMany({
        where: { conversationId, userId: among },
        select: { userId: true, translationDisplay: true },
      }),
    ]);
    const framingOf = new Map(
      users.map((user) => [user.id, { lang: recipientLanguage(user, UNKNOWN_ACCOUNT.lang), languages: recipientLanguages(user) }]),
    );
    const accountOf = new Map(accounts.map((row) => [row.userId, row]));
    const displayOf = new Map(displays.map((row) => [row.userId, row.translationDisplay]));

    return new Map(
      await Promise.all(
        userIds.map(async (userId): Promise<[string, RecipientContext]> => {
          const account = accountOf.get(userId);
          const framing = framingOf.get(userId);
          const prism = framing
            ? { lang: framing.lang, ...(await contentPrismFromSettings(prisma as PrismaClient, { userId, languages: framing.languages }, account, displayOf.get(userId))) }
            : UNKNOWN_ACCOUNT;
          const chosen = (account?.notification ?? {}) as Partial<NotificationPreference>;
          return [userId, { prism, preferences: { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...chosen } }];
        }),
      ),
    );
  } catch (error) {
    notificationLogger.warn('Contexte des destinataires illisible en lot : chacun le relit', {
      error: error instanceof Error ? error.message : String(error),
      conversationId,
      recipients: userIds.length,
    });
    return new Map();
  }
}
