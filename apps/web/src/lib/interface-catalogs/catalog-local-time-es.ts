/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const es = {
  'localTime.headline': 'Son las {time} para {name}',
  'localTime.detail.title': 'Hora local',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} ahora está en la hora de {city}',
  'localTime.announce.changedSomeone': 'Un Amigo ahora está en la hora de {city}',
  'localTime.global.short': 'Compartir mi hora local con mis Amigos',
  'localTime.settings.failed': 'No se pudo guardar el ajuste.',
  'localTime.settings.offline': 'Sin conexión: el ajuste no se guardó.',
} as const satisfies LocalTimeCatalog;

export default es;
