/**
 * Les textes des courriels de My Kernel (E1 à E5 et « ouvertures interrompues »), dans les sept langues de l'app.
 * Que de la donnée : `kernel-alert-email.ts` et `kernel-interrupted-email.ts` composent.
 */
import type { KernelAlertEmail } from '@meeshy/shared/utils/kernel-attempt-policy';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';

export const KERNEL_EMAIL_LANGUAGES = ['fr', 'en', 'es', 'pt', 'it', 'de', 'ar'] as const;
export type KernelEmailLanguage = (typeof KERNEL_EMAIL_LANGUAGES)[number];

/** Une langue sans texte se lit en anglais, comme les autres courriels. */
export function kernelEmailLanguage(language: string | undefined): KernelEmailLanguage {
  const code = language ? normalizeLanguageCode(language) : null;
  return KERNEL_EMAIL_LANGUAGES.find((known) => known === code) ?? 'en';
}

export const kernelEmailHtmlTag = (language: KernelEmailLanguage): string => `<html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}">`;

export type KernelAlertCopy = {
  subject: Record<KernelAlertEmail, string>;
  title: Record<KernelAlertEmail, string>;
  greeting: string;
  intro: (n: number) => string;
  destroyedIntro: (n: number, byOwner: boolean) => string;
  pause: (until: string) => string;
  finalWarning: string;
  advice: string;
  button: string;
  notYou: string;
  rows: { when: string; where: string; position: string; device: string; ip: string };
  recreate: string;
};

export const KERNEL_ALERT_COPY: Record<KernelEmailLanguage, KernelAlertCopy> = {
  fr: {
    subject: {
      'first-alert': 'Essais ratés pour ouvrir ton Kernel - Meeshy',
      'offer-destroy': 'Ton Kernel est visé : tu peux tout supprimer - Meeshy',
      'final-warning': 'Dernier avertissement : ton Kernel sera détruit au prochain échec - Meeshy',
      destroyed: 'Ton Kernel a été détruit - Meeshy',
    },
    title: {
      'first-alert': 'Essais ratés sur ton Kernel',
      'offer-destroy': 'Ton Kernel est visé',
      'final-warning': 'Dernier avertissement',
      destroyed: 'Ton Kernel a été détruit',
    },
    greeting: 'Bonjour',
    intro: (n) => `${n} essais ratés de suite pour ouvrir ton Kernel. Voici l'appareil qui a essayé :`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Ton Kernel a été détruit après ${n} échecs consécutifs. Son contenu est effacé et ne peut pas être récupéré.`
      : `Ton Kernel a été détruit${byOwner ? ' à ta demande' : ''}. Son contenu est effacé et ne peut pas être récupéré.`,
    pause: (until) => `Par sécurité, aucun nouvel essai n'est possible avant le ${until}.`,
    finalWarning: 'Le prochain échec détruira définitivement ton Kernel et tout son contenu.',
    advice: "Si ce n'était pas toi, quelqu'un connaît peut-être ton téléphone ou ton compte. Nous te conseillons de tout supprimer maintenant, puis de changer le mot de passe de ton compte.",
    button: 'Tout supprimer maintenant',
    notYou: "Le lien te demandera de te connecter et de saisir le mot de passe de ton compte : à lui seul, il ne supprime rien.",
    rows: { when: 'Heure', where: 'Lieu (approximatif)', position: "Position déclarée par l'appareil (non vérifiée)", device: 'Appareil', ip: 'Adresse IP' },
    recreate: "Tu peux recréer un Kernel vide depuis l'application.",
  },
  en: {
    subject: {
      'first-alert': 'Failed attempts to open your Kernel - Meeshy',
      'offer-destroy': 'Your Kernel is being targeted: you can erase everything - Meeshy',
      'final-warning': 'Final warning: your Kernel will be destroyed on the next failure - Meeshy',
      destroyed: 'Your Kernel has been destroyed - Meeshy',
    },
    title: {
      'first-alert': 'Failed attempts on your Kernel',
      'offer-destroy': 'Your Kernel is being targeted',
      'final-warning': 'Final warning',
      destroyed: 'Your Kernel has been destroyed',
    },
    greeting: 'Hello',
    intro: (n) => `${n} failed attempts in a row to open your Kernel. This is the device that tried:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Your Kernel was destroyed after ${n} consecutive failures. Its content is erased and cannot be recovered.`
      : `Your Kernel was destroyed${byOwner ? ' at your request' : ''}. Its content is erased and cannot be recovered.`,
    pause: (until) => `For your safety, no new attempt is possible before ${until}.`,
    finalWarning: 'The next failure will permanently destroy your Kernel and everything in it.',
    advice: "If this wasn't you, someone may have access to your phone or account. We recommend erasing everything now, then changing your account password.",
    button: 'Erase everything now',
    notYou: 'The link will ask you to sign in and enter your account password: on its own, it erases nothing.',
    rows: { when: 'Time', where: 'Location (approximate)', position: 'Position reported by the device (unverified)', device: 'Device', ip: 'IP address' },
    recreate: 'You can create a new empty Kernel from the app.',
  },
  es: {
    subject: {
      'first-alert': 'Intentos fallidos de abrir tu Kernel - Meeshy',
      'offer-destroy': 'Tu Kernel está en el punto de mira: puedes borrarlo todo - Meeshy',
      'final-warning': 'Última advertencia: tu Kernel se destruirá en el próximo fallo - Meeshy',
      destroyed: 'Tu Kernel ha sido destruido - Meeshy',
    },
    title: {
      'first-alert': 'Intentos fallidos en tu Kernel',
      'offer-destroy': 'Tu Kernel está en el punto de mira',
      'final-warning': 'Última advertencia',
      destroyed: 'Tu Kernel ha sido destruido',
    },
    greeting: 'Hola',
    intro: (n) => `${n} intentos fallidos seguidos de abrir tu Kernel. Este es el dispositivo que lo intentó:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Tu Kernel fue destruido tras ${n} fallos consecutivos. Su contenido se ha borrado y no se puede recuperar.`
      : `Tu Kernel fue destruido${byOwner ? ' a petición tuya' : ''}. Su contenido se ha borrado y no se puede recuperar.`,
    pause: (until) => `Por seguridad, no se puede volver a intentar hasta el ${until}.`,
    finalWarning: 'El próximo fallo destruirá para siempre tu Kernel y todo su contenido.',
    advice: 'Si no fuiste tú, puede que alguien tenga acceso a tu teléfono o a tu cuenta. Te recomendamos borrarlo todo ahora y después cambiar la contraseña de tu cuenta.',
    button: 'Borrar todo ahora',
    notYou: 'El enlace te pedirá que inicies sesión y escribas la contraseña de tu cuenta: por sí solo no borra nada.',
    rows: { when: 'Hora', where: 'Lugar (aproximado)', position: 'Posición declarada por el dispositivo (sin verificar)', device: 'Dispositivo', ip: 'Dirección IP' },
    recreate: 'Puedes crear un nuevo Kernel vacío desde la aplicación.',
  },
  pt: {
    subject: {
      'first-alert': 'Tentativas falhas de abrir seu Kernel - Meeshy',
      'offer-destroy': 'Seu Kernel está na mira: você pode apagar tudo - Meeshy',
      'final-warning': 'Último aviso: seu Kernel será destruído na próxima falha - Meeshy',
      destroyed: 'Seu Kernel foi destruído - Meeshy',
    },
    title: {
      'first-alert': 'Tentativas falhas no seu Kernel',
      'offer-destroy': 'Seu Kernel está na mira',
      'final-warning': 'Último aviso',
      destroyed: 'Seu Kernel foi destruído',
    },
    greeting: 'Olá',
    intro: (n) => `${n} tentativas falhas seguidas de abrir seu Kernel. Este é o aparelho que tentou:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Seu Kernel foi destruído após ${n} falhas consecutivas. O conteúdo foi apagado e não pode ser recuperado.`
      : `Seu Kernel foi destruído${byOwner ? ' a seu pedido' : ''}. O conteúdo foi apagado e não pode ser recuperado.`,
    pause: (until) => `Por segurança, nenhuma nova tentativa é possível antes de ${until}.`,
    finalWarning: 'A próxima falha destruirá para sempre seu Kernel e todo o seu conteúdo.',
    advice: 'Se não foi você, alguém pode ter acesso ao seu telefone ou à sua conta. Recomendamos apagar tudo agora e depois mudar a senha da sua conta.',
    button: 'Apagar tudo agora',
    notYou: 'O link pedirá que você entre e digite a senha da sua conta: sozinho, ele não apaga nada.',
    rows: { when: 'Hora', where: 'Local (aproximado)', position: 'Posição informada pelo aparelho (não verificada)', device: 'Aparelho', ip: 'Endereço IP' },
    recreate: 'Você pode criar um novo Kernel vazio no aplicativo.',
  },
  it: {
    subject: {
      'first-alert': 'Tentativi falliti di aprire il tuo Kernel - Meeshy',
      'offer-destroy': 'Il tuo Kernel è nel mirino: puoi cancellare tutto - Meeshy',
      'final-warning': 'Ultimo avviso: il tuo Kernel sarà distrutto al prossimo errore - Meeshy',
      destroyed: 'Il tuo Kernel è stato distrutto - Meeshy',
    },
    title: {
      'first-alert': 'Tentativi falliti sul tuo Kernel',
      'offer-destroy': 'Il tuo Kernel è nel mirino',
      'final-warning': 'Ultimo avviso',
      destroyed: 'Il tuo Kernel è stato distrutto',
    },
    greeting: 'Ciao',
    intro: (n) => `${n} tentativi falliti di fila di aprire il tuo Kernel. Ecco il dispositivo che ha provato:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Il tuo Kernel è stato distrutto dopo ${n} tentativi falliti consecutivi. Il contenuto è cancellato e non può essere recuperato.`
      : `Il tuo Kernel è stato distrutto${byOwner ? ' su tua richiesta' : ''}. Il contenuto è cancellato e non può essere recuperato.`,
    pause: (until) => `Per sicurezza, nessun nuovo tentativo è possibile prima di questa data: ${until}.`,
    finalWarning: 'Il prossimo errore distruggerà per sempre il tuo Kernel e tutto il suo contenuto.',
    advice: 'Se non eri tu, qualcuno potrebbe avere accesso al tuo telefono o al tuo account. Ti consigliamo di cancellare tutto ora, poi di cambiare la password del tuo account.',
    button: 'Cancella tutto ora',
    notYou: 'Il link ti chiederà di accedere e di inserire la password del tuo account: da solo non cancella nulla.',
    rows: { when: 'Ora', where: 'Luogo (approssimativo)', position: 'Posizione dichiarata dal dispositivo (non verificata)', device: 'Dispositivo', ip: 'Indirizzo IP' },
    recreate: "Puoi creare un nuovo Kernel vuoto dall'app.",
  },
  de: {
    subject: {
      'first-alert': 'Fehlgeschlagene Versuche, deinen Kernel zu öffnen - Meeshy',
      'offer-destroy': 'Dein Kernel wird angegriffen: Du kannst alles löschen - Meeshy',
      'final-warning': 'Letzte Warnung: Dein Kernel wird beim nächsten Fehlversuch zerstört - Meeshy',
      destroyed: 'Dein Kernel wurde zerstört - Meeshy',
    },
    title: {
      'first-alert': 'Fehlversuche an deinem Kernel',
      'offer-destroy': 'Dein Kernel wird angegriffen',
      'final-warning': 'Letzte Warnung',
      destroyed: 'Dein Kernel wurde zerstört',
    },
    greeting: 'Hallo',
    intro: (n) => `${n} fehlgeschlagene Versuche in Folge, deinen Kernel zu öffnen. Dieses Gerät hat es versucht:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `Dein Kernel wurde nach ${n} aufeinanderfolgenden Fehlversuchen zerstört. Sein Inhalt ist gelöscht und kann nicht wiederhergestellt werden.`
      : `Dein Kernel wurde${byOwner ? ' auf deinen Wunsch' : ''} zerstört. Sein Inhalt ist gelöscht und kann nicht wiederhergestellt werden.`,
    pause: (until) => `Zu deiner Sicherheit ist vor dem ${until} kein neuer Versuch möglich.`,
    finalWarning: 'Der nächste Fehlversuch zerstört deinen Kernel und seinen gesamten Inhalt endgültig.',
    advice: 'Wenn du das nicht warst, hat vielleicht jemand Zugriff auf dein Telefon oder dein Konto. Wir empfehlen dir, jetzt alles zu löschen und danach das Passwort deines Kontos zu ändern.',
    button: 'Jetzt alles löschen',
    notYou: 'Über den Link musst du dich anmelden und das Passwort deines Kontos eingeben: Allein löscht er nichts.',
    rows: { when: 'Uhrzeit', where: 'Ort (ungefähr)', position: 'Vom Gerät gemeldeter Standort (nicht überprüft)', device: 'Gerät', ip: 'IP-Adresse' },
    recreate: 'Du kannst in der App einen neuen, leeren Kernel erstellen.',
  },
  ar: {
    subject: {
      'first-alert': 'محاولات فاشلة لفتح Kernel الخاص بك - Meeshy',
      'offer-destroy': 'Kernel الخاص بك مستهدف: يمكنك حذف كل شيء - Meeshy',
      'final-warning': 'تحذير أخير: سيُدمَّر Kernel الخاص بك عند الفشل التالي - Meeshy',
      destroyed: 'تم تدمير Kernel الخاص بك - Meeshy',
    },
    title: {
      'first-alert': 'محاولات فاشلة على Kernel الخاص بك',
      'offer-destroy': 'Kernel الخاص بك مستهدف',
      'final-warning': 'تحذير أخير',
      destroyed: 'تم تدمير Kernel الخاص بك',
    },
    greeting: 'مرحبًا',
    intro: (n) => `${n} محاولات فاشلة متتالية لفتح Kernel الخاص بك. هذا هو الجهاز الذي حاول:`,
    destroyedIntro: (n, byOwner) => n > 0
      ? `تم تدمير Kernel الخاص بك بعد ${n} محاولات فاشلة متتالية. مُحي محتواه ولا يمكن استعادته.`
      : `تم تدمير Kernel الخاص بك${byOwner ? ' بطلب منك' : ''}. مُحي محتواه ولا يمكن استعادته.`,
    pause: (until) => `لحمايتك، لا يمكن إجراء محاولة جديدة قبل ${until}.`,
    finalWarning: 'الفشل التالي سيدمّر Kernel الخاص بك وكل محتواه نهائيًا.',
    advice: 'إذا لم تكن أنت، فربما يستطيع شخص ما الوصول إلى هاتفك أو حسابك. ننصحك بحذف كل شيء الآن، ثم تغيير كلمة مرور حسابك.',
    button: 'حذف كل شيء الآن',
    notYou: 'سيطلب منك الرابط تسجيل الدخول وإدخال كلمة مرور حسابك: وحده لا يحذف أي شيء.',
    rows: { when: 'الوقت', where: 'المكان (تقريبي)', position: 'الموقع الذي أعلنه الجهاز (غير متحقَّق منه)', device: 'الجهاز', ip: 'عنوان IP' },
    recreate: 'يمكنك إنشاء Kernel جديد فارغ من التطبيق.',
  },
};

export type KernelInterruptedCopy = {
  subject: string;
  title: string;
  greeting: string;
  intro: (n: number) => string;
  pause: (until: string) => string;
  advice: string;
};

export const KERNEL_INTERRUPTED_COPY: Record<KernelEmailLanguage, KernelInterruptedCopy> = {
  fr: {
    subject: 'Ouvertures interrompues de ton Kernel - Meeshy',
    title: 'Ouvertures interrompues',
    greeting: 'Bonjour',
    intro: (n) => `${n} ouvertures de ton Kernel ont été interrompues ces derniers jours. Elles ne rapprochent pas ton Kernel de l'effacement.`,
    pause: (until) => `Une nouvelle ouverture sera possible à partir du ${until}.`,
    advice: "Si ce n'est pas toi, quelqu'un utilise peut-être ton compte : ferme les autres sessions depuis les réglages de Meeshy, puis change ton mot de passe.",
  },
  en: {
    subject: 'Interrupted openings of your Kernel - Meeshy',
    title: 'Interrupted openings',
    greeting: 'Hello',
    intro: (n) => `${n} openings of your Kernel were interrupted in recent days. They do not bring your Kernel any closer to being erased.`,
    pause: (until) => `You can open it again from ${until}.`,
    advice: "If this wasn't you, someone may be using your account: close the other sessions from Meeshy's settings, then change your password.",
  },
  es: {
    subject: 'Aperturas interrumpidas de tu Kernel - Meeshy',
    title: 'Aperturas interrumpidas',
    greeting: 'Hola',
    intro: (n) => `${n} aperturas de tu Kernel se han interrumpido en los últimos días. No acercan tu Kernel al borrado.`,
    pause: (until) => `Podrás volver a abrirlo a partir del ${until}.`,
    advice: 'Si no fuiste tú, puede que alguien esté usando tu cuenta: cierra las demás sesiones desde los ajustes de Meeshy y después cambia tu contraseña.',
  },
  pt: {
    subject: 'Aberturas interrompidas do seu Kernel - Meeshy',
    title: 'Aberturas interrompidas',
    greeting: 'Olá',
    intro: (n) => `${n} aberturas do seu Kernel foram interrompidas nos últimos dias. Elas não deixam seu Kernel mais perto de ser apagado.`,
    pause: (until) => `Você poderá abri-lo de novo a partir de ${until}.`,
    advice: 'Se não foi você, alguém pode estar usando sua conta: encerre as outras sessões nas configurações do Meeshy e depois mude sua senha.',
  },
  it: {
    subject: 'Aperture interrotte del tuo Kernel - Meeshy',
    title: 'Aperture interrotte',
    greeting: 'Ciao',
    intro: (n) => `${n} aperture del tuo Kernel sono state interrotte negli ultimi giorni. Non avvicinano il tuo Kernel alla cancellazione.`,
    pause: (until) => `Potrai aprirlo di nuovo da questa data: ${until}.`,
    advice: 'Se non eri tu, qualcuno potrebbe usare il tuo account: chiudi le altre sessioni dalle impostazioni di Meeshy, poi cambia la password.',
  },
  de: {
    subject: 'Unterbrochene Öffnungen deines Kernels - Meeshy',
    title: 'Unterbrochene Öffnungen',
    greeting: 'Hallo',
    intro: (n) => `${n} Öffnungen deines Kernels wurden in den letzten Tagen unterbrochen. Sie bringen deinen Kernel der Löschung nicht näher.`,
    pause: (until) => `Ab dem ${until} kannst du ihn wieder öffnen.`,
    advice: 'Wenn du das nicht warst, benutzt vielleicht jemand dein Konto: Beende die anderen Sitzungen in den Einstellungen von Meeshy und ändere dann dein Passwort.',
  },
  ar: {
    subject: 'عمليات فتح منقطعة لـ Kernel الخاص بك - Meeshy',
    title: 'عمليات فتح منقطعة',
    greeting: 'مرحبًا',
    intro: (n) => `عدد مرات فتح Kernel الخاص بك التي انقطعت في الأيام الأخيرة: ${n}. وهي لا تقرّب محو Kernel الخاص بك.`,
    pause: (until) => `يمكنك فتحه من جديد ابتداءً من ${until}.`,
    advice: 'إذا لم تكن أنت، فربما يستخدم شخص ما حسابك: أغلق الجلسات الأخرى من إعدادات Meeshy، ثم غيّر كلمة مرورك.',
  },
};
