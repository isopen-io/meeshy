import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `de` — mêmes clés que le français. */
const de = {
  'myFriends.network.title': 'Mein Netzwerk',
  'myFriends.title': 'Meine Freunde',
  'myFriends.section.onMeeshy': 'Auf Meeshy',
  'myFriends.search.label': 'In meinen Freunden suchen',
  'myFriends.search.empty': 'Kein Freund passt zu „{query}“',
  'myFriends.empty.title': 'Noch keine Freunde auf Meeshy',
  'myFriends.empty.message': 'Hier erscheinen die Personen, deren Anfrage du annimmst oder die deine annehmen.',
  'myFriends.empty.action': 'Freunde finden',
  'myFriends.presence.online': 'online',
  'myFriends.presence.recent': 'kürzlich aktiv',
} satisfies MyFriendsCatalog;

export default de;
