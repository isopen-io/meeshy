import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const pt = {
  'invitationOptOut.title': 'Não quer receber mais convites?',
  'invitationOptOut.body': 'Ninguém poderá voltar a convidar este endereço de e-mail para o Meeshy.',
  'invitationOptOut.action': 'Não me convidar mais',
  'invitationOptOut.working': 'Cancelando a inscrição…',
  'invitationOptOut.done.title': 'Tudo certo',
  'invitationOptOut.done.body': 'Este endereço não receberá mais convites do Meeshy.',
  'invitationOptOut.invalid': 'Este link está incompleto ou não é válido. Abra-o a partir do e-mail de convite.',
} as const satisfies InvitationOptOutCatalog;

export default pt;
