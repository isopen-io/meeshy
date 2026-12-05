import type { ContactDiscoveryCatalogSlice } from './catalog-fr-contact-discovery';

/** Ce que mes contacts savent de moi, et ce que j'apprends d'eux (#8105, #8285) — miroir de `catalog-fr-contact-discovery.ts`. */
const itContactDiscovery = {
  'settings.privacy.hide_from_search': 'Nascondi il mio numero e la mia e-mail',
  'settings.privacy.hide_from_search.info':
    'I tuoi contatti non ti troveranno tramite il tuo numero o la tua email, e non saranno avvisati del tuo arrivo.',
  'settings.privacy.notify_contacts_on_return': 'Annuncia il mio ritorno',
  'settings.privacy.notify_contacts_on_return.info':
    'I tuoi amici e chi ha il tuo numero o la tua email vedono «era su Meeshy di recente», al massimo ogni 3 ore.',
  'settings.privacy.notify_contacts_on_return.question': 'E se il mio stato online è nascosto?',
  'settings.privacy.notify_contacts_on_return.more': 'Il tuo ritorno non viene mai annunciato.',
  'settings.notif.contact_activity': 'Ritorno di un contatto',
  'settings.notif.contact_activity.info': 'Una notifica quando un contatto torna su Meeshy.',
  'settings.notif.blood_proximity': 'Qualcuno del mio Sangue vicino',
  'settings.notif.blood_proximity.info': 'Una notifica quando qualcuno del tuo Sangue si avvicina, per vedervi entrambi sulla mappa.',
  'settings.notif.bring': 'Ricevere Bring',
  'settings.notif.bring.info':
    'Una persona vicina può far squillare il tuo telefono per un’emergenza estrema, anche in silenzioso.',
  'settings.notif.bring.question': 'Cosa succede se lo disattivo?',
  'settings.notif.bring.more': 'Disattivato, nessuno potrà più farti squillare.',
  'settings.notif.together': 'Ricevere inviti «insieme»',
  'settings.notif.together.info':
    'Una persona vicina può invitarti a guardare o ascoltare insieme. Disattivato, non può più farlo.',
  'settings.notif.talkie': 'Ricevere il walkie-talkie',
  'settings.notif.talkie.info':
    'Una persona vicina può parlarti in diretta, senza che tu risponda. Disattivato, non può più farlo.',
} satisfies ContactDiscoveryCatalogSlice;

export default itContactDiscovery;
