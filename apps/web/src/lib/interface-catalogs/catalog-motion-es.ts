/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const es = {
  'motion.detail.title': 'Desplazamiento',
  'motion.walking.minutes': 'A pie desde hace {count} min',
  'motion.walking.time': 'A pie desde las {time}',
  'motion.walking.hours': 'A pie desde hace {hours} h {minutes} min',
  'motion.cycling.minutes': 'En bici desde hace {count} min',
  'motion.cycling.time': 'En bici desde las {time}',
  'motion.cycling.hours': 'En bici desde hace {hours} h {minutes} min',
  'motion.automotive.minutes': 'En coche desde hace {count} min',
  'motion.automotive.time': 'En coche desde las {time}',
  'motion.automotive.hours': 'En coche desde hace {hours} h {minutes} min',
  'motion.transit.minutes': 'En transporte público desde hace {count} min',
  'motion.transit.time': 'En transporte público desde las {time}',
  'motion.transit.hours': 'En transporte público desde hace {hours} h {minutes} min',
  'motion.stationary.minutes': 'Sin moverse desde hace {count} min',
  'motion.stationary.time': 'Sin moverse desde las {time}',
  'motion.share.title': 'Compartir cómo me desplazo',
  'motion.share.explain': '{name} ve si vas a pie, en bici, en coche, en transporte público o sin moverte, y desde cuándo. Nunca dónde.',
  'motion.share.globalOff': 'Desactivado para todos en tu perfil.',
  'motion.global.title': 'Compartir cómo me desplazo',
  'motion.global.what': 'Lo que se comparte: a pie, en bici, en coche, en transporte público o sin moverte, y desde cuándo, leído por tu teléfono. Nunca dónde.',
  'motion.global.who': 'Con quién: solo la Sangre a quien se lo abras, uno por uno.',
  'motion.global.withdraw': 'Para detenerlo, desactívalo aquí: es inmediato.',
  'motion.global.question': '¿De dónde viene lo que comparto?',
  'motion.global.webNote': 'Tu teléfono lo lee solo. Este navegador no lee tus desplazamientos.',
  'motion.drive.title': '{name} quizá esté al volante',
  'motion.drive.titleSomeone': 'Esta persona quizá esté al volante',
  'motion.drive.body': 'Su teléfono indica un trayecto en coche, sin saber quién lleva el volante.',
  'motion.drive.call': 'Llamar de todos modos',
  'motion.drive.cancel': 'Cancelar',
  'motion.settings.failed': 'No se pudo guardar el ajuste.',
  'motion.settings.offline': 'Sin conexión: el ajuste no se guardó.',
  'motion.settings.busy': 'Vuelve a intentarlo en un momento.',
} as const satisfies MotionCatalog;

export default es;
