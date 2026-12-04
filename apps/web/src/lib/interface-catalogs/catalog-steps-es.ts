/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const es = {
  'steps.title': 'Compartir mis pasos del día',
  'steps.consent.what': 'Lo que se envía: el número de pasos y la distancia del día, redondeados (a la centena de pasos, a 100 m). Nunca un trayecto, nunca una ubicación, nunca un registro hora por hora.',
  'steps.consent.who': 'A quién: a toda tu Sangre, actual y futura. Puedes excluir a cada persona desde su ficha.',
  'steps.consent.duration': 'Cuánto tiempo: solo el día. Los pasos se borran poco después de medianoche; no se guarda nada más allá.',
  'steps.consent.server': 'Meeshy ve estos números para transmitirlos: no están cifrados de extremo a extremo.',
  'steps.consent.source': 'Los cuenta la aplicación Meeshy de tu teléfono, nunca este navegador. No es una medida médica.',
  'steps.consent.withdraw': 'Para detenerlo, desactívalo aquí: tus pasos se borran al instante para tu Sangre.',
  'steps.consent.toggle': 'Acepto compartir mis pasos del día',
  'steps.detail.title': 'Pasos de hoy',
  'steps.today': '{steps} pasos hoy',
  'steps.todayWithDistance': '{steps} pasos · {distance} hoy',
  'steps.spoken': '{name} dio {steps} pasos hoy',
  'steps.spokenWithDistance': '{name} dio {steps} pasos hoy, {distance}',
  'steps.share.title': 'Compartir mis pasos del día con {name}',
  'steps.share.needsConsent': 'Primero da tu consentimiento en tu perfil, en «Compartir mis pasos del día».',
  'steps.problem.minor': 'Este uso compartido está reservado a mayores de 15 años.',
  'steps.problem.stale': 'El texto del consentimiento ha cambiado: vuelve a leerlo y reactiva el uso compartido.',
  'steps.problem.busy': 'Inténtalo de nuevo en un momento.',
  'steps.problem.offline': 'Sin conexión: no se guardó nada.',
  'steps.problem.failed': 'No se pudo guardar.',
} as const satisfies StepsCatalog;

export default es;
