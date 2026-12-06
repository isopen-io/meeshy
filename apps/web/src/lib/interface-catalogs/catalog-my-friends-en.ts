import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `en` — mêmes clés que le français. */
const en = {
  'myFriends.title': 'My friends',
  'myFriends.section.onMeeshy': 'On Meeshy',
  'myFriends.search.label': 'Search my friends',
  'myFriends.search.empty': 'No friend matches “{query}”',
  'myFriends.empty.title': 'No friends on Meeshy yet',
  'myFriends.empty.message': 'People whose request you accept, or who accept yours, show up here.',
  'myFriends.empty.action': 'Find friends',
  'myFriends.presence.online': 'online',
  'myFriends.presence.away': 'away',
  'myFriends.rail.label': 'Friends view sections',
  'myFriends.rail.all': 'All',
  'myFriends.index.label': 'Alphabetical index',
  'myFriends.index.others': 'Others',
  'myFriends.row.flame.one': '{count}-day flame',
  'myFriends.row.flame.other': '{count}-day flame',
  'myFriends.row.circle': '{level} circle',
  'myFriends.preview.label': 'Preview of {name}',
  'myFriends.preview.battery': 'Battery {level}%',
  'myFriends.menu.write': 'Write',
  'myFriends.menu.call': 'Call',
  'myFriends.menu.circle': 'See our circle',
  'myFriends.menu.block': 'Block',
  'myFriends.block.title': 'Block {name}?',
  'myFriends.block.body': 'This person will no longer be able to write to you.',
  'myFriends.door.flame': ', a flame to keep today',
} satisfies MyFriendsCatalog;

export default en;
