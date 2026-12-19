/**
 * LA BARRE DE SAISIE SUR UNE LIGNE (#24424, `docs/product/barre-de-saisie-une-ligne/README.md`) — tranche du
 * catalogue : la baguette, ses effets, les portes du champ et la bande vocale. Chaque langue RÉPAND la sienne.
 */
const frComposerLine = {
  'composer.wand.label': 'Effets et protections',
  'composer.wand.armed.one': '{count} effet armé',
  'composer.wand.armed.other': '{count} effets armés',
  'composer.wand.reapply': 'Appui long ou Maj+F10 : réappliquer la dernière combinaison',
  'composer.wand.protection': 'Protection',
  'composer.wand.appearance': 'Apparition',
  'composer.wand.continuous': 'En continu',
  'composer.wand.recent': 'Récemment ici',
  'composer.wand.back': 'Retour',
  'composer.wand.imposed': 'Imposé par le message cité',
  'composer.wand.effect.ephemeral': 'Éphémère',
  'composer.wand.effect.blurred': 'Flou',
  'composer.wand.effect.viewOnce': 'Vue unique',
  'composer.wand.effect.shake': 'Secousse',
  'composer.wand.effect.zoom': 'Zoom',
  'composer.wand.effect.explode': 'Explosion',
  'composer.wand.effect.confetti': 'Confettis',
  'composer.wand.effect.fireworks': 'Feux d’artifice',
  'composer.wand.effect.waoo': 'Waouh',
  'composer.wand.effect.glow': 'Lueur',
  'composer.wand.effect.pulse': 'Pulsation',
  'composer.wand.effect.rainbow': 'Arc-en-ciel',
  'composer.wand.effect.sparkle': 'Scintillant',
  'composer.line.emojiRail': 'Emojis à insérer',
  'composer.line.mention': 'Mentionner quelqu’un',
  'composer.line.photo': 'Prendre une photo',
  'composer.line.photo.hold': 'Appui long ou Maj+F10 : choisir dans la photothèque',
  'composer.line.library': 'Ajouter une image',
  'composer.line.plus.hold': 'Appui long ou Maj+F10 : la caméra',
  'composer.line.sticker': 'Emojis et stickers',
  'composer.line.sticker.hold': 'Appui long ou Maj+F10 : les emojis en grand',
  'composer.line.send.scale': 'Appui bref puis glisser vers le haut pour envoyer en plus grand, vers le bas en plus petit ; au clavier, Maj+↑ ou Maj+↓',
  'composer.line.mic.hold': 'Maintenir pour enregistrer, relâcher pour envoyer, glisser pour annuler ; toucher pour enregistrer sans tenir',
  'composer.line.recording.placeholder': 'Écrire…',
  'composer.line.pending': 'Un message attend',
} as const;

export type ComposerLineCatalogSlice = Readonly<Record<keyof typeof frComposerLine, string>>;

export default frComposerLine;
