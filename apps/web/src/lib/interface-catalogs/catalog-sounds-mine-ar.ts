import type { SoundsMineCatalog } from '@/lib/i18n-sounds-mine-catalog';

/** « MES SONS » (#9848) — voir le doc-comment de `catalog-sounds-mine-fr.ts`. */
const ar = {
  'soundsMine.title': 'أصواتي',
  'soundsMine.back': 'العودة إلى الإعدادات',
  'soundsMine.empty.title': 'لا يوجد صوت',
  'soundsMine.empty.subtitle': 'ستظهر هنا الأصوات التي ترفعها أو التي تُستخرج من مقاطع الفيديو الخاصة بك.',
  'soundsMine.empty.question': 'من أين تأتي أصواتي؟',
  'soundsMine.error.title': 'تعذّر تحميل أصواتك',
  'soundsMine.untitled': 'صوت أصلي',
  'soundsMine.posts.one': 'منشور واحد ({count})',
  'soundsMine.posts.other': '{count} منشورات',
  'soundsMine.action.remove': 'إزالة من مكتبتي',
  'soundsMine.remove.title': 'إزالة هذا الصوت من مكتبتك؟',
  'soundsMine.remove.confirm': 'إزالة',
  'soundsMine.remove.body.unused': 'سيختفي هذا الصوت من مكتبتك ولن يمكن إضافته إلى أي منشور.',
  'soundsMine.remove.body.one': 'لا يزال منشور واحد ({count}) يستخدمه وسيواصل تشغيله. سيختفي من مكتبتك ولن يمكن إضافته إلى منشور جديد.',
  'soundsMine.remove.body.other': 'لا تزال {count} منشورات تستخدمه وستواصل تشغيله. سيختفي من مكتبتك ولن يمكن إضافته إلى منشور جديد.',
  'soundsMine.remove.success': 'تمت إزالة الصوت من مكتبتك',
  'soundsMine.remove.failure': 'تعذّرت إزالة الصوت. حاول مرة أخرى.',
  'soundsMine.offline': 'غير متصل — يمكنك الإزالة أو إعادة التسمية عند عودة الشبكة.',
  'soundsMine.preview.play': 'استماع',
  'soundsMine.preview.stop': 'إيقاف',
  'soundsMine.preview.preparing': 'جارٍ التحضير…',
  'soundsMine.preview.failure': 'لا يمكن تشغيل هذا الصوت.',
  'soundsMine.action.rename': 'إعادة التسمية',
  'soundsMine.rename.field': 'عنوان الصوت',
  'soundsMine.rename.public': 'مرئي للجميع',
  'soundsMine.rename.failure': 'تعذّرت إعادة تسمية الصوت. حاول مرة أخرى.',
  'soundsMine.plays.one': '{count} تشغيل',
  'soundsMine.plays.other': '{count} تشغيلات',
} satisfies SoundsMineCatalog;

export default ar;
