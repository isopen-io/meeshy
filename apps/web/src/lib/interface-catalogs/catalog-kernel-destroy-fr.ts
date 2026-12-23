/**
 * LA PAGE `/kernel/destroy` VENUE DU COURRIEL — ses libellés, importés par la
 * seule page qui les rend : les catalogues d'interface (budget
 * `interface_catalogs`) n'en portent rien. `routes/kernel-destroy.tsx`
 * (#21480, #21532).
 */
const frKernelDestroy = {
  'kernelDestroy.title': 'Détruire My Kernel ?',
  'kernelDestroy.body': 'Toutes les copies gardées dans ton coffre — images, vidéos, documents, musiques, messages — seront effacées, sur tous tes appareils. C’est définitif. Les originaux ne sont pas touchés. Si tu en as supprimé un, sa copie est perdue aussi.',
  'kernelDestroy.confirm': 'Détruire mon Kernel',
  'kernelDestroy.keep': 'Garder mon Kernel',
  'kernelDestroy.password': 'Mot de passe du compte',
  'kernelDestroy.wrongPassword': 'Mot de passe incorrect. Rien n’a été effacé.',
  'kernelDestroy.noPassword.title': 'Crée d’abord un mot de passe',
  'kernelDestroy.noPassword.body': 'Pour effacer ton Kernel, il faut le mot de passe de ton compte, et tu n’en as pas encore.',
  'kernelDestroy.noPassword.action': 'Recevoir le lien par e-mail',
  'kernelDestroy.noPassword.sent': 'Crée ton mot de passe avec le lien reçu, puis rouvre le courriel d’alerte.',
  'kernelDestroy.done.title': 'My Kernel est détruit',
  'kernelDestroy.done.body': 'Ton coffre et son contenu sont effacés. Tu pourras en créer un nouveau depuis l’app.',
  'kernelDestroy.home': 'Retour à l’accueil',
  'kernelDestroy.failed.title': 'Kernel non détruit',
  'kernelDestroy.missing': 'Ce lien ne porte pas de code. Ouvre celui du courriel le plus récent.',
  'kernelDestroy.invalid': 'Ce lien a expiré, a déjà servi ou ne correspond pas à ce compte.',
  'kernelDestroy.gone': 'Ton Kernel n’existe déjà plus.',
} as const;

export default frKernelDestroy;
