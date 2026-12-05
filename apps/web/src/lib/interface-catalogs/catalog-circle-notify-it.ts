/**
 * « QUI EST PRÉVENU » (#14063), ITALIEN : la section de Réglages ›
 * Notifications. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
import type { CircleNotifyCatalog } from '../i18n-circle-notify-catalog';

const it = {
  'circleNotify.title': 'Chi viene avvisato',
  'circleNotify.intro': 'Scegli, azione per azione, quale cerchia delle tue persone riceve una notifica.',
  'circleNotify.family.publication': 'Le mie pubblicazioni',
  'circleNotify.family.onMyContent': 'L’attività degli altri sui miei contenuti',
  'circleNotify.family.elsewhere': 'La mia attività altrove',
  'circleNotify.summary.mixed': 'Dipende dall’azione',
  'circleNotify.action.post': 'Post',
  'circleNotify.action.reel': 'Reel',
  'circleNotify.action.story': 'Storia',
  'circleNotify.action.mood': 'Umore',
  'circleNotify.action.repost': 'Ripubblicazione',
  'circleNotify.action.share': 'Condivisione',
  'circleNotify.action.comment': 'Commento',
  'circleNotify.action.reaction': 'Reazione',
  'circleNotify.action.quote': 'Citazione',
  'circleNotify.action.reference': 'Riferimento',
  'circleNotify.action.mention': 'Menzione',
  'circleNotify.choice.NOBODY': 'Nessuno',
  'circleNotify.explain.NOBODY': 'Nessuno della tua cerchia viene avvisato.',
  'circleNotify.explain.COMMUNITY': 'Tutti i tuoi legami, da Sangue a Conoscente, e i membri delle community che condividi.',
  'circleNotify.explain.PUBLIC': 'Le stesse persone di Comunità: Meeshy non ha follower, nessuno sconosciuto viene avvisato.',
  'circleNotify.loading': 'Caricamento…',
  'circleNotify.unavailable': 'Impossibile leggere queste impostazioni.',
  'circleNotify.retry': 'Riprova',
  'settings.notif.push': 'Notifiche push',
  'settings.notif.email': 'E-mail',
  'settings.notif.general': 'Generale',
  'settings.privacy.visibility': 'Visibilità',
  'settings.privacy.calls': 'Chiamate',
  'settings.privacy.encryption': 'Crittografia',
  'settings.privacy.e2ee_devices': 'I miei dispositivi crittografati',
  'settings.notif.messages': 'Messaggi',
  'settings.notif.contacts_groups': 'Contatti e gruppi',
  'settings.privacy.notify_contacts_on_return.question': 'E se il mio stato online è nascosto?',
  'settings.privacy.notify_contacts_on_return.more': 'Il tuo ritorno non viene mai annunciato.',
  'settings.notif.bring.question': 'Cosa succede se lo disattivo?',
  'settings.notif.bring.more': 'Disattivato, nessuno potrà più farti squillare.',
  'settings.notif.together.question': 'Cosa succede se lo disattivo?',
  'settings.notif.together.more': 'Disattivato, non può più farlo.',
  'settings.notif.talkie.question': 'Cosa succede se lo disattivo?',
  'settings.notif.talkie.more': 'Disattivato, non può più farlo.',
  'settings.privacy.encryption.summary': 'Si sceglie per ogni conversazione e non si può annullare.',
  'settings.privacy.encryption.question': 'Cosa cambia quando una conversazione è cifrata?',
  'settings.privacy.encryption.note': 'Il server non vede mai il testo in chiaro: la traduzione avviene sul tuo dispositivo e le funzioni che richiedono di leggere il messaggio non ci sono. Un messaggio in chiaro viene rifiutato.',
  'settings.privacy.data': 'Dati',
  'settings.privacy.analytics': 'Analisi',
  'settings.privacy.analytics.question': 'Cosa misura l’analisi?',
  'settings.privacy.analytics.info': 'Metriche d’uso anonime: schermate aperte, funzioni usate, arresti anomali. Mai il contenuto dei messaggi né i contatti. L’impostazione ha effetto immediato.',
} as const satisfies CircleNotifyCatalog;

export default it;
