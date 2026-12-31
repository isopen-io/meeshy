import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const pt = {
  'phoneRecovery.lead': 'Receba um código por SMS.',
  'phoneRecovery.find': 'Encontrar a minha conta',
  'phoneRecovery.found': 'Conta encontrada. Escreva o utilizador e o e-mail completos para receber o código.',
  'phoneRecovery.found.username': 'Utilizador',
  'phoneRecovery.found.email': 'Endereço de e-mail',
  'phoneRecovery.found.submit': 'Receber o código',
  'phoneRecovery.sent': 'Código enviado por SMS para {phone}.',
  'phoneRecovery.code': 'Código recebido por SMS',
  'phoneRecovery.verify': 'Verificar',
  'phoneRecovery.resend': 'Reenviar o código',
  'phoneRecovery.resent': 'Código reenviado.',
  'phoneRecovery.restart': 'Mudar de número',
  'phoneRecovery.working': 'Um momento…',
  'phoneRecovery.error.notFound': 'Nenhuma conta pode ser recuperada com este número.',
  'phoneRecovery.error.mismatch': 'Estes dados não correspondem a esta conta.',
  'phoneRecovery.error.exhausted': 'Demasiadas tentativas. Aguarde {delay} antes de recomeçar.',
  'phoneRecovery.error.code': 'Código incorreto ou expirado.',
  'phoneRecovery.error.expired': 'O pedido expirou. Recomece.',
  'phoneRecovery.error.rateLimited': 'Demasiadas tentativas. Tente mais tarde.',
  'phoneRecovery.error.offline': 'Sem ligação. Verifique a rede e tente novamente.',
  'phoneRecovery.error.failed': 'Não resultou. Tente novamente.',
  'phoneRecovery.transfer.title': 'Este número pertence a outra conta',
  'phoneRecovery.transfer.body': 'Se é seu, prove-o por SMS. A outra conta deixará de ter este número para iniciar sessão, e o titular será avisado.',
  'phoneRecovery.transfer.action': 'Recuperar este número',
  'phoneRecovery.transfer.signIn': 'É a minha conta: iniciar sessão',
  'phoneRecovery.transfer.otherNumber': 'Introduzir outro número',
  'phoneRecovery.transfer.claim': 'Um número recuperado não pode acompanhar um endereço já utilizado. Introduza outro endereço.',
  'phoneRecovery.transfer.notMoved': 'A sua conta está criada, mas não foi possível recuperar este número.',
  'phoneRecovery.transfer.addNumber': 'Adicionar o meu número',
  'phoneRecovery.transfer.continue': 'Continuar',
} as const satisfies PhoneRecoveryCatalog;

export default pt;
