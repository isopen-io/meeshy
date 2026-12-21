import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const deContactDiscovery = {
  'settings.privacy.hide_from_search': 'Meine Nummer und E-Mail verbergen',
  'settings.privacy.hide_from_search.info':
    'Deine Kontakte finden dich nicht über deine Nummer oder E-Mail und werden nicht benachrichtigt, wenn du beitrittst.',
  'settings.privacy.notify_contacts_on_return': 'Meine Rückkehr ankündigen',
  'settings.privacy.notify_contacts_on_return.info':
    'Deine Freunde und alle, die deine Nummer oder E-Mail haben, sehen „war kürzlich auf Meeshy“ – höchstens alle 3 Stunden.',
  'settings.privacy.attach_city': 'Meine Stadt an meine Beiträge anhängen',
  'settings.privacy.attach_city.info': 'Nur die Stadt geht mit deinen Beiträgen mit, nie dein genauer Standort.',
  'settings.privacy.attach_city.question': 'Was wird mit meinen Beiträgen geteilt?',
  'settings.notif.contact_activity': 'Rückkehr eines Kontakts',
  'settings.notif.contact_activity.info': 'Eine Benachrichtigung, wenn ein Kontakt zu Meeshy zurückkehrt.',
  'settings.notif.blood_proximity': 'Jemand aus meinem Blut in der Nähe',
  'settings.notif.blood_proximity.info': 'Eine Benachrichtigung, wenn jemand aus deinem Blut in die Nähe kommt, um euch beide auf der Karte zu sehen.',
  'settings.notif.bring': 'Brings empfangen',
  'settings.notif.bring.info':
    'Eine nahestehende Person kann dein Telefon bei einem extremen Notfall klingeln lassen, auch im Lautlosmodus.',
  'settings.notif.together': 'Einladungen „gemeinsam“ empfangen',
  'settings.notif.together.info':
    'Eine nahestehende Person kann dich einladen, gemeinsam zu schauen oder zu hören.',
  'settings.notif.talkie': 'Walkie-Talkie empfangen',
  'settings.notif.talkie.info':
    'Eine nahestehende Person kann live mit dir sprechen, ohne dass du abnimmst.',
} satisfies ContactDiscoveryCatalogSlice;

export default deContactDiscovery;
