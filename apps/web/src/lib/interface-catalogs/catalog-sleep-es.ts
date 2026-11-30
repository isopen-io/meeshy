/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const es = {
  'sleep.detail.title': 'Sueño',
  'sleep.detail.asleep': 'Durmiendo desde {time}',
  'sleep.detail.awake': 'En pie desde {time}',
  'sleep.announce.woke': '{name} se despertó a las {time}',
  'sleep.announce.wokeSomeone': 'Una persona allegada se despertó a las {time}',
  'sleep.share.title': 'Compartir mi sueño',
  'sleep.share.explain': '{name} ve si duermes o estás en pie, y desde cuándo.',
  'sleep.share.needsConsent': 'Primero da tu consentimiento en tu perfil, en «Compartir mi sueño».',
  'sleep.global.title': 'Compartir mi sueño',
  'sleep.global.what': 'Lo que se comparte: si duermes o estás en pie, y desde cuándo, deducido de la carga nocturna de tu teléfono.',
  'sleep.global.who': 'Con quién: solo los allegados y la Sangre a quienes se lo abras, uno por uno.',
  'sleep.global.withdraw': 'Para retirarlo, desactívalo aquí: es inmediato.',
  'sleep.global.question': '¿De dónde viene lo que comparto?',
  'sleep.global.webNote': 'Tu teléfono lo deduce solo. Este navegador no lee ni su carga ni su actividad: aquí solo puedes corregirlo.',
  'sleep.global.minor': 'Este uso compartido está reservado a mayores de 15 años.',
  'sleep.global.stale': 'El texto del consentimiento ha cambiado: vuelve a leerlo y reinténtalo.',
  'sleep.manual.title': 'Corregir ahora',
  'sleep.manual.asleep': 'Me voy a dormir',
  'sleep.manual.awake': 'Ya estoy en pie',
  'sleep.manual.sent': 'Anotado.',
  'sleep.settings.failed': 'No se pudo guardar el ajuste.',
  'sleep.settings.offline': 'Sin conexión: el ajuste no se guardó.',
  'sleep.settings.busy': 'Vuelve a intentarlo en un momento.',
} as const satisfies SleepCatalog;

export default es;
