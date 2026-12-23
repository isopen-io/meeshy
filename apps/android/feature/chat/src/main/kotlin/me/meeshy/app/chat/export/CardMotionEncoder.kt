package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.graphics.Canvas
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/**
 * **LA CARTE QUI S'ANIME, EN FICHIER** (`docs/product/imager-vue-finale.md` § 9) — un MP4 H.264 avec le son du passage, ou un GIF.
 * Chaque image part dans le fichier dès qu'elle est peinte ; une annulation s'arrête à l'image en cours et ne laisse rien.
 */
internal object CardMotionEncoder {

    /** Écrit [job] dans [target] ; [onProgress] reçoit la part faite, de 0 à 1. */
    suspend fun encode(job: CardMotionJob, gif: Boolean, target: File, onProgress: (Double) -> Unit): Unit = withContext(Dispatchers.Default) {
        try {
            CardMotionScene(job).use { scene ->
                if (gif) writeGif(scene, job.plan, target, onProgress) else writeVideo(scene, job, target, onProgress)
            }
        } catch (interrupted: CancellationException) {
            target.delete()
            throw interrupted
        } catch (@Suppress("TooGenericExceptionCaught") failure: Exception) {
            target.delete()
            throw failure
        }
    }

    private suspend fun writeGif(scene: CardMotionScene, plan: CardMotionPlan, target: File, onProgress: (Double) -> Unit) {
        val width = GIF_WIDTH
        val scale = width / scene.width
        val height = (scene.height * scale).roundToInt().coerceAtLeast(1)
        val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val pixels = IntArray(width * height)
        try {
            target.outputStream().buffered().use { out ->
                val gif = CardGifEncoder(out, width, height)
                eachFrame(plan, onProgress) { time ->
                    val canvas = Canvas(picture)
                    canvas.scale(scale.toFloat(), scale.toFloat())
                    scene.paint(canvas, time)
                    picture.getPixels(pixels, 0, width, 0, 0, width, height)
                    gif.frame(pixels, (1000 / plan.fps).toInt())
                }
                gif.finish()
            }
        } finally {
            picture.recycle()
        }
    }

    private suspend fun writeVideo(scene: CardMotionScene, job: CardMotionJob, target: File, onProgress: (Double) -> Unit) {
        val plan = job.plan
        val scale = minOf(1.0, MAX_HEIGHT / scene.height)
        val width = even(scene.width * scale)
        val height = even(scene.height * scale)
        val sound = job.audio?.let { SoundTrack.of(it, plan.duration) }
        val film = FilmTrack(width, height, plan.fps, target, sound)
        try {
            film.start()
            eachFrame(plan, onProgress) { time ->
                film.frame { canvas ->
                    canvas.scale((width / scene.width).toFloat(), (height / scene.height).toFloat())
                    scene.paint(canvas, time)
                }
            }
            film.finish()
        } finally {
            film.release()
            sound?.release()
        }
    }

    private suspend fun eachFrame(plan: CardMotionPlan, onProgress: (Double) -> Unit, write: (Double) -> Unit) {
        val count = plan.frameCount
        for (frame in 0 until count) {
            currentCoroutineContext().ensureActive()
            write(plan.time(frame))
            if (frame % PROGRESS_STEP == 0 || frame == count - 1) onProgress((frame + 1).toDouble() / count)
        }
    }

    private fun even(value: Double): Int = (value.toInt() / 2 * 2).coerceAtLeast(2)

    /** L'image : un encodeur H.264 alimenté par une surface, et le muxeur qui reçoit aussi le son au même rythme. */
    private class FilmTrack(width: Int, height: Int, private val fps: Double, target: File, private val sound: SoundTrack?) {
        private val codec = MediaCodec.createEncoderByType(MIME)
        private val muxer = MediaMuxer(target.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        private val format = MediaFormat.createVideoFormat(MIME, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, (width * height * fps * BITS_PER_PIXEL).toInt())
            setInteger(MediaFormat.KEY_FRAME_RATE, fps.toInt())
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
        }
        private val info = MediaCodec.BufferInfo()
        private var surface: android.view.Surface? = null
        private var track = -1
        private var written = 0

        fun start() {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            surface = codec.createInputSurface()
            codec.start()
        }

        fun frame(paint: (Canvas) -> Unit) {
            val window = checkNotNull(surface) { "surface" }
            val canvas = window.lockHardwareCanvas()
            try {
                paint(canvas)
            } finally {
                window.unlockCanvasAndPost(canvas)
            }
            drain(endOfStream = false)
        }

        fun finish() {
            codec.signalEndOfInputStream()
            drain(endOfStream = true)
            check(track >= 0) { "encoder" }
            sound?.writeUntil(muxer, Long.MAX_VALUE)
            muxer.stop()
        }

        fun release() {
            surface?.release()
            runCatching { codec.stop() }
            codec.release()
            runCatching { muxer.release() }
        }

        private fun drain(endOfStream: Boolean) {
            var waits = 0
            while (true) {
                val index = codec.dequeueOutputBuffer(info, if (endOfStream) END_PATIENCE_MICROS else 0)
                when {
                    index == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!endOfStream) return else check(++waits < END_WAITS) { "encoder stalled" }
                    index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> open(codec.outputFormat)
                    index >= 0 -> if (write(index)) return
                }
            }
        }

        private fun open(output: MediaFormat) {
            track = muxer.addTrack(output)
            sound?.join(muxer)
            muxer.start()
        }

        /** Vrai : la dernière image est passée. La surface date ses images à l'horloge du mur ; ici, c'est leur rang qui compte. */
        private fun write(index: Int): Boolean {
            val buffer = checkNotNull(codec.getOutputBuffer(index))
            val isConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
            if (!isConfig && info.size > 0 && track >= 0) {
                info.presentationTimeUs = (written * MICROS / fps).toLong()
                muxer.writeSampleData(track, buffer, info)
                written += 1
                sound?.writeUntil(muxer, info.presentationTimeUs)
            }
            val isLast = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            codec.releaseOutputBuffer(index, false)
            return isLast
        }
    }

    /** Le son du passage, déjà en AAC : ses échantillons se recopient, rien ne se ré-encode. */
    private class SoundTrack(private val extractor: MediaExtractor, private val format: MediaFormat, seconds: Double) {
        private val endMicros = (seconds * MICROS).toLong()
        private val buffer = ByteBuffer.allocate(BUFFER_BYTES)
        private val info = MediaCodec.BufferInfo()
        private var track = -1

        fun join(muxer: MediaMuxer) {
            track = muxer.addTrack(format)
        }

        fun writeUntil(muxer: MediaMuxer, micros: Long) {
            while (true) {
                val at = extractor.sampleTime
                if (at < 0 || at > minOf(micros, endMicros)) return
                val size = extractor.readSampleData(buffer, 0)
                if (size < 0) return
                val flags = if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                info.set(0, size, at, flags)
                muxer.writeSampleData(track, buffer, info)
                if (!extractor.advance()) return
            }
        }

        fun release() = extractor.release()

        companion object {
            private const val BUFFER_BYTES = 1 shl 18

            /** `null` : aucune piste AAC à lire. */
            fun of(file: File, seconds: Double): SoundTrack? {
                val extractor = MediaExtractor()
                val format = runCatching {
                    extractor.setDataSource(file.path)
                    (0 until extractor.trackCount).firstOrNull { extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC }
                        ?.let { index -> extractor.selectTrack(index); extractor.getTrackFormat(index) }
                }.getOrNull()
                if (format == null) extractor.release()
                return format?.let { SoundTrack(extractor, it, seconds) }
            }
        }
    }

    private const val MIME = "video/avc"
    private const val BITS_PER_PIXEL = 0.12
    private const val PROGRESS_STEP = 5
    private const val GIF_WIDTH = 480
    private const val MAX_HEIGHT = 1920.0
    private const val MICROS = 1_000_000L
    private const val END_PATIENCE_MICROS = 10_000L
    private const val END_WAITS = 1_000
}
