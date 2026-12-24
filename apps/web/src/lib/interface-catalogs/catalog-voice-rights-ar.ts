/**
 * LES DROITS DE SA VOIX (#16419), ARABE : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const ar = {
  'voiceRights.title': 'الصوت',
  'voiceRights.intro': 'اختر ما يمكن لـ Meeshy فعله برسائلك الصوتية.',
  'voiceRights.orientation': 'احتفظ بصوتك في رسائلك المترجمة.',
  'voiceRights.manage': 'إدارة',
  'voiceRights.right.voice-transcription': 'تفريغ رسائلي الصوتية نصيًا',
  'voiceRights.caption.voice-transcription': 'يظهر نص رسائلك الصوتية مترجمًا لدى كل مستلم.',
  'voiceRights.right.voice-translation': 'ترجمة رسائلي الصوتية إلى صوت',
  'voiceRights.caption.voice-translation': 'تُسمع رسائلك الصوتية بلغة كل مستلم.',
  'voiceRights.right.voice-cloning': 'الاحتفاظ بصوتي في الترجمات',
  'voiceRights.caption.voice-cloning': 'تستخدم الرسائل الصوتية المترجمة صوتك أنت.',
  'voiceRights.loading': 'جارٍ التحميل…',
  'voiceRights.unavailable': 'تعذّرت قراءة حقوقك الصوتية.',
  'voiceRights.retry': 'إعادة المحاولة',
  'voiceRights.refused': 'لم يُحفظ التغيير.',
  'voiceRights.offline': 'غير متصل: لم يُرسل التغيير.',
  'voiceRights.ageRequired': 'استنساخ الصوت مخصص لمن بلغوا 18 عامًا فأكثر.',
  'voiceRights.notice.message': 'فعّل الموافقة الصوتية لكي تُفرَّغ رسائلك الصوتية نصيًا وتُترجم.',
  'voiceRights.notice.action': 'إعداد صوتي',
  'voiceRights.invite.title': 'هل تريد تفريغ رسائلك الصوتية وترجمتها؟',
  'voiceRights.invite.body': 'اسمح بمعالجة صوتك لكي تُفرَّغ رسائلك الصوتية نصيًا وتُترجم. لا يؤدي ذلك إلى تفعيل استنساخ صوتك.',
  'voiceRights.invite.accept': 'تفعيل',
  'voiceRights.invite.later': 'لاحقًا',
  'voiceRights.invite.failed': 'لم تُحفظ موافقتك. أُرسلت رسالتك الصوتية دون تفريغ.',
} as const satisfies VoiceRightsCatalog;

export default ar;
