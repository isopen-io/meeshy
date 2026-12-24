import type { InterfaceLanguage } from '@/lib/interface-language';

/** LES MOTS DE « QUI ÉPIE » (#26295) — chargés avec la modale, au premier toucher sur 👀. */
export type PeekersSheetTexts = {
  /** Par catégorie de pluriel (`Intl.PluralRules`) ; le nombre s'y dessine en grand. */
  readonly group: { readonly one?: string; readonly other: string };
  readonly nobody: string;
  readonly someone: string;
  readonly now: string;
  readonly over: string;
  readonly started: string;
  readonly stopped: string;
  readonly ongoing: string;
  readonly note: string;
};

export const PEEKERS_SHEET_TEXTS: Readonly<Record<InterfaceLanguage, PeekersSheetTexts>> = {
  fr: {
    group: { one: '{count} personne épie en ce moment', other: '{count} personnes épient en ce moment' },
    nobody: 'Personne n’épie en ce moment',
    someone: 'Quelqu’un',
    now: '{first} épie en ce moment',
    over: '{first} n’épie plus',
    started: 'A commencé',
    stopped: 'A arrêté',
    ongoing: 'En cours',
    note: 'Gardé sur cet appareil seulement, effacé à la fermeture de Meeshy.',
  },
  en: {
    group: { one: '{count} person is peeking right now', other: '{count} people are peeking right now' },
    nobody: 'No one is peeking right now',
    someone: 'Someone',
    now: '{first} is peeking right now',
    over: '{first} is no longer peeking',
    started: 'Started',
    stopped: 'Stopped',
    ongoing: 'Ongoing',
    note: 'Kept on this device only, erased when Meeshy closes.',
  },
  es: {
    group: { one: '{count} persona está espiando ahora', other: '{count} personas están espiando ahora' },
    nobody: 'Nadie está espiando ahora',
    someone: 'Alguien',
    now: '{first} está espiando ahora',
    over: '{first} ya no está espiando',
    started: 'Empezó',
    stopped: 'Terminó',
    ongoing: 'En curso',
    note: 'Se guarda solo en este dispositivo y se borra al cerrar Meeshy.',
  },
  pt: {
    group: { one: '{count} pessoa está espiando agora', other: '{count} pessoas estão espiando agora' },
    nobody: 'Ninguém está espiando agora',
    someone: 'Alguém',
    now: '{first} está espiando agora',
    over: '{first} não está mais espiando',
    started: 'Começou',
    stopped: 'Parou',
    ongoing: 'Em andamento',
    note: 'Guardado só neste aparelho, apagado ao fechar o Meeshy.',
  },
  de: {
    group: { one: '{count} Person späht gerade', other: '{count} Personen spähen gerade' },
    nobody: 'Gerade späht niemand',
    someone: 'Jemand',
    now: '{first} späht gerade',
    over: '{first} späht nicht mehr',
    started: 'Begonnen',
    stopped: 'Beendet',
    ongoing: 'Läuft noch',
    note: 'Nur auf diesem Gerät gespeichert, wird beim Schließen von Meeshy gelöscht.',
  },
  it: {
    group: { one: '{count} persona sta sbirciando ora', other: '{count} persone stanno sbirciando ora' },
    nobody: 'Nessuno sta sbirciando ora',
    someone: 'Qualcuno',
    now: '{first} sta sbirciando ora',
    over: '{first} non sta più sbirciando',
    started: 'Inizio',
    stopped: 'Fine',
    ongoing: 'In corso',
    note: 'Salvato solo su questo dispositivo, cancellato alla chiusura di Meeshy.',
  },
  ar: {
    group: { other: 'عدد من يسترقون النظر الآن: {count}' },
    nobody: 'لا أحد يسترق النظر الآن',
    someone: 'أحدهم',
    now: '{first} يسترق النظر الآن',
    over: 'لم يعد {first} يسترق النظر',
    started: 'البداية',
    stopped: 'النهاية',
    ongoing: 'جارٍ',
    note: 'محفوظ على هذا الجهاز فقط، ويُمحى عند إغلاق Meeshy.',
  },
};
