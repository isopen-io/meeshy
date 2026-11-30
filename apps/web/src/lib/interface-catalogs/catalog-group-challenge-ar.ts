import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const ar = {
  'groupChallenge.section': 'تحدي المجموعة',
  'groupChallenge.intro': 'اختر التحدي الذي ستخوضه المجموعة معًا هذا الأسبوع.',
  'groupChallenge.chosen': 'تحدي الأسبوع',
  'groupChallenge.template.group-messages': 'رسائل مكتوبة',
  'groupChallenge.template.group-voice': 'رسائل صوتية',
  'groupChallenge.template.group-reactions': 'تفاعلات',
  'groupChallenge.template.group-prism': 'رسائل بلغة أخرى',
  'groupChallenge.template.unknown': 'تحدي المجموعة',
  'groupChallenge.targets': 'حصتك: {part} · معًا: {common}',
  'groupChallenge.choose': 'اختيار «{name}»',
  'groupChallenge.offline': 'غير متصل: عد إلى الاتصال لتختار.',
  'groupChallenge.refusal.not-member': 'لم تعد عضوًا في هذه المجموعة.',
  'groupChallenge.refusal.not-a-group': 'يحتاج التحدي إلى ثلاثة أعضاء على الأقل.',
  'groupChallenge.refusal.already-chosen': 'اختارت المجموعة تحدي هذا الأسبوع بالفعل.',
  'groupChallenge.refusal.not-offered': 'لم يعد هذا التحدي مقترحًا هذا الأسبوع.',
  'groupChallenge.refusal.generic': 'لم يتم الاختيار. حاول مجددًا.',
} satisfies GroupChallengeCatalog;

export default ar;
