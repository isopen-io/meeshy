import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `en` — mêmes clés que le français. */
const en = {
  'myFriends.network.title': 'My network',
  'myFriends.title': 'My friends',
  'myFriends.section.onMeeshy': 'On Meeshy',
  'myFriends.search.label': 'Search my friends',
  'myFriends.search.empty': 'No friend matches “{query}”',
  'myFriends.empty.title': 'No friends on Meeshy yet',
  'myFriends.empty.message': 'People whose request you accept, or who accept yours, show up here.',
  'myFriends.empty.action': 'Find friends',
  'myFriends.presence.online': 'online',
  'myFriends.presence.recent': 'recently active',
} satisfies MyFriendsCatalog;

export default en;
