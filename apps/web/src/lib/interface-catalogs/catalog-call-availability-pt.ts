/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const pt = {
  'callAvailability.title': 'Disponível para uma ligação',
  'callAvailability.explain': 'Seus Amigos veem isso, e cada um pode ser excluído pela ficha dele. Desliga sozinho.',
  'callAvailability.hour': '1 hora',
  'callAvailability.hour.label': 'Disponível para uma ligação por 1 hora',
  'callAvailability.evening': 'Hoje à noite',
  'callAvailability.evening.label': 'Disponível para uma ligação até meia-noite',
  'callAvailability.mine': 'Disponível até {time}',
  'callAvailability.stop': 'Não disponível',
  'callAvailability.stopped': 'Você não está mais disponível para uma ligação.',
  'callAvailability.until': 'Disponível para uma ligação até {time}',
  'callAvailability.announce': '{name} está disponível para uma ligação',
  'callAvailability.announceSomeone': 'Um Amigo está disponível para uma ligação',
  'callAvailability.share.title': 'Mostrar quando estou disponível para uma ligação',
  'callAvailability.share.explain': 'Desligado, {name} não vê mais quando você está disponível para uma ligação.',
  'callAvailability.problem.busy': 'Tente de novo em instantes.',
  'callAvailability.problem.offline': 'Sem conexão: nada foi salvo.',
  'callAvailability.problem.failed': 'Não foi possível salvar.',
} as const satisfies CallAvailabilityCatalog;

export default pt;
