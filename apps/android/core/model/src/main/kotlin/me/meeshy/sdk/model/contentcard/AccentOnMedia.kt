package me.meeshy.sdk.model.contentcard

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * **L'accent posé sur un média** (#21166, #21165) — miroir Kotlin d'`accentOnMedia` (`packages/shared/utils/accent-on-media.ts`)
 * et d'`AccentOnMedia` (MeeshySDK). Sur la face d'une carte de publication, un j'aime, un favori ou une vue déjà faits se
 * marquent par un LISERÉ à l'accent de la conversation autour du glyphe blanc ; ce liseré tient 3:1 contre le blanc
 * (WCAG 1.4.11). Un accent qui tient garde sa teinte, sinon il est mêlé au noir du plus PETIT pas qui atteint 3:1. Rend
 * `#RRGGBB` majuscule ; une entrée qui n'est pas `#RRGGBB` (dièse facultatif) rend le noir. Rejoue
 * `accent-on-media.vectors.json`.
 */
object AccentOnMedia {
    const val MIN_CONTRAST: Double = 3.0
    const val STEP: Double = 0.02

    private const val BLACK = "000000"
    private const val WHITE = "FFFFFF"
    private val HEX = Regex("^#?([0-9a-fA-F]{6})$")

    fun hex(hex: String): String {
        val accent = HEX.find(hex.trim())?.groupValues?.get(1)?.uppercase() ?: return "#$BLACK"
        val steps = (0..ceil(1 / STEP).toInt()).map { min(1.0, it * STEP) }
        val legible = steps.asSequence()
            .map { t -> if (t == 0.0) accent else mix(accent, BLACK, t) }
            .firstOrNull { contrast(it, WHITE) >= MIN_CONTRAST }
        return "#" + (legible ?: BLACK)
    }

    private fun channels(hex: String): List<Double> = listOf(0, 2, 4).map { hex.substring(it, it + 2).toInt(16).toDouble() }

    private fun mix(from: String, to: String, t: Double): String {
        val a = channels(from)
        val b = channels(to)
        return a.indices.joinToString("") { "%02X".format((a[it] + (b[it] - a[it]) * t).roundToInt()) }
    }

    private fun luminance(hex: String): Double {
        val linear = channels(hex).map { c ->
            val s = c / 255
            if (s <= 0.03928) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }

    private fun contrast(a: String, b: String): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }
}
