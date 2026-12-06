import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `de` — mêmes clés que le français. */
const de = {
  'myFriends.title': 'Meine Freunde',
  'myFriends.section.onMeeshy': 'Auf Meeshy',
  'myFriends.search.label': 'In meinen Freunden suchen',
  'myFriends.search.empty': 'Kein Freund passt zu „{query}“',
  'myFriends.empty.title': 'Noch keine Freunde auf Meeshy',
  'myFriends.empty.message': 'Hier erscheinen die Personen, deren Anfrage du annimmst oder die deine annehmen.',
  'myFriends.empty.action': 'Freunde finden',
  'myFriends.presence.online': 'online',
  'myFriends.presence.away': 'abwesend',
  'myFriends.rail.label': 'Bereiche der Freunde-Ansicht',
  'myFriends.rail.all': 'Alle',
  'myFriends.index.label': 'Alphabetischer Index',
  'myFriends.index.others': 'Andere',
  'myFriends.row.flame.one': 'Flamme seit {count} Tag',
  'myFriends.row.flame.other': 'Flamme seit {count} Tagen',
  'myFriends.row.circle': 'Kreis {level}',
  'myFriends.preview.label': 'Vorschau von {name}',
  'myFriends.preview.battery': 'Akku {level} %',
  'myFriends.menu.write': 'Schreiben',
  'myFriends.menu.call': 'Anrufen',
  'myFriends.menu.circle': 'Unseren Kreis ansehen',
  'myFriends.menu.block': 'Blockieren',
  'myFriends.block.title': '{name} blockieren?',
  'myFriends.block.body': 'Diese Person kann dir dann nicht mehr schreiben.',
  'myFriends.door.flame': ', eine Flamme heute zu halten',
} satisfies MyFriendsCatalog;

export default de;
