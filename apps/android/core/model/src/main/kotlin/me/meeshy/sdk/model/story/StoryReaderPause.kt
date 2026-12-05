package me.meeshy.sdk.model.story

/**
 * La pause du lecteur de stories et sa CAUSE (directive porteur 2026-12-05, #21966 ; iOS `isLongPressPaused` +
 * `isHoldPaused`). Toutes les causes figent la lecture ; **seule la pause d'appui long masque le chrome**. Le double
 * toucher, une interruption du système et un moment de jeu figent sans y toucher.
 */
public data class StoryReaderPause(
    val cause: Cause? = null,
    val gameMomentShown: Boolean = false,
) {
    public enum class Cause { LongPress, DoubleTap, System }

    /** Une pause que l'utilisateur lève lui-même : second appui long, double toucher, toucher de bord. */
    val isUserPaused: Boolean get() = cause != null

    val isPaused: Boolean get() = isUserPaused || gameMomentShown

    val hidesChrome: Boolean get() = cause == Cause.LongPress

    /** Une story déjà figée garde sa cause : la première pause est celle que l'utilisateur voit. */
    public fun paused(by: Cause): StoryReaderPause = if (isPaused) this else copy(cause = by)

    public fun resumed(): StoryReaderPause = copy(cause = null)

    public fun withGameMoment(shown: Boolean): StoryReaderPause = copy(gameMomentShown = shown)
}
