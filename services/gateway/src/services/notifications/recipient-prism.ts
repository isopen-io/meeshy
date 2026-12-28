/**
 * Le PRISME d'un destinataire de notification, et ce que son réglage en permet (#26312).
 *
 * - `lang` est la langue de CADRAGE, celle de l'interface : « Alice vous a envoyé
 *   une photo » se dit dans une seule langue, quel que soit le réglage.
 * - `ordered` est la liste où un CONTENU se résout, rang par rang. VIDE quand le
 *   destinataire lit l'original : tous les résolveurs du Prisme rendent alors
 *   l'original, sans qu'aucun ait à connaître le réglage.
 * - `rules` n'est présent que si personne n'a tranché : seules les paires que le
 *   serveur a passées en automatique se servent traduites.
 *
 * Les lire ensemble empêche un appelant de prendre la langue de cadrage pour clé
 * de contenu (cycle 121). Un réglage illisible vaut l'original.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolvePrismTranslation, resolveUserLanguage } from '@meeshy/shared/utils/conversation-helpers';
import {
  automaticLanguages,
  matchesTranslationDefaultRule,
  translationDisplayMode,
  type TranslatableContentKind,
  type TranslationDefaultRule,
} from '@meeshy/shared/utils/translation-display';
import { RECIPIENT_LANG_SELECT, recipientLanguages } from '../../utils/recipient-language';
import { notificationLogger } from '../../utils/logger-enhanced';
import { translationDisplayRulesFor } from '../translation-display/translationDisplayRules';

export type RecipientPrism = {
  readonly lang: string;
  readonly ordered: readonly string[];
  readonly rules?: readonly TranslationDefaultRule[];
};

type PrismSource = {
  readonly translations: Readonly<Record<string, string>>;
  readonly originalLanguage: string | null;
};

const UNREADABLE = 'unreadable';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Une ligne absente ne dit rien ; un document qui n'est pas un objet ne se lit pas. */
const accountSettings = (row: { readonly application: unknown } | null) => {
  const application = row?.application;
  if (application === null || application === undefined) return { display: undefined, language: null };
  if (!isRecord(application)) return { display: UNREADABLE, language: null };
  const language = application.translationLanguage;
  return { display: application.translationDisplay, language: typeof language === 'string' ? language : null };
};

export type ContentPrism = Pick<RecipientPrism, 'ordered' | 'rules'>;

const READS_ORIGINAL: ContentPrism = { ordered: [] };

type Reader = { readonly userId: string; readonly languages: readonly string[] };

const toContentPrism = async (
  prisma: PrismaClient,
  reader: Reader,
  account: ReturnType<typeof accountSettings>,
  conversationDisplay: unknown,
): Promise<ContentPrism> => {
  const { mode } = translationDisplayMode({ accountDisplay: account.display, conversationDisplay });
  if (mode === 'original') return READS_ORIGINAL;

  const ordered = automaticLanguages(account.language, reader.languages);
  if (mode === 'translated') return { ordered };
  const rules = await translationDisplayRulesFor(prisma).current();
  return rules.length === 0 ? READS_ORIGINAL : { ordered, rules };
};

/** Le prisme d'un lecteur dont les réglages sont DÉJÀ lus — `recipientContexts.ts` les lit en lot. */
export const contentPrismFromSettings = (
  prisma: PrismaClient,
  reader: Reader,
  account: { readonly application: unknown } | undefined,
  conversationDisplay: unknown,
): Promise<ContentPrism> => toContentPrism(prisma, reader, accountSettings(account ?? null), conversationDisplay);

const accountRow = (prisma: PrismaClient, userId: string) =>
  prisma.userPreferences.findUnique({ where: { userId }, select: { application: true } });

async function contentPrism(prisma: PrismaClient, reader: Reader, conversationId: string | undefined): Promise<ContentPrism> {
  const [account, conversation] = await Promise.all([
    accountRow(prisma, reader.userId),
    conversationId
      ? prisma.userConversationPreferences.findUnique({
          where: { userId_conversationId: { userId: reader.userId, conversationId } },
          select: { translationDisplay: true },
        })
      : null,
  ]);
  return toContentPrism(prisma, reader, accountSettings(account), conversation?.translationDisplay);
}

/**
 * Ce qu'une PAGE de contenus a le droit de servir traduit à son lecteur, conversation
 * par conversation, en deux lectures quelle que soit sa taille (#26318). Un réglage
 * illisible vaut l'original pour toute la page.
 */
export async function contentPrismsFor(
  prisma: PrismaClient,
  reader: Reader,
  conversationIds: readonly string[],
): Promise<(conversationId: string) => ContentPrism> {
  try {
    const [row, preferences] = await Promise.all([
      accountRow(prisma, reader.userId),
      prisma.userConversationPreferences.findMany({
        where: { userId: reader.userId, conversationId: { in: [...conversationIds] } },
        select: { conversationId: true, translationDisplay: true },
      }),
    ]);
    const account = accountSettings(row);
    const displayOf = new Map(preferences.map((entry) => [entry.conversationId, entry.translationDisplay]));
    const prisms = new Map(
      await Promise.all(
        conversationIds.map(async (id) => [id, await toContentPrism(prisma, reader, account, displayOf.get(id))] as const),
      ),
    );
    return (conversationId) => prisms.get(conversationId) ?? READS_ORIGINAL;
  } catch (error) {
    notificationLogger.warn('Réglage de traduction illisible : l’original est servi', {
      error: error instanceof Error ? error.message : String(error),
    });
    return () => READS_ORIGINAL;
  }
}

export async function resolveRecipientPrism(
  prisma: PrismaClient,
  userId: string,
  conversationId?: string,
): Promise<RecipientPrism> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: RECIPIENT_LANG_SELECT });
  if (!user) return { lang: 'fr', ...READS_ORIGINAL };
  const lang = resolveUserLanguage(user, { deviceLocale: user.deviceLocale ?? undefined });
  try {
    return { lang, ...(await contentPrism(prisma, { userId, languages: recipientLanguages(user) }, conversationId)) };
  } catch (error) {
    notificationLogger.warn('Réglage de traduction illisible : l’original est servi', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { lang, ...READS_ORIGINAL };
  }
}

/** La traduction à servir, ou `null` : servir l'original. Le SEUL élu des bannières. */
export function electForRecipient(
  source: PrismSource,
  prism: Pick<RecipientPrism, 'ordered' | 'rules'>,
  kind: TranslatableContentKind,
): { readonly language: string; readonly text: string } | null {
  const { rules } = prism;
  const translations = rules
    ? Object.fromEntries(
        Object.entries(source.translations).filter(([target]) =>
          matchesTranslationDefaultRule(rules, { source: source.originalLanguage, target, kind }),
        ),
      )
    : source.translations;
  return resolvePrismTranslation({
    translations,
    originalLanguage: source.originalLanguage,
    preferredLanguages: prism.ordered,
  });
}
