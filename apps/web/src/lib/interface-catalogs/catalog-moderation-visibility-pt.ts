import type { ModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';

const pt = {
  'moderationVisibility.action': 'Visibilidade…',
  'moderationVisibility.choose': 'Visibilidade',
  'moderationVisibility.title': 'Visibilidade: {audience}',
  'moderationVisibility.reason': 'Motivo',
  'moderationVisibility.reason.optional': 'Motivo (opcional)',
  'moderationVisibility.reason.notice': 'Com um motivo, o autor é avisado. Sem motivo, não.',
  'moderationVisibility.reason.told': 'O autor será avisado, com ou sem motivo.',
  'moderationVisibility.accept': 'Aceitar',
  'moderationVisibility.done': 'Visibilidade alterada.',
  'moderationVisibility.done.told': 'Visibilidade alterada. O autor foi avisado.',
  'moderationVisibility.failed': 'Não foi possível alterar a visibilidade.',
} as const satisfies ModerationVisibilityCatalog;

export default pt;
