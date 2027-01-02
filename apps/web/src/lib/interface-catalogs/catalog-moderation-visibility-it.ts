import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const it = {
  'moderationVisibility.action': 'Visibilità…',
  'moderationVisibility.choose': 'Visibilità',
  'moderationVisibility.title': 'Visibilità: {audience}',
  'moderationVisibility.reason': 'Motivo',
  'moderationVisibility.reason.optional': 'Motivo (facoltativo)',
  'moderationVisibility.reason.notice': 'Con un motivo, l’autore viene avvisato. Senza motivo, no.',
  'moderationVisibility.reason.told': 'L’autore verrà avvisato, con o senza motivo.',
  'moderationVisibility.accept': 'Accetta',
  'moderationVisibility.done': 'Visibilità modificata.',
  'moderationVisibility.done.told': 'Visibilità modificata. L’autore è stato avvisato.',
  'moderationVisibility.failed': 'Impossibile modificare la visibilità.',
} as const satisfies ModerationVisibilityCatalog;

export default it;
