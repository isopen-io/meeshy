import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const deContactDiscovery = {
  'settings.privacy.hide_from_search': 'Meine Nummer und E-Mail verbergen',
  'settings.privacy.hide_from_search.info':
    'Deine Kontakte finden dich nicht über deine Nummer oder E-Mail und werden nicht benachrichtigt, wenn du beitrittst.',
  'settings.privacy.notify_contacts_on_return': 'Meine Rückkehr ankündigen',
  'settings.privacy.notify_contacts_on_return.info':
    'Deine Freunde und alle, die deine Nummer oder E-Mail haben, sehen „war kürzlich auf Meeshy“ – höchstens alle 3 Stunden.',
  'settings.privacy.notify_contacts_on_return.question': 'Und wenn mein Online-Status verborgen ist?',
  'settings.privacy.notify_contacts_on_return.more': 'Deine Rückkehr wird nie angekündigt.',
  'settings.notif.contact_activity': 'Rückkehr eines Kontakts',
  'settings.notif.contact_activity.info': 'Eine Benachrichtigung, wenn ein Kontakt zu Meeshy zurückkehrt.',
  'settings.notif.blood_proximity': 'Jemand aus meinem Blut in der Nähe',
  'settings.notif.blood_proximity.info': 'Eine Benachrichtigung, wenn jemand aus deinem Blut in die Nähe kommt, um euch beide auf der Karte zu sehen.',
  'settings.notif.bring': 'Brings empfangen',
  'settings.notif.bring.info':
    'Eine nahestehende Person kann dein Telefon bei einem extremen Notfall klingeln lassen, auch im Lautlosmodus.',
  'settings.notif.bring.question': 'Was passiert, wenn ich es ausschalte?',
  'settings.notif.bring.more': 'Aus: Niemand kann dich mehr klingeln lassen.',
  'settings.notif.together': 'Einladungen „gemeinsam“ empfangen',
  'settings.notif.together.info':
    'Eine nahestehende Person kann dich einladen, gemeinsam zu schauen oder zu hören. Aus: Sie kann es nicht mehr.',
  'settings.notif.talkie': 'Walkie-Talkie empfangen',
  'settings.notif.talkie.info':
    'Eine nahestehende Person kann live mit dir sprechen, ohne dass du abnimmst. Aus: Sie kann es nicht mehr.',
} satisfies ContactDiscoveryCatalogSlice;

export default deContactDiscovery;
