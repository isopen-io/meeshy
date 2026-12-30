import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const pt = {
  'identity.username.title': 'Mudar de utilizador',
  'identity.username.new': 'Novo utilizador',
  'identity.username.rule': 'De {min} a {max} caracteres: letras sem acento, algarismos, - e _. Uma mudança a cada 30 dias.',
  'identity.email.title': 'Mudar de e-mail',
  'identity.email.new': 'Novo e-mail',
  'identity.phone.title': 'Mudar de número',
  'identity.phone.new': 'Novo número',
  'identity.phone.hint': 'Com o indicativo do país, por exemplo +351.',
  'identity.password': 'Palavra-passe atual',
  'identity.password.forgot': 'Esqueceu-se da palavra-passe?',
  'identity.send.email': 'Enviar o link',
  'identity.send.phone': 'Enviar o código',
  'identity.code': 'Código recebido por SMS',
  'identity.verify': 'Verificar',
  'identity.resend': 'Reenviar',
  'identity.resent': 'Reenviado agora mesmo.',
  'identity.edit': 'Alterar',
  'identity.sent.email': 'Abra o link enviado para {value}. Até lá, o seu endereço atual mantém-se.',
  'identity.sent.phone': 'Código enviado para {value}. Até lá, o seu número atual mantém-se.',
  'identity.error.wrongPassword': 'Palavra-passe incorreta.',
  'identity.error.unchanged': 'Já é o seu.',
  'identity.error.taken': 'Indisponível. Escolha outro.',
  'identity.error.domain': 'Este fornecedor de e-mail não é aceite.',
  'identity.error.code': 'Código incorreto.',
  'identity.error.expired': 'Este código expirou. Reenvie-o.',
  'identity.error.noPending': 'Nenhuma mudança pendente. Recomece.',
  'identity.error.invalid': 'Verifique este campo.',
  'identity.error.signedOut': 'Inicie sessão novamente para continuar.',
  'identity.error.rateLimited': 'Demasiadas tentativas. Tente mais tarde.',
  'identity.error.offline': 'Sem ligação. Verifique a rede e tente novamente.',
  'identity.error.unavailable': 'A mudança não foi concluída. Tente novamente.',
  'identity.error.nextChange': 'Próxima mudança possível em {date}.',
} as const satisfies IdentityCatalog;

export default pt;
