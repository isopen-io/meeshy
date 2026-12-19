/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const pt = {
  'unwell.title': 'Avisar meu Sangue se eu não estiver bem',
  'unwell.consent.what': 'O que é enviado: um alerta «precisa de você» e, no Meeshy, «não está bem desde as 14:10». Nunca um texto livre, nunca uma medição.',
  'unwell.consent.who': 'Para quem: todo o seu Sangue, atual e futuro. Cada pessoa pode ser excluída na própria ficha.',
  'unwell.consent.duration': 'Por quanto tempo: no máximo 12 horas, ou até «Estou melhor». Nada é guardado depois.',
  'unwell.consent.server': 'O Meeshy vê este sinal para entregá-lo: ele não é criptografado de ponta a ponta.',
  'unwell.consent.emergency': 'Em caso de emergência, ligue para o 112.',
  'unwell.consent.withdraw': 'Para parar, desative aqui: o estado é apagado na hora para o seu Sangue.',
  'unwell.consent.toggle': 'Aceito avisar meu Sangue',
  'unwell.declare': 'Não estou bem',
  'unwell.declare.needsConsent': 'Primeiro ative o consentimento acima.',
  'unwell.better': 'Estou melhor',
  'unwell.sent': 'Seu Sangue foi avisado às {time}',
  'unwell.sentCount': 'Pessoas avisadas: {count}',
  'unwell.betterSent': 'Anotado: o alerta foi retirado.',
  'unwell.detail.title': 'Não está bem',
  'unwell.detail.since': 'Não está bem desde as {time}',
  'unwell.announce.declared': '{name} não está bem',
  'unwell.announce.declaredSomeone': 'Uma pessoa do seu Sangue não está bem',
  'unwell.share.title': 'Avisar se eu não estiver bem',
  'unwell.share.explain': '{name} recebe um alerta quando você diz «Não estou bem».',
  'unwell.share.needsConsent': 'Primeiro dê seu consentimento no perfil, em «Avisar meu Sangue se eu não estiver bem».',
  'unwell.problem.minor': 'Este alerta é para pessoas com 15 anos ou mais. Para pedir ajuda, escreva para alguém próximo numa conversa.',
  'unwell.problem.stale': 'O texto do consentimento mudou: leia de novo e reative o alerta.',
  'unwell.problem.consentRequired': 'Seu consentimento é necessário: ative-o acima.',
  'unwell.problem.busy': 'Tente de novo em instantes.',
  'unwell.problem.offline': 'Sem conexão: nada foi enviado.',
  'unwell.problem.failed': 'Não foi possível salvar.',
} as const satisfies UnwellCatalog;

export default pt;
