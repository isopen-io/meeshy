import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const ar = {
  'moderationVisibility.action': 'مستوى الظهور…',
  'moderationVisibility.choose': 'مستوى الظهور',
  'moderationVisibility.title': 'مستوى الظهور: {audience}',
  'moderationVisibility.reason': 'السبب',
  'moderationVisibility.reason.optional': 'السبب (اختياري)',
  'moderationVisibility.reason.notice': 'مع ذكر سبب، يُبلَّغ صاحب المحتوى. ومن دون سبب، لا يُبلَّغ.',
  'moderationVisibility.reason.told': 'سيُبلَّغ صاحب المحتوى، مع ذكر سبب أو من دونه.',
  'moderationVisibility.accept': 'قبول',
  'moderationVisibility.done': 'تم تغيير مستوى الظهور.',
  'moderationVisibility.done.told': 'تم تغيير مستوى الظهور. أُبلغ صاحب المحتوى.',
  'moderationVisibility.failed': 'تعذّر تغيير مستوى الظهور.',
} as const satisfies ModerationVisibilityCatalog;

export default ar;
