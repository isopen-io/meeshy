/**
 * LES RELAIS DE L'ÉCRAN D'APPEL (#24828) — un `import()` laisse dans le chunk qui l'écrit la liste de préchargement de
 * TOUT ce que sa cible atteint. Les modes Effets et Montage atteignent la galerie et l'envoi d'une pièce jointe
 * (`attachment`, `file-delivery-host`, `save-to-gallery`, `photo-develop`, `recording-codec`), l'atelier des cadres les
 * polices et les modèles de carte (`story-fonts`, `message-card-templates`, `brand`, `text-fit`), le cadre en direct les
 * packs et l'apparence d'une conversation, la feuille des personnes l'annuaire et les demandes d'amis. Écrites dans
 * `call_overlay`, ces listes le faisaient grossir de chaque découpage d'un écran sans lien avec l'appel. Écrites ici,
 * elles vivent dans ce petit chunk, préchargé avec elles quand l'appel vit (`PREFETCH`).
 */
export const loadEffectsMode = () => import('./call-effects-mode');
export const loadMontageMode = () => import('./call-montage-mode');
export const loadFrameStudio = () => import('@/lib/calls/frames/frame-studio');
export const loadPeopleSheet = () => import('./call-people-sheet');
/* « Sortie » partage le corps des feuilles d'appel (`call-sheet`, son code et ses styles) avec la feuille des personnes et celle du refus. */
export const loadDevicesSheet = () => import('./call-devices-sheet');
export const loadLiveFrameLayer = () => import('./call-live-frame-layer');
/* Le catalogue d'enregistrement, lu par le choix « Enregistrer » quand il est scellé : son `import()` vit ici, pour ne pas allonger la liste de préchargement de `call_overlay`. */
export const loadRecordingCatalog = () => import('@/lib/i18n-call-recording-catalog');
