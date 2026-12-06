import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `it` — mêmes clés que le français. */
const it = {
  'myFriends.title': 'I miei amici',
  'myFriends.section.onMeeshy': 'Su Meeshy',
  'myFriends.search.label': 'Cerca tra i miei amici',
  'myFriends.search.empty': 'Nessun amico corrisponde a «{query}»',
  'myFriends.empty.title': 'Ancora nessun amico su Meeshy',
  'myFriends.empty.message': 'Qui compaiono le persone di cui accetti la richiesta o che accettano la tua.',
  'myFriends.empty.action': 'Trova amici',
  'myFriends.presence.online': 'online',
  'myFriends.presence.away': 'in pausa',
  'myFriends.rail.label': 'Sezioni della vista Amici',
  'myFriends.rail.all': 'Tutto',
  'myFriends.index.label': 'Indice alfabetico',
  'myFriends.index.others': 'Altri',
  'myFriends.row.flame.one': 'Fiamma di {count} giorno',
  'myFriends.row.flame.other': 'Fiamma di {count} giorni',
  'myFriends.row.circle': 'cerchia {level}',
  'myFriends.preview.label': 'Anteprima di {name}',
  'myFriends.preview.battery': 'Batteria {level} %',
  'myFriends.menu.write': 'Scrivi',
  'myFriends.menu.call': 'Chiama',
  'myFriends.menu.circle': 'Vedi la nostra cerchia',
  'myFriends.menu.block': 'Blocca',
  'myFriends.block.title': 'Bloccare {name}?',
  'myFriends.block.body': 'Questa persona non potrà più scriverti.',
  'myFriends.door.flame': ', una fiamma da tenere oggi',
} satisfies MyFriendsCatalog;

export default it;
