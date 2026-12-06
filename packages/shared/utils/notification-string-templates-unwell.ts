/**
 * Les gabarits du MALAISE DÉCLARÉ (#18749, SAN-02), langue par langue — à part pour que
 * `notification-string-templates.ts` tienne dans son budget de taille (#4532).
 *
 * L'écran verrouillé ne dit RIEN de la santé (donnée art. 9 RGPD, analyse de conformité du
 * 2026-11-30, § 4.1) : « {nom} a besoin de toi », puis « Ouvre Meeshy ». Le motif ne se lit que dans
 * l'app, après déverrouillage. La levée (« Ça va mieux », ou accès retiré) remplace la bannière par un
 * texte tout aussi neutre, sous le même fil.
 */

import type { NotificationLanguage, NotificationStringKey } from './notification-strings.js';

type UnwellKey = Extract<NotificationStringKey, `unwell.${string}`>;

export const UNWELL_TEMPLATES: Record<NotificationLanguage, Record<UnwellKey, string>> = {
  fr: {
    'unwell.alertTitle': '{actor} a besoin de toi',
    'unwell.alertBody': 'Ouvre Meeshy',
    'unwell.liftedTitle': 'Signal levé',
    'unwell.liftedBody': '{actor}',
  },
  en: {
    'unwell.alertTitle': '{actor} needs you',
    'unwell.alertBody': 'Open Meeshy',
    'unwell.liftedTitle': 'Signal lifted',
    'unwell.liftedBody': '{actor}',
  },
  es: {
    'unwell.alertTitle': '{actor} te necesita',
    'unwell.alertBody': 'Abre Meeshy',
    'unwell.liftedTitle': 'Aviso retirado',
    'unwell.liftedBody': '{actor}',
  },
  pt: {
    'unwell.alertTitle': '{actor} precisa de você',
    'unwell.alertBody': 'Abra o Meeshy',
    'unwell.liftedTitle': 'Aviso encerrado',
    'unwell.liftedBody': '{actor}',
  },
  de: {
    'unwell.alertTitle': '{actor} braucht dich',
    'unwell.alertBody': 'Öffne Meeshy',
    'unwell.liftedTitle': 'Hinweis aufgehoben',
    'unwell.liftedBody': '{actor}',
  },
  it: {
    'unwell.alertTitle': '{actor} ha bisogno di te',
    'unwell.alertBody': 'Apri Meeshy',
    'unwell.liftedTitle': 'Avviso revocato',
    'unwell.liftedBody': '{actor}',
  },
  ar: {
    'unwell.alertTitle': '{actor} يحتاج إليك',
    'unwell.alertBody': 'افتح Meeshy',
    'unwell.liftedTitle': 'رُفع التنبيه',
    'unwell.liftedBody': '{actor}',
  },
  'zh-Hans': {
    'unwell.alertTitle': '{actor} 需要你',
    'unwell.alertBody': '打开 Meeshy',
    'unwell.liftedTitle': '提醒已解除',
    'unwell.liftedBody': '{actor}',
  },
};
