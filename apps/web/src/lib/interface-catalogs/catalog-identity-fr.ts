/**
 * CHANGER DE PSEUDO, D’ADRESSE OU DE NUMÉRO (#6326) — la source des clés `identity.*`. Chargée AVEC les feuilles
 * (`lib/i18n-identity-catalog.ts`), jamais au démarrage.
 */
const fr = {
  'identity.username.title': 'Changer de pseudo',
  'identity.username.new': 'Nouveau pseudo',
  'identity.username.rule': 'De {min} à {max} caractères : lettres sans accent, chiffres, - et _. Un changement tous les 30 jours.',
  'identity.email.title': 'Changer d’adresse e-mail',
  'identity.email.new': 'Nouvelle adresse e-mail',
  'identity.phone.title': 'Changer de numéro',
  'identity.phone.new': 'Nouveau numéro',
  'identity.phone.hint': 'Avec l’indicatif du pays, par exemple +33.',
  'identity.password': 'Mot de passe actuel',
  'identity.password.forgot': 'Mot de passe oublié ?',
  'identity.send.email': 'Envoyer le lien',
  'identity.send.phone': 'Envoyer le code',
  'identity.code': 'Code reçu par SMS',
  'identity.verify': 'Vérifier',
  'identity.resend': 'Renvoyer',
  'identity.resent': 'Renvoyé à l’instant.',
  'identity.edit': 'Modifier',
  'identity.sent.email': 'Ouvrez le lien envoyé à {value}. D’ici là, votre adresse actuelle reste en place.',
  'identity.sent.phone': 'Code envoyé au {value}. D’ici là, votre numéro actuel reste en place.',
  'identity.error.wrongPassword': 'Mot de passe incorrect.',
  'identity.error.unchanged': 'C’est déjà le vôtre.',
  'identity.error.taken': 'Indisponible. Choisissez-en un autre.',
  'identity.error.domain': 'Ce fournisseur d’e-mail n’est pas accepté.',
  'identity.error.code': 'Code incorrect.',
  'identity.error.expired': 'Ce code a expiré. Renvoyez-le.',
  'identity.error.noPending': 'Aucun changement en attente. Recommencez.',
  'identity.error.invalid': 'Vérifiez ce champ.',
  'identity.error.signedOut': 'Reconnectez-vous pour continuer.',
  'identity.error.rateLimited': 'Trop de tentatives. Réessayez plus tard.',
  'identity.error.offline': 'Pas de connexion. Vérifiez votre réseau et réessayez.',
  'identity.error.unavailable': 'Le changement n’a pas abouti. Réessayez.',
  'identity.error.nextChange': 'Prochain changement possible le {date}.',
  'identity.waiting': 'Changement demandé vers {value}.',
  'identity.notSent': 'Le message n’est pas parti vers {value}.',
  'identity.error.rateLimitedIn': 'Trop de tentatives. Attendez {delay}.',
  'identity.error.replaced': 'La demande a changé. Saisissez le nouveau code.',
} as const;

export default fr;
