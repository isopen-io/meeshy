/**
 * « MES SONS » (#9848), FRANÇAIS — la SOURCE des clés `soundsMine.*` :
 * l'écran `/me/sounds` (Réglages › Outils), la bibliothèque de l'auteur et le
 * retrait d'un son. Hors du catalogue d'interface, arrivé à son plafond :
 * chargé par l'écran (`i18n-sounds-mine-catalog.ts`, `routes/sounds-mine.tsx`),
 * jamais au démarrage. La rangée de Réglages (`settings.tools.sounds`) reste
 * dans `catalog-fr.ts`.
 */
const fr = {
  'soundsMine.title': 'Mes sons',
  'soundsMine.back': 'Retour aux réglages',
  'soundsMine.empty.title': 'Aucun son',
  'soundsMine.empty.subtitle': 'Les sons que vous importez ou qui sont extraits de vos vidéos apparaîtront ici.',
  'soundsMine.empty.question': 'D’où viennent mes sons ?',
  'soundsMine.error.title': 'Impossible de charger vos sons',
  'soundsMine.untitled': 'Son original',
  'soundsMine.posts.one': '{count} publication',
  'soundsMine.posts.other': '{count} publications',
  'soundsMine.action.remove': 'Retirer de ma bibliothèque',
  'soundsMine.remove.title': 'Retirer ce son de votre bibliothèque ?',
  'soundsMine.remove.confirm': 'Retirer',
  'soundsMine.remove.body.unused': 'Ce son disparaîtra de votre bibliothèque et ne pourra plus être ajouté à une publication.',
  'soundsMine.remove.body.one': '{count} publication l’utilise encore : elle continuera de le jouer. Il disparaîtra de votre bibliothèque et ne pourra plus être ajouté à une nouvelle publication.',
  'soundsMine.remove.body.other': '{count} publications l’utilisent encore : elles continueront de le jouer. Il disparaîtra de votre bibliothèque et ne pourra plus être ajouté à une nouvelle publication.',
  'soundsMine.remove.success': 'Son retiré de votre bibliothèque',
  'soundsMine.remove.failure': 'Le son n’a pas pu être retiré. Réessayez.',
  'soundsMine.offline': 'Hors ligne — retirer ou renommer sera possible au retour du réseau.',
  'soundsMine.preview.play': 'Écouter',
  'soundsMine.preview.stop': 'Arrêter',
  'soundsMine.preview.preparing': 'Préparation…',
  'soundsMine.preview.failure': 'Ce son ne peut pas être lu.',
  'soundsMine.action.rename': 'Renommer',
  'soundsMine.rename.field': 'Titre du son',
  'soundsMine.rename.public': 'Visible par tous',
  'soundsMine.rename.failure': 'Le son n’a pas pu être renommé. Réessayez.',
  'soundsMine.plays.one': '{count} lecture',
  'soundsMine.plays.other': '{count} lectures',
} as const;

export default fr;
