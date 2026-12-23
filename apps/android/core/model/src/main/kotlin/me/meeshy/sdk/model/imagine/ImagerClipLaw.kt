package me.meeshy.sdk.model.imagine

import kotlin.math.floor

/** Une sortie qui s'anime. */
enum class CardClipOutput(val id: String) {
    GIF("gif"),
    VIDEO("video"),
}

/** Combien du média on rend : une durée en secondes, une part, ou tout. */
enum class CardClipLength(val id: String, val seconds: Double? = null, val part: Double? = null) {
    S3("s3", seconds = 3.0),
    S5("s5", seconds = 5.0),
    S6("s6", seconds = 6.0),
    S15("s15", seconds = 15.0),
    S30("s30", seconds = 30.0),
    S60("s60", seconds = 60.0),
    Q1("q1", part = 0.25),
    Q2("q2", part = 0.5),
    Q3("q3", part = 0.75),
    ALL("all", part = 1.0),
}

enum class CardClipHandle(val id: String) {
    START("start"),
    END("end"),
}

/** Une fenêtre du média, en secondes depuis son début. */
data class CardClipWindow(val start: Double, val duration: Double) {
    val end: Double get() = start + duration
}

/**
 * **L'extrait d'un son ou d'une vidéo** (#25964) : tout par défaut, sinon une durée, une part ou deux poignées. La fenêtre tient
 * dans le média, dure au moins une seconde, et six au plus en GIF. Loi pure à trois miroirs, vecteurs
 * `packages/shared/fixtures/imager/clip.vectors.json`.
 */
object ImagerClipLaw {
    const val MIN_SECONDS = 1.0
    const val GIF_SECONDS = 6.0

    /** Sans durée connue, on anime six secondes depuis le début. */
    const val UNKNOWN_SECONDS = 6.0
    private const val LONG_SECONDS = 60.0

    fun lengths(output: CardClipOutput, total: Double?): List<CardClipLength> {
        val whole = known(total) ?: return emptyList()
        return when (output) {
            CardClipOutput.GIF -> shorterThan(whole, CardClipLength.S3, CardClipLength.S6) +
                listOfNotNull(CardClipLength.ALL.takeIf { whole <= GIF_SECONDS })
            CardClipOutput.VIDEO -> shorterThan(whole, CardClipLength.S5, CardClipLength.S15, CardClipLength.S30, CardClipLength.S60) +
                (if (whole > LONG_SECONDS) listOf(CardClipLength.Q1, CardClipLength.Q2, CardClipLength.Q3) else emptyList()) +
                CardClipLength.ALL
        }
    }

    fun defaultLength(output: CardClipOutput, total: Double?): CardClipLength =
        if (output == CardClipOutput.GIF && (known(total) ?: 0.0) > GIF_SECONDS) CardClipLength.S6 else CardClipLength.ALL

    fun window(output: CardClipOutput, total: Double?, length: CardClipLength, start: Double): CardClipWindow {
        val whole = known(total) ?: return CardClipWindow(0.0, UNKNOWN_SECONDS)
        val wanted = length.seconds ?: ((length.part ?: 1.0) * whole)
        val duration = maxOf(floorOf(whole), minOf(wanted, ceilingOf(output, whole)))
        val from = if (start.isFinite()) start else 0.0
        return CardClipWindow(milli(minOf(maxOf(0.0, from), whole - duration)), milli(duration))
    }

    /** Tirer une poignée : l'autre bord ne bouge pas. */
    fun trimmed(window: CardClipWindow, handle: CardClipHandle, to: Double, output: CardClipOutput, total: Double): CardClipWindow {
        val floor = floorOf(total)
        val ceiling = ceilingOf(output, total)
        return when (handle) {
            CardClipHandle.START -> {
                val start = minOf(maxOf(0.0, window.end - ceiling, to), window.end - floor)
                CardClipWindow(milli(start), milli(window.end - start))
            }
            CardClipHandle.END -> {
                val end = maxOf(minOf(total, window.start + ceiling, to), window.start + floor)
                CardClipWindow(milli(window.start), milli(end - window.start))
            }
        }
    }

    private fun shorterThan(whole: Double, vararg lengths: CardClipLength): List<CardClipLength> =
        lengths.filter { (it.seconds ?: 0.0) < whole }

    private fun known(total: Double?): Double? = total?.takeIf { it.isFinite() && it > 0 }

    private fun floorOf(total: Double): Double = minOf(MIN_SECONDS, total)

    private fun ceilingOf(output: CardClipOutput, total: Double): Double = if (output == CardClipOutput.GIF) minOf(GIF_SECONDS, total) else total

    private fun milli(seconds: Double): Double = floor(seconds * 1000 + 0.5) / 1000
}
