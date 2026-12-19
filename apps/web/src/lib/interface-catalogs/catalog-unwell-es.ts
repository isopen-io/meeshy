/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const es = {
  'unwell.title': 'Avisar a mi Sangre si no me siento bien',
  'unwell.consent.what': 'Qué se envía: una alerta «te necesita» y, en Meeshy, «no se siente bien desde las 14:10». Nunca un texto libre, nunca una medición.',
  'unwell.consent.who': 'A quién: a toda tu Sangre, actual y futura. Puedes excluir a cada persona desde su ficha.',
  'unwell.consent.duration': 'Cuánto tiempo: 12 horas como máximo, o hasta «Ya estoy mejor». Después no se guarda nada.',
  'unwell.consent.server': 'Meeshy ve esta señal para transmitirla: no está cifrada de extremo a extremo.',
  'unwell.consent.emergency': 'En caso de emergencia, llama al 112.',
  'unwell.consent.withdraw': 'Para detenerlo, desactívalo aquí: el estado se borra al instante para tu Sangre.',
  'unwell.consent.toggle': 'Acepto avisar a mi Sangre',
  'unwell.declare': 'No me siento bien',
  'unwell.declare.needsConsent': 'Primero activa el consentimiento de arriba.',
  'unwell.better': 'Ya estoy mejor',
  'unwell.sent': 'Tu Sangre está avisada desde las {time}',
  'unwell.sentCount': 'Personas avisadas: {count}',
  'unwell.betterSent': 'Anotado: la alerta se ha retirado.',
  'unwell.detail.title': 'No se siente bien',
  'unwell.detail.since': 'No se siente bien desde las {time}',
  'unwell.announce.declared': '{name} no se siente bien',
  'unwell.announce.declaredSomeone': 'Una persona de tu Sangre no se siente bien',
  'unwell.share.title': 'Avisar si no me siento bien',
  'unwell.share.explain': '{name} recibe una alerta cuando dices «No me siento bien».',
  'unwell.share.needsConsent': 'Primero da tu consentimiento en tu perfil, en «Avisar a mi Sangre si no me siento bien».',
  'unwell.problem.minor': 'Esta alerta es para mayores de 15 años. Para pedir ayuda, escribe a alguien cercano en una conversación.',
  'unwell.problem.stale': 'El texto del consentimiento ha cambiado: vuelve a leerlo y reactiva la alerta.',
  'unwell.problem.consentRequired': 'Se necesita tu consentimiento: actívalo arriba.',
  'unwell.problem.busy': 'Inténtalo de nuevo en un momento.',
  'unwell.problem.offline': 'Sin conexión: no se ha enviado nada.',
  'unwell.problem.failed': 'No se ha podido guardar.',
} as const satisfies UnwellCatalog;

export default es;
