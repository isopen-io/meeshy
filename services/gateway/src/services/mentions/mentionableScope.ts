/**
 * Qui peut-on mentionner dans une conversation ? UNE seule réponse, lue par
 * la recherche (`getUserSuggestionsForConversation`) ET par la validation à
 * l'envoi (`validateMentionPermissions`) — #7852. La table vit dans
 * `@meeshy/shared/utils/mention-lookup` (#14071) : les trois clients la lisent
 * aussi, pour ne jamais afficher une suggestion que l'envoi ignorerait.
 *
 * Quelle que soit la portée, seul un MEMBRE actif cite quelqu'un (#14066) :
 * l'appartenance se vérifie au site (recherche, envoi), jamais par la portée.
 */
import { mentionableScope, type MentionableScope } from '@meeshy/shared/utils/mention-lookup';
import { communityIsOpen } from '../community-activity-reads';

export { mentionableScope, type MentionableScope };

/**
 * Une portée FERMÉE (directe, groupe) ne propose que les membres ; une portée
 * ouverte propose aussi connaissances, contacts et annuaire.
 */
export function scopeIsClosed(scope: MentionableScope): boolean {
  return scope !== 'directory';
}

/**
 * La communauté d'un salon, telle que la portée la lit (#24377) : à étaler dans
 * le `select` (ou l'`include`) de la lecture de la conversation.
 */
export const SALON_COMMUNITY_SELECT = {
  community: { select: { isPrivate: true, deletedAt: true } }
} as const;

type SalonCommunity = { readonly isPrivate: boolean; readonly deletedAt: Date | null };

/**
 * Ouverte = non privée ET sans date de fermeture (#21110). Toute autre forme —
 * absente, non projetée, privée, désactivée — garde le salon fermé à ses
 * membres (fail-closed).
 */
export function isOpenCommunity(community: SalonCommunity | null | undefined): boolean {
  return community?.isPrivate === false && communityIsOpen(community);
}

/**
 * La portée d'une conversation LUE avec `SALON_COMMUNITY_SELECT` : son type, et
 * l'ouverture de sa communauté. Les trois sites (recherche, validation à l'envoi,
 * `canMentionUser`) passent par ici, jamais par `mentionableScope(type)` seul.
 */
export function conversationMentionScope(conversation: {
  readonly type: string;
  readonly community?: SalonCommunity | null;
}): MentionableScope | null {
  return mentionableScope(conversation.type, { openCommunity: isOpenCommunity(conversation.community) });
}
