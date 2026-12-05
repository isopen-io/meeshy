/**
 * « QUI EST PRÉVENU » (#14063), ARABE : la section de Réglages ›
 * Notifications. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
import type { CircleNotifyCatalog } from '../i18n-circle-notify-catalog';

const ar = {
  'circleNotify.title': 'من يتلقى الإشعار',
  'circleNotify.intro': 'اختر، لكل إجراء، أي دائرة من محيطك تتلقى إشعارًا.',
  'circleNotify.family.publication': 'منشوراتي',
  'circleNotify.family.onMyContent': 'نشاط الآخرين على محتواي',
  'circleNotify.family.elsewhere': 'نشاطي في أماكن أخرى',
  'circleNotify.summary.mixed': 'حسب الإجراء',
  'circleNotify.action.post': 'منشور',
  'circleNotify.action.reel': 'ريل',
  'circleNotify.action.story': 'قصة',
  'circleNotify.action.mood': 'مزاج',
  'circleNotify.action.repost': 'إعادة نشر',
  'circleNotify.action.share': 'مشاركة',
  'circleNotify.action.comment': 'تعليق',
  'circleNotify.action.reaction': 'تفاعل',
  'circleNotify.action.quote': 'اقتباس',
  'circleNotify.action.reference': 'إشارة مرجعية',
  'circleNotify.action.mention': 'إشارة',
  'circleNotify.choice.NOBODY': 'لا أحد',
  'circleNotify.explain.NOBODY': 'لا يتلقى أحد من محيطك إشعارًا.',
  'circleNotify.explain.COMMUNITY': 'كل روابطك، من الدم إلى المعارف، وأعضاء المجتمعات التي تشاركها.',
  'circleNotify.explain.PUBLIC': 'الأشخاص أنفسهم كما في المجتمع: لا يوجد متابعون في Meeshy، ولا يتلقى أي غريب إشعارًا.',
  'circleNotify.loading': 'جارٍ التحميل…',
  'circleNotify.unavailable': 'تعذّرت قراءة هذه الإعدادات.',
  'circleNotify.retry': 'إعادة المحاولة',
  'settings.notif.push': 'الإشعارات الفورية',
  'settings.notif.email': 'البريد الإلكتروني',
  'settings.notif.general': 'عام',
  'settings.privacy.visibility': 'الظهور',
  'settings.privacy.calls': 'المكالمات',
  'settings.privacy.encryption': 'التشفير',
  'settings.privacy.e2ee_devices': 'أجهزتي المشفّرة',
  'settings.notif.messages': 'الرسائل',
  'settings.notif.contacts_groups': 'جهات الاتصال والمجموعات',
  'settings.privacy.notify_contacts_on_return.question': 'وماذا لو كانت حالة اتصالي مخفية؟',
  'settings.privacy.notify_contacts_on_return.more': 'لا يُعلَن عن عودتك أبدًا.',
  'settings.notif.bring.question': 'ماذا يحدث إذا أوقفته؟',
  'settings.notif.bring.more': 'عند الإيقاف، لا يمكن لأحد أن يجعل هاتفك يرنّ.',
  'settings.notif.together.question': 'ماذا يحدث إذا أوقفته؟',
  'settings.notif.together.more': 'عند الإيقاف، لن يعود بإمكانه ذلك.',
  'settings.notif.talkie.question': 'ماذا يحدث إذا أوقفته؟',
  'settings.notif.talkie.more': 'عند الإيقاف، لن يعود بإمكانه ذلك.',
  'settings.privacy.encryption.summary': 'تختاره لكل محادثة على حدة ولا يمكن التراجع عنه.',
  'settings.privacy.encryption.question': 'ماذا يتغير عندما تكون المحادثة مشفّرة؟',
  'settings.privacy.encryption.note': 'لا يرى الخادم النص الصريح أبدًا: تتم الترجمة على جهازك، وتغيب الميزات التي تتطلب قراءة الرسالة. تُرفض الرسالة غير المشفّرة.',
  'settings.privacy.data': 'البيانات',
  'settings.privacy.analytics': 'التحليلات',
  'settings.privacy.analytics.question': 'ماذا تقيس التحليلات؟',
  'settings.privacy.analytics.info': 'قياسات استخدام مجهولة: الشاشات المفتوحة والميزات المستخدمة والأعطال. لا محتوى رسائلك ولا جهات اتصالك أبدًا. يسري الإعداد فورًا.',
} as const satisfies CircleNotifyCatalog;

export default ar;
