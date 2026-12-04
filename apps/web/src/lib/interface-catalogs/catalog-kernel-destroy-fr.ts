/**
 * LE LIEN « TOUT SUPPRIMER » DE MY KERNEL (`/kernel/destroy`, #21482) — la source des clés `kernelDestroy.*`. Chargée
 * AVEC la page (`lib/i18n-kernel-destroy-catalog.ts`), jamais au démarrage.
 */
const fr = {
  'kernelDestroy.ask.title': 'Tout supprimer dans My Kernel ?',
  'kernelDestroy.ask.body': 'Le coffre et tout ce qu’il contient seront effacés définitivement. Personne, pas même Meeshy, ne pourra les récupérer.',
  'kernelDestroy.ask.confirm': 'Tout supprimer',
  'kernelDestroy.ask.working': 'Suppression…',
  'kernelDestroy.done.title': 'My Kernel est supprimé',
  'kernelDestroy.done.body': 'Le coffre et son contenu sont effacés. Vous pourrez en créer un nouveau depuis les réglages.',
  'kernelDestroy.failed.title': 'Coffre non supprimé',
  'kernelDestroy.missing': 'Ce lien ne porte pas de code. Ouvrez celui du courriel le plus récent.',
  'kernelDestroy.invalid': 'Ce lien ne correspond à aucun coffre de ce compte, ou il a déjà servi.',
} as const;

export default fr;
