## 2026-12-05 : le chrome du lecteur de stories est DÉRIVÉ d'une loi, le plein écran boucle et la scène n'y est plus jamais couverte (#21966)

**Contexte.** Directive porteur du 2026-12-05 (`docs/product/meeshy-reader-modele.md` § « Les deux gestes du lecteur de stories »). Le lecteur portait trois défauts liés. (1) La visibilité du chrome était POSÉE à la main par trois sites (l'overlay de gestes, le glisser vertical, le menu « … »), avec une sémantique INVERSÉE en session plein écran : l'appui long y RÉVÉLAIT le chrome (`onChromeVisibilityChange(isFullscreenStorySession)`). (2) La session plein écran COUVRAIT le viewport (`StoryCanvasFraming.resolve(.immersive)` rendait un `coverScale`, #6806) : la scène 9:16 y était rognée. (3) En plein écran, la story avançait seule.

**Décision.**
1. **Le chrome est dérivé.** `StoryReaderChromeLaw.isVisible(isFullscreenSession:isHoldPaused:)` (`StoryGestureDecisions.swift`, pure) : visible ⇔ ni session plein écran, ni pause d'appui long. Un seul site écrit `chromeVisible` : le modificateur `StoryPauseAndChromeEffects` (`StoryViewerView+PlaybackHold.swift`), sur chaque changement du verdict. L'overlay ne connaît plus ni le chrome ni le plein écran : il dit `onLongPressFreeze()` une fois par gel. Le glisser vertical et le menu n'écrivent que `isFullscreenStorySession`.
2. **`isHoldPaused` distingue la pause d'appui long** des autres pauses explicites (double tap, pause système), qui partagent `isLongPressPaused` et ne touchent pas au chrome. Il retombe à toute reprise (second appui long, toucher de bord, double tap, changement de story), donc aucun de ces chemins n'a à rendre le chrome.
3. **La session plein écran est une cause de BOUCLE** (`StoryPlaybackCauses.fullscreenSession`) ; la pause l'emporte (`StoryPlaybackHold.resolve`).
4. **`.immersive` est ajusté, comme `.free`** : `StoryCanvasFraming.resolve` rend l'identité pour les deux (SDK). Les bandes restent habillées par `SceneFloorView`, déjà monté dans les deux états.
5. **Données** : `hold_pause` au gel de l'appui long, `swipe_next_author` au cube validé vers l'auteur suivant (`StoryNavigationTelemetry`).

**Conséquences.**
- Aucun geste ne révèle le chrome en plein écran : on en sort par glisser vers le bas. L'entrée « Quitter le plein écran » du menu « … » n'est donc plus atteignable depuis le plein écran lui-même (le menu est dans le chrome masqué) ; elle ne sert plus qu'à y ENTRER.
- `MediaStageFraming.coverScale` (SDK) n'a plus de consommateur de production ; il reste, testé.
- Témoins : `StoryReaderChromeLawTests`, `StoryPlaybackHoldRuleTests` (boucle, pause prioritaire), `StoryCanvasFramingTests` (la scène tient entière sur un viewport plus étroit et plus large que 9:16), `SocialEventsV2SurfacesTests` (les deux événements).
