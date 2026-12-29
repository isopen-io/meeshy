import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const it = {
  'invitationOptOut.title': 'Non vuoi più ricevere inviti?',
  'invitationOptOut.body': 'Nessuno potrà più invitare questo indirizzo e-mail su Meeshy.',
  'invitationOptOut.action': 'Non invitarmi più',
  'invitationOptOut.working': 'Annullamento…',
  'invitationOptOut.done.title': 'Fatto',
  'invitationOptOut.done.body': 'Questo indirizzo non riceverà più inviti da Meeshy.',
  'invitationOptOut.invalid': 'Questo link è incompleto o non valido. Aprilo dall’e-mail di invito.',
} as const satisfies InvitationOptOutCatalog;

export default it;
