/**
 * Ce que la personne LIT quand un contact de son compte change (#26844) : le
 * refus d'un appareil trop récent ou d'un numéro impossible à contrôler, et
 * l'avis au contact déjà vérifié. Mêmes langues, et même repli, que les e-mails
 * (`services/email/translations.ts`).
 */
export type ContactChannel = 'email' | 'phone';

/** Un contact vérifié en a REMPLACÉ un autre, s'est AJOUTÉ au compte, ou a été changé par l'ÉQUIPE. */
export type ContactChangeKind = 'replaced' | 'added' | 'team';

/** `{value}` : le nouveau contact, masqué. */
type ContactNotice = { readonly title: string; readonly notice: string };

type ContactReplacementText = { readonly tooRecent: string } & Readonly<Record<ContactChangeKind, ContactNotice>>;

type ContactTexts = {
  readonly email: ContactReplacementText;
  readonly phone: ContactReplacementText & {
    /** L'équipe a retiré le numéro sans en poser d'autre. */
    readonly teamRemoved: string;
    readonly checkUnavailable: string;
  };
};

const TEXTS: Readonly<Record<string, ContactTexts>> = {
  fr: {
    email: {
      tooRecent: 'Pour protéger votre compte, un appareil connecté depuis moins de 48 h ne peut pas remplacer une adresse e-mail vérifiée. Réessayez plus tard, utilisez un appareil connecté depuis plus longtemps, ou passez par meeshy.me avec votre mot de passe.',
      replaced: {
        title: 'Votre adresse e-mail a été remplacée',
        notice: 'L’adresse e-mail de votre compte Meeshy est maintenant {value}. Si ce n’est pas vous, changez votre mot de passe, fermez les sessions que vous ne reconnaissez pas et écrivez à security@meeshy.me.',
      },
      added: {
        title: 'Une adresse e-mail a été ajoutée à votre compte',
        notice: 'L’adresse e-mail {value} a été ajoutée à votre compte Meeshy. Dans 48 h, elle pourra servir à le récupérer. Si ce n’est pas vous, changez votre mot de passe, fermez les sessions que vous ne reconnaissez pas et écrivez à security@meeshy.me.',
      },
      team: {
        title: 'L’équipe Meeshy a changé l’adresse e-mail de votre compte',
        notice: 'L’adresse e-mail de votre compte Meeshy est maintenant {value}. C’est l’équipe Meeshy qui l’a changée. Si vous ne l’avez pas demandé, écrivez à security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'Pour protéger votre compte, un appareil connecté depuis moins de 48 h ne peut pas remplacer un numéro vérifié. Réessayez plus tard, utilisez un appareil connecté depuis plus longtemps, ou passez par meeshy.me avec votre mot de passe.',
      replaced: {
        title: 'Votre numéro de téléphone a été remplacé',
        notice: 'Le numéro de votre compte Meeshy est maintenant {value}. Si ce n’est pas vous, changez votre mot de passe, fermez les sessions que vous ne reconnaissez pas et écrivez à security@meeshy.me.',
      },
      added: {
        title: 'Un numéro a été ajouté à votre compte',
        notice: 'Le numéro {value} a été ajouté à votre compte Meeshy. Dans 48 h, il pourra servir à le récupérer. Si ce n’est pas vous, changez votre mot de passe, fermez les sessions que vous ne reconnaissez pas et écrivez à security@meeshy.me.',
      },
      team: {
        title: 'L’équipe Meeshy a changé le numéro de votre compte',
        notice: 'Le numéro de votre compte Meeshy est maintenant {value}. C’est l’équipe Meeshy qui l’a changé. Si vous ne l’avez pas demandé, écrivez à security@meeshy.me.',
      },
      teamRemoved: 'Votre compte Meeshy n’a plus de numéro : l’équipe Meeshy l’a retiré. Si vous ne l’avez pas demandé, écrivez à security@meeshy.me.',
      checkUnavailable: 'Votre numéro ne peut pas être contrôlé pour le moment. Réessayez dans un instant.',
    },
  },
  en: {
    email: {
      tooRecent: 'To protect your account, a device signed in for less than 48 h cannot replace a verified email address. Try again later, use a device that has been signed in longer, or go to meeshy.me with your password.',
      replaced: {
        title: 'Your email address was replaced',
        notice: 'The email address of your Meeshy account is now {value}. If this was not you, change your password, close the sessions you do not recognize and write to security@meeshy.me.',
      },
      added: {
        title: 'An email address was added to your account',
        notice: 'The email address {value} was added to your Meeshy account. In 48 h, it can be used to recover it. If this was not you, change your password, close the sessions you do not recognize and write to security@meeshy.me.',
      },
      team: {
        title: 'The Meeshy team changed the email address of your account',
        notice: 'The email address of your Meeshy account is now {value}. The Meeshy team changed it. If you did not ask for this, write to security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'To protect your account, a device signed in for less than 48 h cannot replace a verified phone number. Try again later, use a device that has been signed in longer, or go to meeshy.me with your password.',
      replaced: {
        title: 'Your phone number was replaced',
        notice: 'The phone number of your Meeshy account is now {value}. If this was not you, change your password, close the sessions you do not recognize and write to security@meeshy.me.',
      },
      added: {
        title: 'A phone number was added to your account',
        notice: 'The phone number {value} was added to your Meeshy account. In 48 h, it can be used to recover it. If this was not you, change your password, close the sessions you do not recognize and write to security@meeshy.me.',
      },
      team: {
        title: 'The Meeshy team changed the phone number of your account',
        notice: 'The phone number of your Meeshy account is now {value}. The Meeshy team changed it. If you did not ask for this, write to security@meeshy.me.',
      },
      teamRemoved: 'Your Meeshy account no longer has a phone number: the Meeshy team removed it. If you did not ask for this, write to security@meeshy.me.',
      checkUnavailable: 'Your phone number cannot be checked right now. Try again in a moment.',
    },
  },
  es: {
    email: {
      tooRecent: 'Para proteger tu cuenta, un dispositivo conectado desde hace menos de 48 h no puede sustituir una dirección de correo verificada. Inténtalo más tarde, usa un dispositivo conectado desde hace más tiempo o entra en meeshy.me con tu contraseña.',
      replaced: {
        title: 'Tu dirección de correo se ha sustituido',
        notice: 'La dirección de correo de tu cuenta Meeshy es ahora {value}. Si no has sido tú, cambia tu contraseña, cierra las sesiones que no reconozcas y escribe a security@meeshy.me.',
      },
      added: {
        title: 'Se ha añadido una dirección de correo a tu cuenta',
        notice: 'La dirección de correo {value} se ha añadido a tu cuenta Meeshy. Dentro de 48 h podrá servir para recuperarla. Si no has sido tú, cambia tu contraseña, cierra las sesiones que no reconozcas y escribe a security@meeshy.me.',
      },
      team: {
        title: 'El equipo de Meeshy ha cambiado la dirección de correo de tu cuenta',
        notice: 'La dirección de correo de tu cuenta Meeshy es ahora {value}. La ha cambiado el equipo de Meeshy. Si no lo has pedido, escribe a security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'Para proteger tu cuenta, un dispositivo conectado desde hace menos de 48 h no puede sustituir un número verificado. Inténtalo más tarde, usa un dispositivo conectado desde hace más tiempo o entra en meeshy.me con tu contraseña.',
      replaced: {
        title: 'Tu número de teléfono se ha sustituido',
        notice: 'El número de tu cuenta Meeshy es ahora {value}. Si no has sido tú, cambia tu contraseña, cierra las sesiones que no reconozcas y escribe a security@meeshy.me.',
      },
      added: {
        title: 'Se ha añadido un número a tu cuenta',
        notice: 'El número {value} se ha añadido a tu cuenta Meeshy. Dentro de 48 h podrá servir para recuperarla. Si no has sido tú, cambia tu contraseña, cierra las sesiones que no reconozcas y escribe a security@meeshy.me.',
      },
      team: {
        title: 'El equipo de Meeshy ha cambiado el número de tu cuenta',
        notice: 'El número de tu cuenta Meeshy es ahora {value}. Lo ha cambiado el equipo de Meeshy. Si no lo has pedido, escribe a security@meeshy.me.',
      },
      teamRemoved: 'Tu cuenta Meeshy ya no tiene número: el equipo de Meeshy lo ha retirado. Si no lo has pedido, escribe a security@meeshy.me.',
      checkUnavailable: 'Tu número no se puede comprobar en este momento. Inténtalo de nuevo en un instante.',
    },
  },
  pt: {
    email: {
      tooRecent: 'Para proteger a sua conta, um dispositivo ligado há menos de 48 h não pode substituir um endereço de e-mail verificado. Tente mais tarde, use um dispositivo ligado há mais tempo ou aceda a meeshy.me com a sua palavra-passe.',
      replaced: {
        title: 'O seu endereço de e-mail foi substituído',
        notice: 'O endereço de e-mail da sua conta Meeshy é agora {value}. Se não foi você, altere a sua palavra-passe, termine as sessões que não reconhece e escreva para security@meeshy.me.',
      },
      added: {
        title: 'Foi adicionado um endereço de e-mail à sua conta',
        notice: 'O endereço de e-mail {value} foi adicionado à sua conta Meeshy. Dentro de 48 h poderá servir para a recuperar. Se não foi você, altere a sua palavra-passe, termine as sessões que não reconhece e escreva para security@meeshy.me.',
      },
      team: {
        title: 'A equipa Meeshy alterou o endereço de e-mail da sua conta',
        notice: 'O endereço de e-mail da sua conta Meeshy é agora {value}. Foi a equipa Meeshy que o alterou. Se não o pediu, escreva para security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'Para proteger a sua conta, um dispositivo ligado há menos de 48 h não pode substituir um número verificado. Tente mais tarde, use um dispositivo ligado há mais tempo ou aceda a meeshy.me com a sua palavra-passe.',
      replaced: {
        title: 'O seu número de telefone foi substituído',
        notice: 'O número da sua conta Meeshy é agora {value}. Se não foi você, altere a sua palavra-passe, termine as sessões que não reconhece e escreva para security@meeshy.me.',
      },
      added: {
        title: 'Foi adicionado um número à sua conta',
        notice: 'O número {value} foi adicionado à sua conta Meeshy. Dentro de 48 h poderá servir para a recuperar. Se não foi você, altere a sua palavra-passe, termine as sessões que não reconhece e escreva para security@meeshy.me.',
      },
      team: {
        title: 'A equipa Meeshy alterou o número da sua conta',
        notice: 'O número da sua conta Meeshy é agora {value}. Foi a equipa Meeshy que o alterou. Se não o pediu, escreva para security@meeshy.me.',
      },
      teamRemoved: 'A sua conta Meeshy já não tem número: a equipa Meeshy retirou-o. Se não o pediu, escreva para security@meeshy.me.',
      checkUnavailable: 'O seu número não pode ser verificado neste momento. Tente novamente dentro de instantes.',
    },
  },
  it: {
    email: {
      tooRecent: 'Per proteggere il tuo account, un dispositivo connesso da meno di 48 h non può sostituire un indirizzo e-mail verificato. Riprova più tardi, usa un dispositivo connesso da più tempo o vai su meeshy.me con la tua password.',
      replaced: {
        title: 'Il tuo indirizzo e-mail è stato sostituito',
        notice: 'L’indirizzo e-mail del tuo account Meeshy è ora {value}. Se non sei stato tu, cambia la password, chiudi le sessioni che non riconosci e scrivi a security@meeshy.me.',
      },
      added: {
        title: 'Un indirizzo e-mail è stato aggiunto al tuo account',
        notice: 'L’indirizzo e-mail {value} è stato aggiunto al tuo account Meeshy. Tra 48 h potrà servire a recuperarlo. Se non sei stato tu, cambia la password, chiudi le sessioni che non riconosci e scrivi a security@meeshy.me.',
      },
      team: {
        title: 'Il team Meeshy ha cambiato l’indirizzo e-mail del tuo account',
        notice: 'L’indirizzo e-mail del tuo account Meeshy è ora {value}. Lo ha cambiato il team Meeshy. Se non l’hai chiesto, scrivi a security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'Per proteggere il tuo account, un dispositivo connesso da meno di 48 h non può sostituire un numero verificato. Riprova più tardi, usa un dispositivo connesso da più tempo o vai su meeshy.me con la tua password.',
      replaced: {
        title: 'Il tuo numero di telefono è stato sostituito',
        notice: 'Il numero del tuo account Meeshy è ora {value}. Se non sei stato tu, cambia la password, chiudi le sessioni che non riconosci e scrivi a security@meeshy.me.',
      },
      added: {
        title: 'Un numero è stato aggiunto al tuo account',
        notice: 'Il numero {value} è stato aggiunto al tuo account Meeshy. Tra 48 h potrà servire a recuperarlo. Se non sei stato tu, cambia la password, chiudi le sessioni che non riconosci e scrivi a security@meeshy.me.',
      },
      team: {
        title: 'Il team Meeshy ha cambiato il numero del tuo account',
        notice: 'Il numero del tuo account Meeshy è ora {value}. Lo ha cambiato il team Meeshy. Se non l’hai chiesto, scrivi a security@meeshy.me.',
      },
      teamRemoved: 'Il tuo account Meeshy non ha più un numero: il team Meeshy lo ha rimosso. Se non l’hai chiesto, scrivi a security@meeshy.me.',
      checkUnavailable: 'Il tuo numero non può essere controllato in questo momento. Riprova tra un istante.',
    },
  },
  de: {
    email: {
      tooRecent: 'Zum Schutz deines Kontos kann ein Gerät, das seit weniger als 48 h angemeldet ist, keine bestätigte E-Mail-Adresse ersetzen. Versuche es später erneut, nutze ein länger angemeldetes Gerät oder gehe mit deinem Passwort auf meeshy.me.',
      replaced: {
        title: 'Deine E-Mail-Adresse wurde ersetzt',
        notice: 'Die E-Mail-Adresse deines Meeshy-Kontos lautet jetzt {value}. Wenn du das nicht warst, ändere dein Passwort, beende unbekannte Sitzungen und schreibe an security@meeshy.me.',
      },
      added: {
        title: 'Deinem Konto wurde eine E-Mail-Adresse hinzugefügt',
        notice: 'Die E-Mail-Adresse {value} wurde deinem Meeshy-Konto hinzugefügt. In 48 h kann sie zur Wiederherstellung dienen. Wenn du das nicht warst, ändere dein Passwort, beende unbekannte Sitzungen und schreibe an security@meeshy.me.',
      },
      team: {
        title: 'Das Meeshy-Team hat die E-Mail-Adresse deines Kontos geändert',
        notice: 'Die E-Mail-Adresse deines Meeshy-Kontos lautet jetzt {value}. Das Meeshy-Team hat sie geändert. Wenn du das nicht angefordert hast, schreibe an security@meeshy.me.',
      },
    },
    phone: {
      tooRecent: 'Zum Schutz deines Kontos kann ein Gerät, das seit weniger als 48 h angemeldet ist, keine bestätigte Nummer ersetzen. Versuche es später erneut, nutze ein länger angemeldetes Gerät oder gehe mit deinem Passwort auf meeshy.me.',
      replaced: {
        title: 'Deine Telefonnummer wurde ersetzt',
        notice: 'Die Nummer deines Meeshy-Kontos lautet jetzt {value}. Wenn du das nicht warst, ändere dein Passwort, beende unbekannte Sitzungen und schreibe an security@meeshy.me.',
      },
      added: {
        title: 'Deinem Konto wurde eine Telefonnummer hinzugefügt',
        notice: 'Die Nummer {value} wurde deinem Meeshy-Konto hinzugefügt. In 48 h kann sie zur Wiederherstellung dienen. Wenn du das nicht warst, ändere dein Passwort, beende unbekannte Sitzungen und schreibe an security@meeshy.me.',
      },
      team: {
        title: 'Das Meeshy-Team hat die Nummer deines Kontos geändert',
        notice: 'Die Nummer deines Meeshy-Kontos lautet jetzt {value}. Das Meeshy-Team hat sie geändert. Wenn du das nicht angefordert hast, schreibe an security@meeshy.me.',
      },
      teamRemoved: 'Dein Meeshy-Konto hat keine Nummer mehr: Das Meeshy-Team hat sie entfernt. Wenn du das nicht angefordert hast, schreibe an security@meeshy.me.',
      checkUnavailable: 'Deine Nummer kann gerade nicht geprüft werden. Versuche es gleich noch einmal.',
    },
  },
};

export function contactReplacementText<Channel extends ContactChannel>(language: string, channel: Channel): ContactTexts[Channel] {
  return (TEXTS[language] ?? TEXTS.fr!)[channel];
}

export type ContactAlertType = `${ContactChannel}_${ContactChangeKind}`;

const CONTACT_ALERT = /^(email|phone)_(replaced|added|team)$/;

/** L'en-tête de l'e-mail d'alerte (`getAlertTypeLabel`) ; `null` pour toute autre alerte. */
export function contactAlertLabel(alertType: string, language: string) {
  const [, channel, kind] = CONTACT_ALERT.exec(alertType) ?? [];
  if (!channel || !kind) return null;
  const { title } = contactReplacementText(language, channel as ContactChannel)[kind as ContactChangeKind];
  return { label: title, description: title, icon: '⚠️', isInfo: false };
}
