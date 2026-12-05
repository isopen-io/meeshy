/**
 * **UNE STORY RETENUE SE FIGE OU BOUCLE** (décision du porteur, 2026-10-09,
 * #9821 — miroir de `StoryPlaybackHold`, `StoryViewerView+PlaybackHold.swift`).
 *
 * - `pause` : l'image se fige — la pause demandée (appui long, double tap,
 *   espace), l'onglet caché, un appel en cours.
 * - `loop` : commentaires, options, langues, feuilles « Vues » / « Envoyer »,
 *   profil, composition, et la session PLEIN ÉCRAN ouverte en glissant vers
 *   le haut (directive porteur du 2026-12-05, #21966) — la story JOUE ; à sa fin, elle repart à son début
 *   au lieu de passer à la suivante ou de fermer le lecteur (le minuteur
 *   de `routes/story.tsx` la relance en place quand elle vaut `loop`).
 * - `null` : rien ne la retient, elle avance.
 */
export type StoryPlaybackHold = 'pause' | 'loop';

export function resolveStoryPlaybackHold(causes: {
  readonly paused: boolean;
  readonly engaged: boolean;
  readonly fullscreen: boolean;
}): StoryPlaybackHold | null {
  if (causes.paused) return 'pause';
  return causes.engaged || causes.fullscreen ? 'loop' : null;
}
