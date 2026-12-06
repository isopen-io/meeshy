import type { MyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

/** « MES AMIS » (#21589), langue `ar` — mêmes clés que le français. */
const ar = {
  'myFriends.title': 'أصدقائي',
  'myFriends.section.onMeeshy': 'على Meeshy',
  'myFriends.search.label': 'البحث بين أصدقائي',
  'myFriends.search.empty': 'لا يوجد صديق يطابق «{query}»',
  'myFriends.empty.title': 'لا أصدقاء على Meeshy بعد',
  'myFriends.empty.message': 'يظهر هنا الأشخاص الذين تقبل طلبهم أو الذين يقبلون طلبك.',
  'myFriends.empty.action': 'العثور على أصدقاء',
  'myFriends.presence.online': 'متصل الآن',
  'myFriends.presence.away': 'غائب حاليًا',
  'myFriends.rail.label': 'أقسام عرض الأصدقاء',
  'myFriends.rail.all': 'الكل',
  'myFriends.index.label': 'فهرس أبجدي',
  'myFriends.index.others': 'أخرى',
  'myFriends.row.flame.one': 'شعلة منذ {count} يوم',
  'myFriends.row.flame.other': 'شعلة منذ {count} أيام',
  'myFriends.row.circle': 'دائرة {level}',
  'myFriends.preview.label': 'معاينة {name}',
  'myFriends.preview.battery': 'البطارية {level}٪',
  'myFriends.menu.write': 'اكتب',
  'myFriends.menu.call': 'اتصل',
  'myFriends.menu.circle': 'عرض دائرتنا',
  'myFriends.menu.block': 'حظر',
  'myFriends.block.title': 'حظر {name}؟',
  'myFriends.block.body': 'لن يتمكن هذا الشخص من مراسلتك بعد الآن.',
  'myFriends.door.flame': '، شعلة يجب الحفاظ عليها اليوم',
} satisfies MyFriendsCatalog;

export default ar;
