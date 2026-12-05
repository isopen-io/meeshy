import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const arContactDiscovery = {
  'settings.privacy.hide_from_search': 'إخفاء رقمي وبريدي الإلكتروني',
  'settings.privacy.hide_from_search.info':
    'لن يجدك جهات اتصالك عبر رقمك أو بريدك الإلكتروني، ولن يتم إعلامهم بانضمامك.',
  'settings.privacy.notify_contacts_on_return': 'الإعلان عن عودتي',
  'settings.privacy.notify_contacts_on_return.info':
    'يرى أصدقاؤك ومن لديهم رقمك أو بريدك الإلكتروني «كان على Meeshy مؤخرًا»، كل 3 ساعات على الأكثر.',
  'settings.privacy.notify_contacts_on_return.question': 'وماذا لو كانت حالة اتصالي مخفية؟',
  'settings.privacy.notify_contacts_on_return.more': 'لا يُعلَن عن عودتك أبدًا.',
  'settings.notif.contact_activity': 'عودة جهة اتصال',
  'settings.notif.contact_activity.info': 'إشعار عند عودة أحد جهات اتصالك إلى Meeshy.',
  'settings.notif.blood_proximity': 'أحد من دمي قريب',
  'settings.notif.blood_proximity.info': 'إشعار عندما يقترب أحد من دمك، لتريا بعضكما على الخريطة.',
  'settings.notif.bring': 'تلقي Bring',
  'settings.notif.bring.info':
    'يمكن لأحد المقرّبين أن يجعل هاتفك يرنّ في حالة طوارئ قصوى، حتى في الوضع الصامت.',
  'settings.notif.bring.question': 'ماذا يحدث إذا أوقفته؟',
  'settings.notif.bring.more': 'عند الإيقاف، لا يمكن لأحد أن يجعل هاتفك يرنّ.',
  'settings.notif.together': 'تلقي دعوات «معًا»',
  'settings.notif.together.info':
    'يمكن لشخص مقرّب أن يدعوك للمشاهدة أو الاستماع معًا. عند الإيقاف، لن يعود بإمكانه ذلك.',
  'settings.notif.talkie': 'تلقي جهاز اللاسلكي',
  'settings.notif.talkie.info':
    'يمكن لشخص مقرّب أن يتحدث إليك مباشرة دون أن تردّ. عند الإيقاف، لن يعود بإمكانه ذلك.',
} satisfies ContactDiscoveryCatalogSlice;

export default arContactDiscovery;
