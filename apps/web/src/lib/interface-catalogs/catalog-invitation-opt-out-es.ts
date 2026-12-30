import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const es = {
  'invitationOptOut.title': '¿No quieres recibir más invitaciones?',
  'invitationOptOut.body': 'Nadie podrá volver a invitar a esta dirección de correo a Meeshy.',
  'invitationOptOut.action': 'No invitarme más',
  'invitationOptOut.working': 'Cancelando la suscripción…',
  'invitationOptOut.done.title': 'Listo',
  'invitationOptOut.done.body': 'Esta dirección no recibirá más invitaciones de Meeshy.',
  'invitationOptOut.invalid': 'Este enlace está incompleto o no es válido. Ábrelo desde el correo de invitación.',
} as const satisfies InvitationOptOutCatalog;

export default es;
