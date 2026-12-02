import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const es = {
  'groupChallenge.section': 'Reto del grupo',
  'groupChallenge.intro': 'Elige el reto que el grupo afrontará unido esta semana.',
  'groupChallenge.chosen': 'El reto de la semana',
  'groupChallenge.template.group-messages': 'Mensajes escritos',
  'groupChallenge.template.group-voice': 'Mensajes de voz',
  'groupChallenge.template.group-reactions': 'Reacciones',
  'groupChallenge.template.group-prism': 'Mensajes en otro idioma',
  'groupChallenge.template.unknown': 'Reto del grupo',
  'groupChallenge.targets': 'Tu parte: {part} · Juntos: {common}',
  'groupChallenge.progress': 'Juntos: {total} de {common} · Tu parte: {mine} de {part}',
  'groupChallenge.done': '¡Reto cumplido juntos!',
  'groupChallenge.sign': 'Tus ancestros saludan tu parte del reto.',
  'groupChallenge.choose': 'Elegir «{name}»',
  'groupChallenge.offline': 'Sin conexión: vuelve a conectarte para elegir.',
  'groupChallenge.refusal.not-member': 'Ya no formas parte de este grupo.',
  'groupChallenge.refusal.not-a-group': 'Un reto necesita al menos tres miembros.',
  'groupChallenge.refusal.already-chosen': 'El grupo ya eligió el reto de esta semana.',
  'groupChallenge.refusal.not-offered': 'Este reto ya no se propone esta semana.',
  'groupChallenge.refusal.generic': 'La elección no se completó. Inténtalo de nuevo.',
} satisfies GroupChallengeCatalog;

export default es;
