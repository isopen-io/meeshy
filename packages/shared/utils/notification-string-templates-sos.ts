/**
 * Les gabarits du SOS (#14148, #21115), langue par langue — à part pour que
 * `notification-string-templates.ts` tienne dans son budget de taille (#4532).
 *
 * L'alerte dit QUI et QUE c'est urgent, jamais où : la position ne se lit que dans l'app.
 */

import type { NotificationLanguage, NotificationStringKey } from './notification-strings.js';

type SosKey = Extract<NotificationStringKey, `sos.${string}`>;

export const SOS_TEMPLATES: Record<NotificationLanguage, Record<SosKey, string>> = {
  fr: {
    'sos.alertTitle': '🆘 SOS de {actor}',
    'sos.alertBody': '{actor} a besoin d’aide — ouvrez Meeshy pour voir où',
    'sos.endedTitle': 'SOS terminé',
    'sos.endedBody': '{actor} a terminé son SOS',
    'sos.ackSeen': '{actor} a vu votre SOS',
    'sos.ackComing': '{actor} arrive',
    'sos.emergencyTitle': 'Personne n’a encore répondu',
    'sos.emergencyBody': 'Appeler les secours ?',
  },
  en: {
    'sos.alertTitle': '🆘 SOS from {actor}',
    'sos.alertBody': '{actor} needs help — open Meeshy to see where',
    'sos.endedTitle': 'SOS ended',
    'sos.endedBody': '{actor} ended their SOS',
    'sos.ackSeen': '{actor} saw your SOS',
    'sos.ackComing': '{actor} is on the way',
    'sos.emergencyTitle': 'No one has answered yet',
    'sos.emergencyBody': 'Call emergency services?',
  },
  es: {
    'sos.alertTitle': '🆘 SOS de {actor}',
    'sos.alertBody': '{actor} necesita ayuda — abre Meeshy para ver dónde',
    'sos.endedTitle': 'SOS terminado',
    'sos.endedBody': '{actor} ha terminado su SOS',
    'sos.ackSeen': '{actor} ha visto tu SOS',
    'sos.ackComing': '{actor} va para allá',
    'sos.emergencyTitle': 'Nadie ha respondido todavía',
    'sos.emergencyBody': '¿Llamar a emergencias?',
  },
  pt: {
    'sos.alertTitle': '🆘 SOS de {actor}',
    'sos.alertBody': '{actor} precisa de ajuda — abra o Meeshy para ver onde',
    'sos.endedTitle': 'SOS encerrado',
    'sos.endedBody': '{actor} encerrou o SOS',
    'sos.ackSeen': '{actor} viu seu SOS',
    'sos.ackComing': '{actor} está a caminho',
    'sos.emergencyTitle': 'Ninguém respondeu ainda',
    'sos.emergencyBody': 'Ligar para a emergência?',
  },
  de: {
    'sos.alertTitle': '🆘 SOS von {actor}',
    'sos.alertBody': '{actor} braucht Hilfe – öffne Meeshy, um zu sehen, wo',
    'sos.endedTitle': 'SOS beendet',
    'sos.endedBody': '{actor} hat das SOS beendet',
    'sos.ackSeen': '{actor} hat dein SOS gesehen',
    'sos.ackComing': '{actor} ist unterwegs',
    'sos.emergencyTitle': 'Noch hat niemand geantwortet',
    'sos.emergencyBody': 'Notruf wählen?',
  },
  it: {
    'sos.alertTitle': '🆘 SOS da {actor}',
    'sos.alertBody': '{actor} ha bisogno di aiuto — apri Meeshy per vedere dove',
    'sos.endedTitle': 'SOS terminato',
    'sos.endedBody': '{actor} ha terminato il suo SOS',
    'sos.ackSeen': '{actor} ha visto il tuo SOS',
    'sos.ackComing': '{actor} sta arrivando',
    'sos.emergencyTitle': 'Nessuno ha ancora risposto',
    'sos.emergencyBody': 'Chiamare i soccorsi?',
  },
  ar: {
    'sos.alertTitle': '🆘 نداء استغاثة من {actor}',
    'sos.alertBody': '{actor} بحاجة إلى مساعدة — افتح Meeshy لمعرفة المكان',
    'sos.endedTitle': 'انتهى نداء الاستغاثة',
    'sos.endedBody': 'أنهى {actor} نداء الاستغاثة',
    'sos.ackSeen': 'رأى {actor} نداء استغاثتك',
    'sos.ackComing': '{actor} في الطريق',
    'sos.emergencyTitle': 'لم يردّ أحد بعد',
    'sos.emergencyBody': 'الاتصال بالطوارئ؟',
  },
  'zh-Hans': {
    'sos.alertTitle': '🆘 来自 {actor} 的求救',
    'sos.alertBody': '{actor} 需要帮助 — 打开 Meeshy 查看位置',
    'sos.endedTitle': '求救已结束',
    'sos.endedBody': '{actor} 结束了求救',
    'sos.ackSeen': '{actor} 看到了你的求救',
    'sos.ackComing': '{actor} 正在赶来',
    'sos.emergencyTitle': '还没有人回应',
    'sos.emergencyBody': '拨打急救电话？',
  },
};
