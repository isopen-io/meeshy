package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.graphics.Canvas
import java.io.File
import me.meeshy.sdk.media.ClipVideoFrames

/** Une vidéo qui joue sur la carte, par l'identifiant de son visuel. */
internal class CardMotionVideo(val id: String, val file: File, val seconds: Double?)

/** Tout ce qu'une sortie animée emporte. [audio] : le passage du son, déjà découpé ; `null` : muet. */
internal class CardMotionJob(
    val input: CardInput,
    val pictures: Map<String, Bitmap>,
    val plan: CardMotionPlan,
    val video: CardMotionVideo? = null,
    val backdrop: CardMotionVideo? = null,
    val audio: File? = null,
)

/**
 * **LA CARTE, IMAGE PAR IMAGE** — la même peinture que l'aperçu, à l'instant demandé : la vidéo montre son image, le fond choisi
 * tourne en boucle sous son voile, le son avance sur son lecteur, le texte défile. Deux images de chaque vidéo sont tenues, jamais
 * plus. Un seul fil.
 */
internal class CardMotionScene(private val job: CardMotionJob) : AutoCloseable {
    private val fonts = CardRenderer.Fonts()
    private val plan = job.plan
    private val input = if (plan.scroll != null) job.input.copy(unbounded = true) else job.input
    private val layout = CardRenderer.layout(input, fonts)
    private val playing = listOfNotNull(job.video, job.backdrop).map { video -> Reel(video, isBackdrop = video === job.backdrop) }
    private val ids = playing.map { it.video.id }.toSet()

    val width: Double = layout.width
    val height: Double = if (plan.scroll != null) layout.viewportHeight ?: layout.height else layout.height

    /** Peint l'instant [time] sur [canvas], déjà mis à l'échelle de la carte. */
    fun paint(canvas: Canvas, time: Double) {
        val shown = playing.mapNotNull { reel -> reel.at(time)?.let { reel.video.id to it } }
        CardRenderer.paint(
            canvas, layout, input, fonts, job.pictures + shown, offset = plan.offset(time),
            moment = plan.moment(time).takeIf { input.clip != null }, playing = ids,
        )
    }

    override fun close() = playing.forEach { it.close() }

    private inner class Reel(val video: CardMotionVideo, private val isBackdrop: Boolean) : AutoCloseable {
        private val frames = ClipVideoFrames(MAX_SIDE)
        private var shown: Bitmap? = null
        private var before: Bitmap? = null

        /** Une image qui ne se décode pas laisse la précédente. */
        fun at(time: Double): Bitmap? {
            val millis = if (isBackdrop) plan.backdropMillis(time, video.seconds) else plan.sourceMillis(time)
            val next = frames.frameAt(video.file, millis) ?: return shown
            before?.recycle()
            before = shown
            shown = next
            return next
        }

        override fun close() {
            frames.close()
            listOfNotNull(before, shown).forEach { it.recycle() }
        }
    }

    private companion object {
        const val MAX_SIDE = 1080
    }
}
