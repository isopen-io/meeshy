import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const de = {
  'moderationVisibility.action': 'Sichtbarkeit…',
  'moderationVisibility.choose': 'Sichtbarkeit',
  'moderationVisibility.title': 'Sichtbarkeit: {audience}',
  'moderationVisibility.reason': 'Grund',
  'moderationVisibility.reason.optional': 'Grund (optional)',
  'moderationVisibility.reason.notice': 'Mit einem Grund wird der Autor informiert. Ohne Grund nicht.',
  'moderationVisibility.reason.told': 'Der Autor wird informiert, mit oder ohne Grund.',
  'moderationVisibility.accept': 'Annehmen',
  'moderationVisibility.done': 'Sichtbarkeit geändert.',
  'moderationVisibility.done.told': 'Sichtbarkeit geändert. Der Autor wurde informiert.',
  'moderationVisibility.failed': 'Die Sichtbarkeit konnte nicht geändert werden.',
} as const satisfies ModerationVisibilityCatalog;

export default de;
