import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const esContactDiscovery = {
  'settings.privacy.hide_from_search': 'Ocultar mi número y mi correo',
  'settings.privacy.hide_from_search.info':
    'Tus contactos no te encontrarán por tu número o tu correo, y no se les avisará de tu llegada.',
  'settings.privacy.notify_contacts_on_return': 'Anunciar mi regreso',
  'settings.privacy.notify_contacts_on_return.info':
    'Tus amigos y quienes tienen tu número o tu correo ven «estuvo en Meeshy hace poco», como máximo cada 3 horas.',
  'settings.privacy.notify_contacts_on_return.question': '¿Y si oculto mi estado en línea?',
  'settings.privacy.notify_contacts_on_return.more': 'Tu regreso nunca se anuncia.',
  'settings.notif.contact_activity': 'Regreso de un contacto',
  'settings.notif.contact_activity.info': 'Una notificación cuando un contacto vuelve a Meeshy.',
  'settings.notif.blood_proximity': 'Alguien de mi Sangre cerca',
  'settings.notif.blood_proximity.info': 'Una notificación cuando alguien de tu Sangre se acerca, para veros a los dos en el mapa.',
  'settings.notif.bring': 'Recibir Brings',
  'settings.notif.bring.info':
    'Un allegado puede hacer sonar tu teléfono en una emergencia extrema, incluso en silencio.',
  'settings.notif.bring.question': '¿Qué pasa si lo desactivo?',
  'settings.notif.bring.more': 'Desactivado, nadie podrá hacerte sonar.',
  'settings.notif.together': 'Recibir invitaciones «juntos»',
  'settings.notif.together.info':
    'Un allegado puede invitarte a ver o escuchar juntos. Desactivado, tus allegados ya no pueden.',
  'settings.notif.talkie': 'Recibir el walkie-talkie',
  'settings.notif.talkie.info':
    'Un allegado puede hablarte en directo, sin que descuelgues. Desactivado, tus allegados ya no pueden.',
} satisfies ContactDiscoveryCatalogSlice;

export default esContactDiscovery;
