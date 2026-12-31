import type { DeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';

/** The on-device translation (#9898) — see `catalog-device-translation-fr.ts`. */
const arDeviceTranslation = {
  'settings.auto_translation': 'الترجمة تلقائيًا إلى {language}',
  'settings.auto_translation.info': 'قد تحتوي الترجمة على أخطاء. النص الأصلي دائمًا على بُعد لمسة.',
  'settings.device_translation': 'الترجمة على هذا الجهاز',
  'settings.device_translation.summary': 'تُترجَم الرسائل هنا بنموذج يُنزَّل مرة واحدة فقط.',
  'settings.device_translation.info': 'تُترجَم الرسائل هنا بنموذج يُنزَّل مرة واحدة فقط، بحجم نحو 110 ميغابايت لكل زوج من اللغات. اللغات المدعومة: الفرنسية والإنجليزية والإسبانية والبرتغالية والألمانية والإيطالية والعربية. تبقى اللغات الأخرى مترجمة من الخادم، في المحادثات غير المشفّرة من طرف إلى طرف. يُشارَك ما يترجمه هذا الجهاز مع بقية أعضاء المحادثة، ما لم تكن إيصالات القراءة معطّلة.',
  'settings.device_translation.question': 'ماذا تفعل الترجمة على هذا الجهاز؟',
  'settings.section.messages': 'الرسائل',
  'settings.suggested_replies': 'ردود مقترحة',
  'settings.suggested_replies.question': 'ماذا تفعل الردود المقترحة؟',
  'settings.suggested_replies.info': 'تُنشأ الاقتراحات وتُمحى على هذا الجهاز، ولا يخرج منه شيء.',
} satisfies DeviceTranslationCatalog;

export default arDeviceTranslation;
