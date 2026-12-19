/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const frKernelDestroy = {
  'kernelDestroy.title': 'Détruire My Kernel ?',
  'kernelDestroy.body': 'Tout ce que contient votre coffre — images, vidéos, documents, musiques — sera effacé, sur tous vos appareils. C’est irréversible : personne, pas même Meeshy, ne pourra rien récupérer.',
  'kernelDestroy.confirm': 'Détruire mon Kernel',
  'kernelDestroy.keep': 'Garder mon Kernel',
  'kernelDestroy.done.title': 'My Kernel est détruit',
  'kernelDestroy.done.body': 'Votre coffre et son contenu sont effacés. Vous pourrez en créer un nouveau depuis l’app.',
  'kernelDestroy.home': 'Retour à l’accueil',
  'kernelDestroy.failed.title': 'Kernel non détruit',
  'kernelDestroy.missing': 'Ce lien ne porte pas de code. Ouvrez celui du courriel le plus récent.',
  'kernelDestroy.invalid': 'Ce lien a expiré, a déjà servi ou ne correspond pas à ce compte.',
  'kernelDestroy.gone': 'Votre Kernel n’existe déjà plus.',
} as const;

export default frKernelDestroy;
