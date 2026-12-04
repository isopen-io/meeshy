/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const pt = {
  'steps.title': 'Partilhar os meus passos do dia',
  'steps.consent.what': 'O que é enviado: o número de passos e a distância do dia, arredondados (à centena de passos, aos 100 m). Nunca um trajeto, nunca uma localização, nunca um registo hora a hora.',
  'steps.consent.who': 'Para quem: todo o seu Sangue, atual e futuro. Cada pessoa pode ser excluída na própria ficha.',
  'steps.consent.duration': 'Durante quanto tempo: apenas o dia. Os passos apagam-se pouco depois da meia-noite; nada é guardado além disso.',
  'steps.consent.server': 'O Meeshy vê estes números para os transmitir: não são cifrados de ponta a ponta.',
  'steps.consent.source': 'São contados pela aplicação Meeshy do seu telemóvel, nunca por este navegador. Não é uma medição médica.',
  'steps.consent.withdraw': 'Para parar, desative aqui: os seus passos apagam-se de imediato para o seu Sangue.',
  'steps.consent.toggle': 'Aceito partilhar os meus passos do dia',
  'steps.detail.title': 'Passos de hoje',
  'steps.today': '{steps} passos hoje',
  'steps.todayWithDistance': '{steps} passos · {distance} hoje',
  'steps.spoken': '{name} deu {steps} passos hoje',
  'steps.spokenWithDistance': '{name} deu {steps} passos hoje, {distance}',
  'steps.share.title': 'Partilhar os meus passos do dia com {name}',
  'steps.share.needsConsent': 'Dê primeiro o seu consentimento no seu perfil, em «Partilhar os meus passos do dia».',
  'steps.problem.minor': 'Esta partilha está reservada a maiores de 15 anos.',
  'steps.problem.stale': 'O texto do consentimento mudou: releia-o e reative a partilha.',
  'steps.problem.busy': 'Tente novamente dentro de um momento.',
  'steps.problem.offline': 'Sem ligação: nada foi guardado.',
  'steps.problem.failed': 'Não foi possível guardar.',
} as const satisfies StepsCatalog;

export default pt;
