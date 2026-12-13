import type { ConversationManageCatalogKey } from '@/lib/i18n-conversation-manage-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * #23697 — POURQUOI UNE LEVÉE DE BANNISSEMENT N'A PAS RENDU L'APPARTENANCE,
 * dans la langue du modérateur. Miroir de `UnbanWithheldNotice` (MeeshyUI) :
 * les codes posés par la levée (`MEMBERSHIP_WITHHELD_CODES`,
 * `@meeshy/shared/types/membership-withheld`) et les refus de la paire, qui
 * gardent leurs codes d'origine. Un code inconnu rend `null` : l'appelant
 * affiche la phrase servie (`message`), qu'aucune passerelle ne laisse vide.
 */
const CAUSE_KEYS: Readonly<Record<string, ConversationManageCatalogKey>> = {
  CONVERSATION_CLOSED: 'conversationManage.banned.withheld.conversation_closed',
  CONVERSATION_STATE_UNVERIFIABLE: 'conversationManage.banned.withheld.conversation_unverifiable',
  COMMUNITY_INVITE_FORBIDDEN: 'conversationManage.banned.withheld.community_invite_forbidden',
  COMMUNITY_PARTICIPANT_NOT_ADDABLE: 'conversationManage.banned.withheld.community_not_addable',
  COMMUNITY_ADDITION_BUDGET_EXCEEDED: 'conversationManage.banned.withheld.community_budget',
  COMMUNITY_ADMISSION_FAILED: 'conversationManage.banned.withheld.community_admission_failed',
  COMMUNITY_MEMBERSHIP_WITHDRAWN: 'conversationManage.banned.withheld.community_withdrawn',
  COMMUNITY_MEMBERSHIP_UNVERIFIABLE: 'conversationManage.banned.withheld.community_unverifiable',
  E2EE_DIRECT_STAYS_A_PAIR: 'conversationManage.banned.withheld.pair_full',
  EXTERNAL_CONVERSATION_SINGLE_MEMBER: 'conversationManage.banned.withheld.pair_full',
  E2EE_DIRECT_ALREADY_END_TO_END: 'conversationManage.banned.withheld.pair_superseded',
  DIRECT_READABLE_RETURN_SUPERSEDED: 'conversationManage.banned.withheld.pair_superseded',
};

export const withheldCauseKey = (code: string): ConversationManageCatalogKey | null =>
  Object.hasOwn(CAUSE_KEYS, code) ? (CAUSE_KEYS[code] ?? null) : null;

const MINUTE = 60;
const HOUR = 3600;

const LOCALES: Readonly<Record<InterfaceLanguage, string>> = {
  fr: 'fr', en: 'en', es: 'es', pt: 'pt-BR', de: 'de', it: 'it', ar: 'ar',
};

/**
 * Le délai d'un budget épuisé (`retryAfter`, en secondes), en mots. Arrondi
 * au-dessus : un « réessayez dans 1 minute » lu à 61 secondes inviterait trop
 * tôt, et le second essai serait refusé.
 */
export function withheldRetryDelay(language: InterfaceLanguage, seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return null;
  const [value, unit] = seconds >= HOUR
    ? [Math.ceil(seconds / HOUR), 'hour' as const]
    : seconds >= MINUTE
      ? [Math.ceil(seconds / MINUTE), 'minute' as const]
      : [Math.ceil(seconds), 'second' as const];
  return new Intl.NumberFormat(LOCALES[language], { style: 'unit', unit, unitDisplay: 'long' }).format(value);
}
