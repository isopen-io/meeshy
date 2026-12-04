/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const es = {
  'callAvailability.title': 'Disponible para una llamada',
  'callAvailability.explain': 'Tus Amigos lo ven, y cada uno puede quedar excluido desde su ficha. Se apaga solo.',
  'callAvailability.hour': '1 hora',
  'callAvailability.hour.label': 'Disponible para una llamada durante 1 hora',
  'callAvailability.evening': 'Esta noche',
  'callAvailability.evening.label': 'Disponible para una llamada hasta medianoche',
  'callAvailability.mine': 'Disponible hasta las {time}',
  'callAvailability.stop': 'Ya no disponible',
  'callAvailability.stopped': 'Ya no estás disponible para una llamada.',
  'callAvailability.until': 'Disponible para una llamada hasta las {time}',
  'callAvailability.announce': '{name} está disponible para una llamada',
  'callAvailability.announceSomeone': 'Un Amigo está disponible para una llamada',
  'callAvailability.share.title': 'Mostrarle cuándo estoy disponible para una llamada',
  'callAvailability.share.explain': 'Si lo desactivas, {name} ya no ve cuándo estás disponible para una llamada.',
  'callAvailability.problem.busy': 'Inténtalo de nuevo en un momento.',
  'callAvailability.problem.offline': 'Sin conexión: no se ha guardado nada.',
  'callAvailability.problem.failed': 'No se ha podido guardar.',
} as const satisfies CallAvailabilityCatalog;

export default es;
