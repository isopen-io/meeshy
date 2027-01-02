import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const es = {
  'moderationVisibility.action': 'Visibilidad…',
  'moderationVisibility.choose': 'Visibilidad',
  'moderationVisibility.title': 'Visibilidad: {audience}',
  'moderationVisibility.reason': 'Motivo',
  'moderationVisibility.reason.optional': 'Motivo (opcional)',
  'moderationVisibility.reason.notice': 'Con un motivo, se avisa al autor. Sin motivo, no.',
  'moderationVisibility.reason.told': 'Se avisará al autor, con o sin motivo.',
  'moderationVisibility.accept': 'Aceptar',
  'moderationVisibility.done': 'Visibilidad cambiada.',
  'moderationVisibility.done.told': 'Visibilidad cambiada. Se ha avisado al autor.',
  'moderationVisibility.failed': 'No se pudo cambiar la visibilidad.',
} as const satisfies ModerationVisibilityCatalog;

export default es;
