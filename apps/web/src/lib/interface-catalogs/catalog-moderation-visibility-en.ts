import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const en = {
  'moderationVisibility.action': 'Visibility…',
  'moderationVisibility.choose': 'Visibility',
  'moderationVisibility.title': 'Visibility: {audience}',
  'moderationVisibility.reason': 'Reason',
  'moderationVisibility.reason.optional': 'Reason (optional)',
  'moderationVisibility.reason.notice': 'With a reason, the author is told. Without one, they are not.',
  'moderationVisibility.reason.told': 'The author will be told, with or without a reason.',
  'moderationVisibility.accept': 'Accept',
  'moderationVisibility.done': 'Visibility changed.',
  'moderationVisibility.done.told': 'Visibility changed. The author has been told.',
  'moderationVisibility.failed': 'The visibility couldn’t be changed.',
} as const satisfies ModerationVisibilityCatalog;

export default en;
