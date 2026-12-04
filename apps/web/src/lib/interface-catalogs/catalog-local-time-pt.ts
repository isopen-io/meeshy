/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const pt = {
  'localTime.headline': 'São {time} para {name}',
  'localTime.detail.title': 'Hora local',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} agora está no horário de {city}',
  'localTime.announce.changedSomeone': 'Um Amigo agora está no horário de {city}',
  'localTime.global.short': 'Partilhar a minha hora local com os meus Amigos',
  'localTime.settings.failed': 'Não foi possível salvar o ajuste.',
  'localTime.settings.offline': 'Offline: o ajuste não foi salvo.',
} as const satisfies LocalTimeCatalog;

export default pt;
