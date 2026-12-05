import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `pt` — mêmes clés que le français. */
const pt = {
  'myFriends.network.title': 'Minha rede',
  'myFriends.title': 'Meus amigos',
  'myFriends.section.onMeeshy': 'No Meeshy',
  'myFriends.search.label': 'Pesquisar entre meus amigos',
  'myFriends.search.empty': 'Nenhum amigo corresponde a “{query}”',
  'myFriends.empty.title': 'Ainda sem amigos no Meeshy',
  'myFriends.empty.message': 'As pessoas cujo pedido você aceita, ou que aceitam o seu, aparecem aqui.',
  'myFriends.empty.action': 'Encontrar amigos',
  'myFriends.presence.online': 'online',
  'myFriends.presence.recent': 'ativo há pouco',
} satisfies MyFriendsCatalog;

export default pt;
