import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const ar = {
  'invitationOptOut.title': 'ألا تريد تلقي دعوات بعد الآن؟',
  'invitationOptOut.body': 'لن يتمكن أحد من دعوة هذا البريد الإلكتروني إلى Meeshy بعد الآن.',
  'invitationOptOut.action': 'لا تدعوني بعد الآن',
  'invitationOptOut.working': 'جارٍ إلغاء الاشتراك…',
  'invitationOptOut.done.title': 'تم إلغاء الاشتراك',
  'invitationOptOut.done.body': 'لن يتلقى هذا العنوان دعوات Meeshy بعد الآن.',
  'invitationOptOut.invalid': 'هذا الرابط غير مكتمل أو غير صالح. افتحه من رسالة الدعوة.',
} as const satisfies InvitationOptOutCatalog;

export default ar;
