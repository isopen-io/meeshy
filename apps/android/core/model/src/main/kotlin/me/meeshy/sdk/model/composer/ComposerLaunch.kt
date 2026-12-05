package me.meeshy.sdk.model.composer

/**
 * Ce que le composeur d'une conversation ouvre de lui-même à son arrivée (#22022) : la vue Amis ouvre la conversation
 * directe d'un ami ET lance l'appareil photo (un toucher sur la caméra de sa ligne) ou la feuille des pièces jointes
 * (un appui long).
 */
enum class ComposerLaunch { Camera, Attachments }

/**
 * Une ouverture du composeur en route vers sa conversation : posée par la surface qui ouvre la conversation, prise UNE
 * fois par le fil qui s'affiche. Elle s'oublie au-delà de [WINDOW_MILLIS] : une conversation ouverte bien plus tard,
 * par un autre chemin, ne lance pas l'appareil photo.
 */
data class PendingComposerLaunch(val conversationId: String, val launch: ComposerLaunch, val postedAtMillis: Long) {
    fun isFor(conversationId: String, nowMillis: Long): Boolean =
        this.conversationId == conversationId && nowMillis - postedAtMillis in 0..WINDOW_MILLIS

    companion object {
        /** Le temps d'ouvrir le fil, y compris derrière le code d'une conversation verrouillée. */
        const val WINDOW_MILLIS: Long = 60_000L
    }
}
