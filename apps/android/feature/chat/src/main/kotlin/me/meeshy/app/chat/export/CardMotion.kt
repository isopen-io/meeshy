package me.meeshy.app.chat.export

import kotlin.math.ceil
import me.meeshy.sdk.model.imagine.CardClipHandle
import me.meeshy.sdk.model.imagine.CardClipLength
import me.meeshy.sdk.model.imagine.CardClipOutput
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.model.imagine.ImagerClipLaw

/** Ce qu'« Imager » écrit. [clip] : la sortie animée que la loi de l'extrait connaît ; `null` : une image. */
enum class CardOutputKind(val clip: CardClipOutput?) { IMAGE(null), GIF(CardClipOutput.GIF), VIDEO(CardClipOutput.VIDEO) }

/** Le média qui joue dans une sortie animée ; [seconds] : la durée annoncée, celle du fichier fait foi. */
data class CardPlayable(val id: String, val url: String, val seconds: Double?, val isVideo: Boolean)

/** Ce que l'utilisateur a réglé pour un média et une sortie. [window] : les poignées ont décidé, aucune durée n'est allumée. */
data class CardClipChoice(val length: CardClipLength? = null, val window: CardClipWindow? = null, val start: Double = 0.0)

/** Le passage qui part, et ce qui le règle. */
data class CardExcerpt(val output: CardClipOutput, val total: Double?, val length: CardClipLength?, val window: CardClipWindow) {

    /** « Tout » d'abord : le choix par défaut se voit sans défiler. */
    val lengths: List<CardClipLength> get() = ImagerClipLaw.lengths(output, total).sortedBy { it != CardClipLength.ALL }

    fun chosen(next: CardClipLength) = CardClipChoice(length = next, start = window.start)

    /** Une poignée tirée jusqu'à [to] : l'autre bord ne bouge pas. Sans durée connue, rien ne se tire. */
    fun trimmed(handle: CardClipHandle, to: Double): CardClipChoice? = total?.let { whole ->
        ImagerClipLaw.trimmed(window, handle, to, output, whole).let { CardClipChoice(window = it, start = it.start) }
    }
}

/**
 * **CE QUI S'ANIME SUR UNE CARTE** (`docs/product/imager-vue-finale.md` § 9), loi pure : ce qui joue, les sorties qu'il offre et le
 * passage qui part.
 */
object CardMotion {

    /** Une vidéo gardée avec la réponse, sinon le son, sinon la vidéo du support. */
    fun playable(card: ImagerCard): CardPlayable? {
        fun video(media: CardMedia?) = media?.takeIf { it.kind == CardMediaKind.VIDEO && it.id in card.framable }
            ?.let { CardPlayable(it.id, it.url, it.durationSeconds, isVideo = true) }
        val sound = card.subject.sound?.let { sound -> sound.url?.let { CardPlayable(sound.id, it, sound.durationSeconds, isVideo = false) } }
        return card.subject.media.firstNotNullOfOrNull(::video) ?: sound ?: video(card.subject.hero)
    }

    /** Un son n'a pas de GIF : muet, il ne dirait rien. */
    fun outputs(playable: CardPlayable?, scrolls: Boolean, backdropVideo: Boolean): List<CardOutputKind> = when {
        playable?.isVideo == true -> CardOutputKind.entries
        playable != null || scrolls || backdropVideo -> listOf(CardOutputKind.IMAGE, CardOutputKind.VIDEO)
        else -> listOf(CardOutputKind.IMAGE)
    }

    fun excerpt(output: CardClipOutput, total: Double?, choice: CardClipChoice?): CardExcerpt {
        if (total != null) choice?.window?.let { return CardExcerpt(output, total, length = null, window = it) }
        val length = choice?.length ?: ImagerClipLaw.defaultLength(output, total)
        return CardExcerpt(output, total, length, ImagerClipLaw.window(output, total, length, choice?.start ?: 0.0))
    }
}

/**
 * Le déroulé d'une sortie animée : le passage joué et le défilement partent ensemble, et la carte dure le plus long des deux.
 * Une vidéo de fond seule dure ce qu'elle dure.
 */
data class CardMotionPlan(val clip: CardClipWindow?, val scroll: CardScrollPlan?, val duration: Double, val fps: Double) {
    val frameCount: Int get() = maxOf(1, ceil(duration * fps - EPSILON).toInt())

    fun time(frame: Int): Double = frame / fps
    fun offset(time: Double): Double? = scroll?.offset(time)

    /** Le passage fini, son dernier instant reste. */
    fun moment(time: Double): CardMoment? = clip?.let { CardMoment(minOf(time, it.duration)) }

    /** L'instant du fichier à montrer, en millisecondes. */
    fun sourceMillis(time: Double): Long = clip?.let { ((it.start + minOf(time, it.duration)) * 1000).toLong() } ?: 0L

    /** Le fond choisi tourne en boucle sous tout le reste. */
    fun backdropMillis(time: Double, total: Double?): Long =
        ((if (total != null && total > 0) time % total else time) * 1000).toLong()

    companion object {
        const val VIDEO_FPS = 30.0
        const val GIF_FPS = 10.0

        /** Un son seul : rien d'autre ne bouge que son lecteur. */
        const val SOUND_FPS = 15.0

        /** Un fond dont le fichier ne dit pas la durée. */
        const val UNKNOWN_BACKDROP = 6.0
        private const val EPSILON = 1e-6

        fun of(output: CardClipOutput, clip: CardClipWindow?, scroll: CardScrollPlan?, backdropSeconds: Double?, films: Boolean = true): CardMotionPlan {
            val moving = output == CardClipOutput.VIDEO
            val fps = when {
                !moving -> GIF_FPS
                films || scroll != null -> VIDEO_FPS
                else -> SOUND_FPS
            }
            val longest = maxOf(clip?.duration ?: 0.0, scroll?.duration?.takeIf { moving } ?: 0.0)
            val duration = longest.takeIf { it > 0 } ?: minOf(backdropSeconds ?: UNKNOWN_BACKDROP, CardScrollPlan.MAX_DURATION)
            return CardMotionPlan(clip, scroll.takeIf { moving }, duration, fps)
        }
    }
}
