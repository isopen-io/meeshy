import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `it` — mêmes clés que le français. */
const it = {
  'myFriends.network.title': 'La mia rete',
  'myFriends.title': 'I miei amici',
  'myFriends.section.onMeeshy': 'Su Meeshy',
  'myFriends.search.label': 'Cerca tra i miei amici',
  'myFriends.search.empty': 'Nessun amico corrisponde a «{query}»',
  'myFriends.empty.title': 'Ancora nessun amico su Meeshy',
  'myFriends.empty.message': 'Qui compaiono le persone di cui accetti la richiesta o che accettano la tua.',
  'myFriends.empty.action': 'Trova amici',
  'myFriends.presence.online': 'online',
  'myFriends.presence.recent': 'attivo da poco',
} satisfies MyFriendsCatalog;

export default it;
