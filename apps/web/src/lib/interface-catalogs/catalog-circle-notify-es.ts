/**
 * « QUI EST PRÉVENU » (#14063), ESPAGNOL : la section de Réglages ›
 * Notifications. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
import type { CircleNotifyCatalog } from '../i18n-circle-notify-catalog';

const es = {
  'circleNotify.title': 'Quién recibe el aviso',
  'circleNotify.intro': 'Elige, acción por acción, qué círculo de tu entorno recibe una notificación.',
  'circleNotify.family.publication': 'Mis publicaciones',
  'circleNotify.family.onMyContent': 'La actividad de otros en mi contenido',
  'circleNotify.family.elsewhere': 'Mi actividad en otros sitios',
  'circleNotify.summary.mixed': 'Según la acción',
  'circleNotify.action.post': 'Publicación',
  'circleNotify.action.reel': 'Reel',
  'circleNotify.action.story': 'Historia',
  'circleNotify.action.mood': 'Estado de ánimo',
  'circleNotify.action.repost': 'Republicación',
  'circleNotify.action.share': 'Compartido',
  'circleNotify.action.comment': 'Comentario',
  'circleNotify.action.reaction': 'Reacción',
  'circleNotify.action.quote': 'Cita',
  'circleNotify.action.reference': 'Referencia',
  'circleNotify.action.mention': 'Mención',
  'circleNotify.choice.NOBODY': 'Nadie',
  'circleNotify.explain.NOBODY': 'Nadie de tu entorno recibe el aviso.',
  'circleNotify.explain.COMMUNITY': 'Todos tus vínculos, de Sangre a Conocido, y los miembros de las comunidades que compartes.',
  'circleNotify.explain.PUBLIC': 'Las mismas personas que Comunidad: Meeshy no tiene seguidores, ningún desconocido recibe el aviso.',
  'circleNotify.loading': 'Cargando…',
  'circleNotify.unavailable': 'No se pudieron leer estos ajustes.',
  'circleNotify.retry': 'Reintentar',
  'settings.notif.push': 'Notificaciones push',
  'settings.notif.email': 'Correo electrónico',
  'settings.notif.general': 'General',
  'settings.privacy.visibility': 'Visibilidad',
  'settings.privacy.calls': 'Llamadas',
  'settings.privacy.encryption': 'Cifrado',
  'settings.privacy.e2ee_devices': 'Mis dispositivos cifrados',
  'settings.notif.messages': 'Mensajes',
  'settings.notif.contacts_groups': 'Contactos y grupos',
  'settings.privacy.notify_contacts_on_return.question': '¿Y si oculto mi estado en línea?',
  'settings.privacy.notify_contacts_on_return.more': 'Tu regreso nunca se anuncia.',
  'settings.notif.bring.question': '¿Qué pasa si lo desactivo?',
  'settings.notif.bring.more': 'Desactivado, nadie podrá hacerte sonar.',
  'settings.notif.together.question': '¿Qué pasa si lo desactivo?',
  'settings.notif.together.more': 'Desactivado, tus allegados ya no pueden.',
  'settings.notif.talkie.question': '¿Qué pasa si lo desactivo?',
  'settings.notif.talkie.more': 'Desactivado, tus allegados ya no pueden.',
  'settings.privacy.encryption.summary': 'Se elige en cada conversación y no se puede deshacer.',
  'settings.privacy.encryption.question': '¿Qué cambia cuando una conversación está cifrada?',
  'settings.privacy.encryption.note': 'El servidor nunca ve el texto en claro: la traducción se hace en tu dispositivo y faltan las funciones que exigen leer el mensaje. Un mensaje en claro se rechaza.',
  'settings.privacy.data': 'Datos',
  'settings.privacy.analytics': 'Analítica',
  'settings.privacy.analytics.question': '¿Qué mide la analítica?',
  'settings.privacy.analytics.info': 'Métricas de uso anónimas: pantallas abiertas, funciones utilizadas, fallos. Nunca el contenido de tus mensajes ni tus contactos. El ajuste se aplica de inmediato.',
} as const satisfies CircleNotifyCatalog;

export default es;
