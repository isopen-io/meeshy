import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * QUI ÉPIE UNE CONVERSATION, POUR LE LECTEUR D'ÉCRAN (#26258) — 👀 est un
 * dessin ; ces phrases le disent. Un module chargé à la demande, au premier
 * épiage servi (`use-peek-spoken.ts`) : une liste que personne n'épie n'en paie
 * rien, et le catalogue d'interface est à son plafond (`budgets.json`).
 */
export type PeekingTexts = {
  readonly one: string;
  readonly two: string;
  readonly someone: string;
  readonly many: string;
  /** Au-delà de deux, sous le nom de l'en-tête (#26295) : en court, pour tenir sur une ligne. */
  readonly manyShort: string;
};

export const PEEKING_TEXTS: Readonly<Record<InterfaceLanguage, PeekingTexts>> = {
  fr: {
    one: '{first} épie la conversation',
    two: '{first} et {second} épient la conversation',
    someone: 'Quelqu’un épie la conversation',
    many: '{count} personnes épient la conversation',
    manyShort: '{count} personnes épient',
  },
  en: {
    one: '{first} is peeking at the conversation',
    two: '{first} and {second} are peeking at the conversation',
    someone: 'Someone is peeking at the conversation',
    many: '{count} people are peeking at the conversation',
    manyShort: '{count} people are peeking',
  },
  es: {
    one: '{first} está espiando la conversación',
    two: '{first} y {second} están espiando la conversación',
    someone: 'Alguien está espiando la conversación',
    many: '{count} personas están espiando la conversación',
    manyShort: '{count} personas están espiando',
  },
  pt: {
    one: '{first} está espiando a conversa',
    two: '{first} e {second} estão espiando a conversa',
    someone: 'Alguém está espiando a conversa',
    many: '{count} pessoas estão espiando a conversa',
    manyShort: '{count} pessoas estão espiando',
  },
  de: {
    one: '{first} späht in die Unterhaltung',
    two: '{first} und {second} spähen in die Unterhaltung',
    someone: 'Jemand späht in die Unterhaltung',
    many: '{count} Personen spähen in die Unterhaltung',
    manyShort: '{count} Personen spähen',
  },
  it: {
    one: '{first} sta sbirciando la conversazione',
    two: '{first} e {second} stanno sbirciando la conversazione',
    someone: 'Qualcuno sta sbirciando la conversazione',
    many: '{count} persone stanno sbirciando la conversazione',
    manyShort: '{count} persone stanno sbirciando',
  },
  ar: {
    one: '{first} يسترق النظر إلى المحادثة',
    two: '{first} و{second} يسترقان النظر إلى المحادثة',
    someone: 'أحدهم يسترق النظر إلى المحادثة',
    many: 'عدد من يسترقون النظر إلى المحادثة: {count}',
    manyShort: 'عدد من يسترقون النظر: {count}',
  },
};
