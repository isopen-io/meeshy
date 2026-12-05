import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const enContactDiscovery = {
  'settings.privacy.hide_from_search': 'Hide my number and email',
  'settings.privacy.hide_from_search.info':
    'Your contacts won\'t find you by your number or email, and won\'t be told when you join.',
  'settings.privacy.notify_contacts_on_return': 'Announce my return',
  'settings.privacy.notify_contacts_on_return.info':
    'Your friends and anyone who has your number or email see “was on Meeshy recently”, at most every 3 hours.',
  'settings.privacy.notify_contacts_on_return.question': 'What if my online status is hidden?',
  'settings.privacy.notify_contacts_on_return.more': 'Your return is never announced.',
  'settings.notif.contact_activity': 'Contact is back',
  'settings.notif.contact_activity.info': 'A notification when a contact comes back to Meeshy.',
  'settings.notif.blood_proximity': 'One of my Blood nearby',
  'settings.notif.blood_proximity.info': 'A notification when one of your Blood comes near, to see you both on the map.',
  'settings.notif.bring': 'Receive Brings',
  'settings.notif.bring.info':
    'A close friend can ring your phone for an extreme emergency, even on silent.',
  'settings.notif.bring.question': 'What happens if I turn it off?',
  'settings.notif.bring.more': 'Off, no one can ring you.',
  'settings.notif.together': 'Receive “together” invitations',
  'settings.notif.together.info':
    'A close friend can invite you to watch or listen together. Off, your close friends no longer can.',
  'settings.notif.talkie': 'Receive walkie-talkie',
  'settings.notif.talkie.info':
    'A close friend can talk to you live, without you picking up. Off, your close friends no longer can.',
} satisfies ContactDiscoveryCatalogSlice;

export default enContactDiscovery;
