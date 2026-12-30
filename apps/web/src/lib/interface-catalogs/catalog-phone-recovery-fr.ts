/**
 * RÉCUPÉRER SON COMPTE PAR TÉLÉPHONE, REPRENDRE SON NUMÉRO À L’INSCRIPTION (#6650) — la source des clés
 * `phoneRecovery.*`. Chargée au geste (`lib/i18n-phone-recovery-catalog.ts`), jamais au démarrage.
 */
const fr = {
  'phoneRecovery.lead': 'Recevez un code par SMS.',
  'phoneRecovery.find': 'Trouver mon compte',
  'phoneRecovery.found': 'Compte trouvé. Écrivez son pseudo et son adresse en entier pour recevoir le code.',
  'phoneRecovery.found.username': 'Pseudo',
  'phoneRecovery.found.email': 'Adresse e-mail',
  'phoneRecovery.found.submit': 'Recevoir le code',
  'phoneRecovery.sent': 'Code envoyé par SMS au {phone}.',
  'phoneRecovery.code': 'Code reçu par SMS',
  'phoneRecovery.verify': 'Vérifier',
  'phoneRecovery.resend': 'Renvoyer le code',
  'phoneRecovery.resent': 'Code renvoyé.',
  'phoneRecovery.restart': 'Changer de numéro',
  'phoneRecovery.working': 'Un instant…',
  'phoneRecovery.error.notFound': 'Aucun compte ne peut être retrouvé avec ce numéro.',
  'phoneRecovery.error.mismatch': 'Ces informations ne correspondent pas à ce compte.',
  'phoneRecovery.error.exhausted': 'Trop d’essais. Attendez {delay} avant de recommencer.',
  'phoneRecovery.error.code': 'Code incorrect ou expiré.',
  'phoneRecovery.error.expired': 'La demande a expiré. Recommencez.',
  'phoneRecovery.error.rateLimited': 'Trop de tentatives. Réessayez plus tard.',
  'phoneRecovery.error.offline': 'Pas de connexion. Vérifiez votre réseau et réessayez.',
  'phoneRecovery.error.failed': 'Cela n’a pas abouti. Réessayez.',
  'phoneRecovery.transfer.title': 'Ce numéro est rattaché à un autre compte',
  'phoneRecovery.transfer.body': 'S’il est à vous, prouvez-le par SMS. L’autre compte n’aura plus ce numéro pour se connecter, et son titulaire sera prévenu.',
  'phoneRecovery.transfer.action': 'Reprendre ce numéro',
  'phoneRecovery.transfer.signIn': 'C’est mon compte : me connecter',
  'phoneRecovery.transfer.otherNumber': 'Saisir un autre numéro',
  'phoneRecovery.transfer.claim': 'Un numéro repris ne peut pas accompagner une adresse déjà utilisée. Saisissez une autre adresse.',
  'phoneRecovery.transfer.notMoved': 'Votre compte est créé, mais ce numéro n’a pas pu être repris.',
  'phoneRecovery.transfer.addNumber': 'Ajouter mon numéro',
  'phoneRecovery.transfer.continue': 'Continuer',
} as const;

export default fr;
