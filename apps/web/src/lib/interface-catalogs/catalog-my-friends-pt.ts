import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `pt` — mêmes clés que le français. */
const pt = {
  'myFriends.title': 'Meus amigos',
  'myFriends.section.onMeeshy': 'No Meeshy',
  'myFriends.search.label': 'Pesquisar entre meus amigos',
  'myFriends.search.empty': 'Nenhum amigo corresponde a “{query}”',
  'myFriends.empty.title': 'Ainda sem amigos no Meeshy',
  'myFriends.empty.message': 'As pessoas cujo pedido você aceita, ou que aceitam o seu, aparecem aqui.',
  'myFriends.empty.action': 'Encontrar amigos',
  'myFriends.presence.online': 'online',
  'myFriends.presence.away': 'em pausa',
  'myFriends.rail.label': 'Seções da vista Amigos',
  'myFriends.rail.all': 'Tudo',
  'myFriends.index.label': 'Índice alfabético',
  'myFriends.index.others': 'Outros',
  'myFriends.row.flame.one': 'Chama de {count} dia',
  'myFriends.row.flame.other': 'Chama de {count} dias',
  'myFriends.row.circle': 'círculo {level}',
  'myFriends.preview.label': 'Prévia de {name}',
  'myFriends.preview.battery': 'Bateria {level} %',
  'myFriends.menu.write': 'Escrever',
  'myFriends.menu.call': 'Ligar',
  'myFriends.menu.circle': 'Ver nosso círculo',
  'myFriends.menu.block': 'Bloquear',
  'myFriends.block.title': 'Bloquear {name}?',
  'myFriends.block.body': 'Essa pessoa não poderá mais te escrever.',
  'myFriends.door.flame': ', uma chama para manter hoje',
} satisfies MyFriendsCatalog;

export default pt;
