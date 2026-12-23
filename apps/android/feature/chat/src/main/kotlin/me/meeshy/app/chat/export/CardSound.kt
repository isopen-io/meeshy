package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.model.imagine.ImagerTranscript
import me.meeshy.sdk.model.imagine.ImagerWaveform
import me.meeshy.sdk.model.media.formatMediaDuration

/** Les quatre lecteurs d'un son. [id] est l'identifiant partagé avec iOS, écrit dans le format. */
enum class CardSoundStyle(val id: String) { WAVE("wave"), SPECTRUM("spectrum"), PILL("pill"), TICKET("ticket") }

/** Un son que la carte joue : la piste SERVIE et la transcription de cette piste. [levels] : son onde, une fois lue. */
data class CardSound(
    val id: String,
    val url: String?,
    val name: String? = null,
    val durationSeconds: Double? = null,
    val transcript: ImagerTranscript? = null,
    val levels: List<Double> = emptyList(),
)

/** Où en est une carte qui s'anime : les secondes écoulées depuis le début de l'extrait. */
@JvmInline
value class CardMoment(val elapsed: Double)

/** Un lecteur posé dans [box] : ce qu'il peint à l'instant demandé, `null` pour une image fixe. */
internal class CardSoundPlayer(
    private val sound: CardSound,
    private val clip: CardClipWindow?,
    private val showsTimer: Boolean,
    private val palette: CardPalette,
    private val measure: CardMeasure,
) {
    private val length: Double? = clip?.duration ?: sound.durationSeconds

    /** Les amplitudes de l'extrait ; vides tant que l'onde n'est pas lue. */
    private val samples: List<Double> = sound.levels.let { all ->
        val total = sound.durationSeconds
        if (clip == null || total == null || total <= 0 || all.isEmpty()) return@let all
        val from = (clip.start / total * all.size).toInt().coerceIn(0, all.size - 1)
        all.subList(from, (clip.end / total * all.size).toInt().coerceIn(from + 1, all.size))
    }

    fun ops(style: CardSoundStyle, x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> = when (style) {
        CardSoundStyle.WAVE -> wave(x, y, width, moment)
        CardSoundStyle.SPECTRUM -> spectrum(x, y, width, moment)
        CardSoundStyle.PILL -> pill(x, y, width, moment)
        CardSoundStyle.TICKET -> ticket(x, y, width, moment)
    }

    /** Le lecteur qui couvre toute la carte, le texte par-dessus. */
    fun backdrop(style: CardSoundStyle, width: Double, height: Double, rtl: Boolean, moment: CardMoment?): List<CardOp> {
        val player = when (style) {
            CardSoundStyle.WAVE -> bars(width, moment) { _, size -> height * 0.5 - size * height * 0.25 to size * height * 0.5 }
            CardSoundStyle.SPECTRUM -> bars(width, moment) { _, size -> height - size * height * 0.6 to size * height * 0.6 }
            CardSoundStyle.PILL -> {
                val radius = 0.34 * minOf(width, height)
                listOf(
                    CardOp.Dot(width / 2, height / 2, radius, palette.accent),
                    CardOp.Glyph(CardGlyph.PLAY, width / 2 + radius * 0.06, height / 2, radius * 0.8, WHITE),
                )
            }
            CardSoundStyle.TICKET -> title(width, height, rtl)
        }
        val clock = clock(moment) ?: return player
        return player + label(clock, if (rtl) MARGIN else width - MARGIN, height - 60, 30.0, if (rtl) CardAlignment.LEFT else CardAlignment.RIGHT, palette.replyInk)
    }

    /** « 0:12 / 0:45 » pendant que la carte s'anime, la durée sur une image. */
    private fun clock(moment: CardMoment?): String? {
        if (!showsTimer) return null
        val whole = formatMediaDuration(length)
        if (moment == null) return whole
        val now = formatMediaDuration(minOf(moment.elapsed, length ?: moment.elapsed))
        return listOfNotNull(now, whole).joinToString(" / ")
    }

    /** La part jouée ; `null` sur une image fixe, où tout se montre. */
    private fun played(moment: CardMoment?): Double? = moment?.let {
        val whole = length ?: return@let 1.0
        if (whole <= 0) 1.0 else minOf(1.0, it.elapsed / whole)
    }

    private fun levels(count: Int): List<Double> =
        if (samples.isEmpty()) ImagerWaveform.synthetic(sound.id, count) else ImagerWaveform.resample(samples, count)

    private fun label(text: String, x: Double, baseline: Double, size: Double, align: CardAlignment, color: CardColor) =
        CardOp.Text(text, x, baseline, CardFont(CardFace.system(600), size), color, align, CardTextDirection.LTR, pinned = true)

    private fun wave(x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> {
        val count = maxOf(24, (width / WAVE_STEP).toInt())
        val step = width / count
        val thick = maxOf(2.0, step * 0.42)
        val progress = played(moment)
        val bars = levels(count).mapIndexed { index, level ->
            val tall = maxOf(3.0, level * WAVE_AREA)
            val done = progress == null || index.toDouble() / count < progress
            CardOp.Bar(x + step * index + (step - thick) / 2, y + (WAVE_AREA - tall) / 2, thick, tall, thick / 2, if (done) palette.accent else palette.accent.withAlpha(0.3))
        }
        return bars + listOfNotNull(clock(moment)?.let { label(it, x, y + WAVE_AREA + CLOCK_ROW * 0.78, CLOCK_SIZE, CardAlignment.LEFT, palette.quoteInk) })
    }

    /** Des barres de bord à bord : [place] rend le haut et la hauteur d'une barre d'amplitude donnée. */
    private fun bars(width: Double, moment: CardMoment?, place: (Int, Double) -> Pair<Double, Double>): List<CardOp> {
        val step = width / BACKDROP_BARS
        val progress = played(moment) ?: 0.0
        return levels(BACKDROP_BARS).mapIndexed { index, level ->
            val (top, tall) = place(index, maxOf(0.02, level))
            val done = index.toDouble() / BACKDROP_BARS < progress
            CardOp.Bar(step * index + step * 0.2, top, step * 0.6, tall, step * 0.3, if (done) palette.accent else palette.quoteInk)
        }
    }

    private fun spectrum(x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> {
        val headroom = CAP + 10
        val baseline = y + SPECTRUM_AREA - 8
        val tallest = baseline - y - headroom
        val step = width / CardSpectrum.BANDS
        val thick = step * 0.64
        val fine = maxOf(64, cardRound((length ?: 5.0) * 12).toInt())
        val dense = if (samples.size >= fine / 2) samples else levels(fine)
        val progress = played(moment)
        val position = CardSpectrum.position(progress, dense)
        val hop = maxOf(1.0, dense.size / maxOf(1.0, length ?: 5.0) * 0.1)
        val bands = (0 until CardSpectrum.BANDS).flatMap { band ->
            val level = CardSpectrum.level(band, position, dense)
            val crest = (0 until 6).maxOf { CardSpectrum.level(band, position - it * hop, dense) - it * 0.035 }
            val left = x + step * band + (step - thick) / 2
            val tall = maxOf(4.0, level * tallest)
            listOf(
                CardOp.Bar(left, baseline - tall, thick, tall, minOf(thick / 2, 6.0), palette.accent),
                CardOp.Bar(left, baseline - maxOf(level, crest) * tallest - headroom + CAP / 2, thick, CAP, CAP / 2, palette.replyInk),
            )
        }
        val rule = CardOp.Bar(x, baseline + RULE, width, RULE, RULE / 2, palette.accent.withAlpha(0.3))
        val done = progress?.takeIf { it > 0 }?.let { CardOp.Bar(x, baseline + RULE, maxOf(RULE, width * it), RULE, RULE / 2, palette.accent) }
        val time = clock(moment)?.let { label(it, x + width / 2, y + SPECTRUM_AREA + CLOCK_ROW * 0.78, CLOCK_SIZE, CardAlignment.CENTER, palette.quoteInk) }
        return bands + listOfNotNull(rule, done, time)
    }

    private fun pill(x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> {
        val radius = PILL_HEIGHT * 0.34
        val middle = y + PILL_HEIGHT / 2
        val time = clock(moment)
        val right = x + width - PILL_HEIGHT * 0.36
        val barsEnd = if (time == null) right else right - measure(time, CardFont(CardFace.system(600), 30.0)) - 24
        val left = x + PILL_HEIGHT + 8
        val step = maxOf(1.0, barsEnd - left) / PILL_BARS
        val thick = maxOf(3.0, step * 0.56)
        val progress = played(moment)
        val bars = levels(PILL_BARS).mapIndexed { index, level ->
            val tall = maxOf(8.0, level * PILL_HEIGHT * 0.5)
            val done = progress == null || index.toDouble() / PILL_BARS < progress
            CardOp.Bar(left + step * index + (step - thick) / 2, middle - tall / 2, thick, tall, thick / 2, if (done) palette.accent else palette.accent.withAlpha(0.35))
        }
        return listOf(
            CardOp.Panel(x, y, width, PILL_HEIGHT, PILL_HEIGHT / 2, palette.replyPanel),
            CardOp.Dot(x + PILL_HEIGHT / 2, middle, radius, palette.accent),
            CardOp.Glyph(CardGlyph.PLAY, x + PILL_HEIGHT / 2, middle, radius * 0.95, WHITE),
        ) + bars + listOfNotNull(time?.let { label(it, right, middle + 11, 30.0, CardAlignment.RIGHT, palette.replyInk) })
    }

    private fun ticket(x: Double, y: Double, width: Double, moment: CardMoment?): List<CardOp> {
        val radius = minOf(46.0, TICKET_HEIGHT * 0.3)
        val centre = x + 36 + radius
        val middle = y + TICKET_HEIGHT / 2
        val textX = centre + radius + 28
        val time = clock(moment)
        val font = CardFont(CardFace.system(700), 34.0)
        val name = sound.name?.let { fitted(it, 1, x + width - 32 - textX, font).firstOrNull() }
        val words = when (name) {
            null -> listOfNotNull(time?.let { label(it, textX, middle + 12, 34.0, CardAlignment.LEFT, palette.replyInk) })
            else -> listOfNotNull(
                CardOp.Text(name, textX, if (time == null) middle + 12 else middle - 4, font, palette.replyInk, CardAlignment.LEFT, CardText.direction(name), pinned = true),
                time?.let { label(it, textX, middle + 36, 26.0, CardAlignment.LEFT, palette.quoteInk) },
            )
        }
        return listOf(
            CardOp.Panel(x, y, width, TICKET_HEIGHT, 32.0, palette.replyPanel),
            CardOp.Dot(centre, middle, radius, palette.accent),
            CardOp.Glyph(CardGlyph.NOTE, centre, middle, radius * 1.05, WHITE),
        ) + words
    }

    /** L'étiquette en fond : le nom du son en très grand ; sans nom, sa note. */
    private fun title(width: Double, height: Double, rtl: Boolean): List<CardOp> {
        val size = cardRound(width * 0.12)
        val name = sound.name ?: return listOf(CardOp.Glyph(CardGlyph.NOTE, width / 2, height / 2, minOf(width, height) * 0.5, palette.accent))
        val font = CardFont(CardFace.system(700), size)
        val leading = cardRound(size * 1.15)
        val lines = fitted(name, 4, width - 2 * MARGIN, font)
        val top = (height - lines.size * leading) / 2
        return lines.mapIndexed { index, line ->
            CardOp.Text(
                line, if (rtl) width - MARGIN else MARGIN, top + index * leading + size, font, palette.accent,
                if (rtl) CardAlignment.RIGHT else CardAlignment.LEFT, CardText.direction(line), pinned = true,
            )
        }
    }

    private fun fitted(text: String, count: Int, room: Double, font: CardFont) =
        CardText.truncate(CardText.wrap(text, room, font, measure), count, room, font, measure)

    companion object {
        const val WAVE_AREA = 116.0
        const val SPECTRUM_AREA = 156.0
        const val CLOCK_ROW = 46.0
        const val PILL_HEIGHT = 128.0
        const val TICKET_HEIGHT = 150.0
        private const val CLOCK_SIZE = 28.0
        private const val WAVE_STEP = 7.0
        private const val PILL_BARS = 32
        private const val CAP = 6.0
        private const val RULE = 4.0
        private const val MARGIN = 96.0
        private const val BACKDROP_BARS = 48
        private val WHITE = CardColor.hex("#FFFFFF")

        fun height(style: CardSoundStyle, showsTimer: Boolean): Double = when (style) {
            CardSoundStyle.WAVE -> WAVE_AREA + if (showsTimer) CLOCK_ROW else 0.0
            CardSoundStyle.SPECTRUM -> SPECTRUM_AREA + if (showsTimer) CLOCK_ROW else 0.0
            CardSoundStyle.PILL -> PILL_HEIGHT
            CardSoundStyle.TICKET -> TICKET_HEIGHT
        }
    }
}

/**
 * **L'ÉGALISEUR** (miroir de `MessageCardSpectrum`) : des bandes qui ne sont pas des fréquences, la carte n'ayant que
 * l'enveloppe du son, mais qui en ont l'allure. Chacune a son gain, les graves portent plus haut, et toutes suivent l'énergie
 * autour de la tête de lecture, chacune un peu plus tôt ou plus tard que sa voisine.
 */
internal object CardSpectrum {
    const val BANDS = 24

    /** Où lire le son : la tête de lecture ; sur une image, l'instant le plus fort. */
    fun position(progress: Double?, samples: List<Double>): Double = when {
        samples.size <= 1 -> 0.0
        progress != null -> progress * (samples.size - 1)
        else -> samples.indices.maxBy { energy(it.toDouble(), samples) }.toDouble()
    }

    fun level(band: Int, position: Double, samples: List<Double>): Double {
        if (samples.isEmpty()) return 0.1
        val spread = maxOf(2.0, samples.size / 40.0)
        val local = sample(position + (band - (BANDS - 1) / 2.0) / BANDS * spread, samples)
        val tilt = 1 - 0.38 * band / (BANDS - 1)
        return ((0.45 * energy(position, samples) + 0.55 * local) * gain(band) * tilt * 1.35).coerceIn(0.06, 1.0)
    }

    private fun gain(band: Int): Double = 0.62 + 0.38 * ((band * 2_654_435_761L + 977) % 1000) / 1000.0

    private fun energy(position: Double, samples: List<Double>): Double {
        val radius = maxOf(1, samples.size / 60)
        val centre = cardRound(position).toInt()
        return (centre - radius..centre + radius).map { samples[it.coerceIn(0, samples.size - 1)] }.average()
    }

    private fun sample(position: Double, samples: List<Double>): Double {
        val at = position.coerceIn(0.0, (samples.size - 1).toDouble())
        val lower = at.toInt()
        val fraction = at - lower
        return samples[lower] * (1 - fraction) + samples[minOf(samples.size - 1, lower + 1)] * fraction
    }
}
