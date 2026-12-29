/**
 * LES LIENS, LES MENTIONS ET LES PUBLICATIONS POSÉS SUR LA SCÈNE, FRANÇAIS
 * (#26804, #26805, #26806) — la SOURCE des clés `sceneObject.*`. Les mots que
 * le studio d'iOS dit déjà (`sticker.link.*`, `sticker.mention.*`) sont les
 * siens ; les six autres langues portent exactement ces clés
 * (`satisfies SceneObjectCatalog`, `i18n-scene-object-catalog.test.ts`).
 */
const fr = {
  'sceneObject.link': 'Lien',
  'sceneObject.link.action': 'Poser un lien',
  'sceneObject.link.field': 'Adresse du lien',
  'sceneObject.link.placeholder': 'Collez ou tapez une adresse…',
  'sceneObject.link.refused': 'Seules les adresses web (https) se posent sur la scène',
  'sceneObject.link.forms': 'C’est un lien : choisissez sa forme',
  'sceneObject.link.specimen': 'votre-lien.com',
  'sceneObject.link.becameLink': 'Le texte est devenu un lien',
  'sceneObject.mention': 'Mention',
  'sceneObject.mention.action': 'Mentionner une personne',
  'sceneObject.mention.search': 'Rechercher une personne…',
  'sceneObject.publication': 'Publication',
  'sceneObject.publication.action': 'Poser une publication',
  'sceneObject.publication.field': 'Adresse de la publication',
  'sceneObject.publication.placeholder': 'Collez l’adresse d’une publication…',
  'sceneObject.publication.refused': 'Cette adresse ne mène à aucune publication Meeshy',
  'sceneObject.publication.unreachable': 'Adresse impossible à vérifier pour l’instant. Vérifiez votre connexion, puis réessayez.',
  'sceneObject.paste': 'Coller',
  'sceneObject.place': 'Poser sur la scène',
  'sceneObject.restyle': 'Changer de style',
  'sceneObject.form.link.card': 'Carte de lien',
  'sceneObject.form.link.pill': 'Pastille de lien',
  'sceneObject.form.link.button': 'Bouton de lien',
  'sceneObject.form.link.outline': 'Lien en contour',
  'sceneObject.form.link.dark': 'Lien sur fond sombre',
  'sceneObject.form.link.note': 'Lien sur une note',
  'sceneObject.form.mention.brand': 'Mention Meeshy',
  'sceneObject.form.mention.light': 'Mention claire',
  'sceneObject.form.mention.dark': 'Mention sombre',
  'sceneObject.form.mention.outline': 'Mention en contour',
  'sceneObject.form.mention.neon': 'Mention néon',
  'sceneObject.form.mention.note': 'Mention sur une note',
} as const;

export default fr;
