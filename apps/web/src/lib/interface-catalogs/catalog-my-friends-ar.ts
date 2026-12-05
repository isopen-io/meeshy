import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `ar` — mêmes clés que le français. */
const ar = {
  'myFriends.network.title': 'شبكتي',
  'myFriends.title': 'أصدقائي',
  'myFriends.section.onMeeshy': 'على Meeshy',
  'myFriends.search.label': 'البحث بين أصدقائي',
  'myFriends.search.empty': 'لا يوجد صديق يطابق «{query}»',
  'myFriends.empty.title': 'لا أصدقاء على Meeshy بعد',
  'myFriends.empty.message': 'يظهر هنا الأشخاص الذين تقبل طلبهم أو الذين يقبلون طلبك.',
  'myFriends.empty.action': 'العثور على أصدقاء',
  'myFriends.presence.online': 'متصل الآن',
  'myFriends.presence.recent': 'نشط قبل قليل',
} satisfies MyFriendsCatalog;

export default ar;
