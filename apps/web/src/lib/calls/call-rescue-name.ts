import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LE NOM DU SECOURS DE L'APPEL, SANS CATALOGUE** (#25902) — le secours se peint quand un chunk ne vient pas, donc
 * parfois avant le catalogue d'interface (sonnerie reçue à froid, réseau coupé). Il ne doit ni se taire (le glyphe seul
 * s'annonce « multiplication ») ni parler une autre langue que l'interface. Ce sont les mots `call.decline` et
 * `call.hangup` des sept catalogues, recopiés ici parce que la coquille ne peut pas embarquer les catalogues d'appel ;
 * `call-rescue-name.test.ts` les tient mot pour mot.
 */
export type CallRescueKind = 'decline' | 'hangup';

const NAMES: Readonly<Record<InterfaceLanguage, Readonly<Record<CallRescueKind, string>>>> = {
  fr: { decline: 'Refuser', hangup: 'Raccrocher' },
  en: { decline: 'Decline', hangup: 'Hang up' },
  es: { decline: 'Rechazar', hangup: 'Colgar' },
  pt: { decline: 'Recusar', hangup: 'Desligar' },
  de: { decline: 'Ablehnen', hangup: 'Auflegen' },
  it: { decline: 'Rifiuta', hangup: 'Riaggancia' },
  ar: { decline: 'رفض', hangup: 'إنهاء المكالمة' },
};

export const callRescueName = (language: InterfaceLanguage, kind: CallRescueKind): string => NAMES[language][kind];
