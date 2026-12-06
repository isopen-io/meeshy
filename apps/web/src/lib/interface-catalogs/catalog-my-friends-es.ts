import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `es` — mêmes clés que le français. */
const es = {
  'myFriends.network.title': 'Mi red',
  'myFriends.title': 'Mis amigos',
  'myFriends.section.onMeeshy': 'En Meeshy',
  'myFriends.search.label': 'Buscar entre mis amigos',
  'myFriends.search.empty': 'Ningún amigo coincide con «{query}»',
  'myFriends.empty.title': 'Aún no tienes amigos en Meeshy',
  'myFriends.empty.message': 'Las personas cuya solicitud aceptas, o que aceptan la tuya, aparecen aquí.',
  'myFriends.empty.action': 'Buscar amigos',
  'myFriends.presence.online': 'en línea',
  'myFriends.presence.recent': 'activo hace poco',
} satisfies MyFriendsCatalog;

export default es;
