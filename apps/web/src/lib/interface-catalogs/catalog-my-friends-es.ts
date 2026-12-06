import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `es` — mêmes clés que le français. */
const es = {
  'myFriends.title': 'Mis amigos',
  'myFriends.section.onMeeshy': 'En Meeshy',
  'myFriends.search.label': 'Buscar entre mis amigos',
  'myFriends.search.empty': 'Ningún amigo coincide con «{query}»',
  'myFriends.empty.title': 'Aún no tienes amigos en Meeshy',
  'myFriends.empty.message': 'Las personas cuya solicitud aceptas, o que aceptan la tuya, aparecen aquí.',
  'myFriends.empty.action': 'Buscar amigos',
  'myFriends.presence.online': 'en línea',
  'myFriends.presence.away': 'en pausa',
  'myFriends.rail.label': 'Secciones de la vista Amigos',
  'myFriends.rail.all': 'Todo',
  'myFriends.index.label': 'Índice alfabético',
  'myFriends.index.others': 'Otros',
  'myFriends.row.flame.one': 'Llama de {count} día',
  'myFriends.row.flame.other': 'Llama de {count} días',
  'myFriends.row.circle': 'círculo {level}',
  'myFriends.preview.label': 'Vista previa de {name}',
  'myFriends.preview.battery': 'Batería {level} %',
  'myFriends.menu.write': 'Escribir',
  'myFriends.menu.call': 'Llamar',
  'myFriends.menu.circle': 'Ver nuestro círculo',
  'myFriends.menu.block': 'Bloquear',
  'myFriends.block.title': '¿Bloquear a {name}?',
  'myFriends.block.body': 'Esta persona ya no podrá escribirte.',
  'myFriends.door.flame': ', una llama que mantener hoy',
} satisfies MyFriendsCatalog;

export default es;
