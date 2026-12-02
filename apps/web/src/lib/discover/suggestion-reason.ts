import type { FriendSuggestionReason } from '@meeshy/shared/types/friend-suggestions';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUI RELIE LE LECTEUR À LA PERSONNE PROPOSÉE, EN UNE LIGNE** (#21316) —
 * la raison que la passerelle sert, dite dans la langue de l'interface. Un
 * compte s'accorde (un / plusieurs) ; une communauté nommée se nomme ; une
 * langue se dit par son nom dans la langue du lecteur.
 */
export const languageNameOf = (interfaceLanguage: InterfaceLanguage, code: string): string => {
  try {
    return new Intl.DisplayNames([interfaceLanguage], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
};

export function suggestionReasonLabel(language: InterfaceLanguage, reason: FriendSuggestionReason): string {
  switch (reason.kind) {
    case 'in-your-contacts':
      return translate(language, 'friends.reason.inYourContacts');
    case 'has-you-in-contacts':
      return translate(language, 'friends.reason.hasYouInContacts');
    case 'mutual-friends':
      return translate(language, reason.count === 1 ? 'friends.reason.mutualFriends.one' : 'friends.reason.mutualFriends.other', { count: String(reason.count) });
    case 'in-a-friends-contacts':
      return reason.count === 1
        ? translate(language, 'friends.reason.inAFriendsContacts.one')
        : translate(language, 'friends.reason.inAFriendsContacts.other', { count: String(reason.count) });
    case 'close-circle-chain':
      return translate(language, 'friends.reason.closeCircleChain');
    case 'shared-community':
      if (reason.count === 1 && reason.communityName !== null && reason.communityName.trim() !== '') {
        return translate(language, 'friends.reason.sharedCommunity.named', { name: reason.communityName });
      }
      return translate(language, reason.count === 1 ? 'friends.reason.sharedCommunity.one' : 'friends.reason.sharedCommunity.other', { count: String(reason.count) });
    case 'shared-language':
      return translate(language, 'friends.reason.sharedLanguage', { language: languageNameOf(language, reason.languages[0] ?? '') });
  }
}
