import { conversationDefaults, message, minutesAgo, participantDefaults, portraitStandIn, threadMoment, VIEWER_ID, viewer } from './fixtures-base';
import type { FeedPost } from './feed-pages';
import type { Conversation, Message, Participant } from './types';

/**
 * **LA CARTE D'UNE PUBLICATION EN CONVERSATION** (#21165, #21167) — un fil
 * HORS LISTE (`fixtures.ts` § `OFF_LIST_CONVERSATIONS`) où une bulle porte
 * le lien d'une publication du fil : la carte s'y déplie, et son toucher
 * ouvre la feuille de détail au-dessus de la conversation. Le gate
 * `check-publication-detail-sheet.mjs` y navigue par son ADRESSE : aucune
 * page de liste ne le sert, aucun compte de la lentille ne bouge.
 *
 * La publication liée est un post texte sans média — sa face est le visuel
 * Imager tiré par la graine de son identifiant — sous un identifiant
 * ObjectId : un lien de contenu n'en reconnaît pas d'autre
 * (`contentLinkTarget`). Elle n'entre dans aucune page du fil ; seule la
 * lecture par identifiant la sert (`publication-detail.ts`). Écrite ici en
 * entier plutôt que reprise de `fixtures-feed.ts` : ce module est importé par
 * `fixtures.ts`, et le corpus du fil ne doit pas y entrer avec lui.
 *
 * Son interlocutrice n'existe qu'ici : un membre déjà connu du corpus (Amina,
 * Kwame) ferait grandir ses « conversations en commun », que d'autres gates
 * comptent (`sharedConversationsWith` balaie aussi les fils hors liste).
 */
export const CONTENT_CARD_CONVERSATION_ID = 'c-carte-publication';
export const CONTENT_CARD_POST_ID = '6650a1c0ffee0000000ca7d0';

export const CONTENT_CARD_POSTS: readonly FeedPost[] = [
  {
    id: CONTENT_CARD_POST_ID,
    type: 'POST',
    createdAt: minutesAgo(22),
    author: { id: 'u-feed-sofia', displayName: 'Sofia Ramos', username: 'sofia.ramos' },
    content: 'La reunión se traslada a las tres de la tarde.',
    originalLanguage: 'es',
    translations: { en: { text: 'The meeting is moved to three in the afternoon.' } },
    likeCount: 3,
    commentCount: 0,
    repostCount: 0,
    bookmarkCount: 0,
    shareCount: 0,
  },
];

const INES_ID = 'u-carte-ines';

const ines: Participant = {
  ...participantDefaults,
  id: 'p-carte-ines',
  userId: INES_ID,
  isOnline: false,
  displayName: 'Inès Carvalho',
  avatar: portraitStandIn('#38bdf8', '#0f766e'),
};

const cardMessage = (partial: Parameters<typeof message>[0]): Message =>
  message({ ...partial, conversationId: CONTENT_CARD_CONVERSATION_ID });

const ccIntro = cardMessage({
  id: 'cc-1',
  senderId: INES_ID,
  sender: ines,
  content: `Regarde ce que Sofia a publié : https://meeshy.me/post/${CONTENT_CARD_POST_ID}`,
  originalLanguage: 'fr',
  translations: [],
  createdAt: threadMoment(12),
});

const ccLast = cardMessage({
  id: 'cc-2',
  senderId: VIEWER_ID,
  sender: viewer,
  content: 'Je regarde ça tout de suite.',
  originalLanguage: 'fr',
  translations: [],
  createdAt: threadMoment(10),
});

export const CONTENT_CARD_MESSAGES: readonly Message[] = [ccIntro, ccLast];

export const CONTENT_CARD_CONVERSATION: Conversation = {
  ...conversationDefaults,
  id: CONTENT_CARD_CONVERSATION_ID,
  title: 'Carte de publication',
  type: 'group',
  memberCount: 2,
  participants: [viewer, ines],
  unreadCount: 0,
  lastMessage: ccLast,
  lastMessageAt: ccLast.createdAt,
  lastMessageOriginalLanguage: 'fr',
};
