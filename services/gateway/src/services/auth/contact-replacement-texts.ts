/**
 * Ce que la personne LIT quand un contact de son compte change (#26844) : le
 * refus d'un appareil trop récent, et l'avis au contact déjà vérifié. Mêmes langues,
 * et même repli, que les e-mails (`services/email/translations.ts`).
 */
export type ContactChannel = 'email' | 'phone';

/** Un contact vérifié en a REMPLACÉ un autre, ou s'est AJOUTÉ au compte. */
export type ContactChangeKind = 'replaced' | 'added';

/** `{value}` : le nouveau contact, masqué. */
type ContactNotice = { readonly title: string; readonly notice: string };

type ContactReplacementText = { readonly tooRecent: string } & Readonly<Record<ContactChangeKind, ContactNotice>>;

const TEXTS: Readonly<Record<string, Readonly<Record<ContactChannel, ContactReplacementText>>>> = {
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
    },
  },
};

export function contactReplacementText(language: string, channel: ContactChannel): ContactReplacementText {
  return (TEXTS[language] ?? TEXTS.fr!)[channel];
}

export type ContactAlertType = `${ContactChannel}_${ContactChangeKind}`;

const CONTACT_ALERT = /^(email|phone)_(replaced|added)$/;

/** L'en-tête de l'e-mail d'alerte (`getAlertTypeLabel`) ; `null` pour toute autre alerte. */
export function contactAlertLabel(alertType: string, language: string) {
  const [, channel, kind] = CONTACT_ALERT.exec(alertType) ?? [];
  if (!channel || !kind) return null;
  const { title } = contactReplacementText(language, channel as ContactChannel)[kind as ContactChangeKind];
  return { label: title, description: title, icon: '⚠️', isInfo: false };
}
