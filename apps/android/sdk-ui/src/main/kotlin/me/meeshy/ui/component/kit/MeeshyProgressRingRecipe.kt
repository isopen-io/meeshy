package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyOpacity

/** L'encre d'un anneau : celle du média, ou celle du thème quand l'hôte pose le ton `Theme`. */
public enum class MeeshyProgressRingInk { OnMedia, ThemeInk }

/**
 * **La recette de K09 en VALEURS** : toute mesure de l'anneau vit ici, nulle part ailleurs. La géométrie vient de la
 * fiche (trait, arc, chiffre, balayage). Miroir de `MeeshyProgressRingRecipe` (iOS) ; parité lue par
 * `docs/product/kit/K09-MeeshyProgressRing.vectors.json`.
 *
 * - La fraction est bornée à 0…1 ; une valeur absente est indéterminée ; un non-nombre vaut 0.
 * - Le trait vaut 1,5 sous 22 dp, sinon `diamètre / 11` borné de 3 à 6.
 * - L'arc dessiné vaut au moins 0,001 : un point à midi dès 0 %.
 * - Le chiffre n'existe qu'à partir de 22 dp, hors indéterminé, hors centre rempli et si le pourcentage est demandé ;
 *   le signe `%` dès 40 dp.
 */
public object MeeshyProgressRingRecipe {
    /** Le balayage d'un arc indéterminé ou balayé : 18 % du cercle. */
    public const val SWEEP_FRACTION: Float = 0.18f

    /** La durée d'un tour du balayage : 1,1 s, linéaire, sans fin. */
    public const val SWEEP_DURATION_MILLIS: Int = 1_100

    /** La durée de l'arc qui rejoint chaque nouvelle valeur : 200 ms, linéaire. */
    public const val TRANSITION_DURATION_MILLIS: Int = 200

    /** Le plancher de l'arc dessiné : un point à midi dès 0 %. */
    public const val ARC_FLOOR: Float = 0.001f

    /** Le diamètre minimal et maximal de l'anneau, au bord extérieur du trait. */
    public const val MIN_DIAMETER_DP: Float = 10f
    public const val MAX_DIAMETER_DP: Float = 120f

    /** Sous ce diamètre : aucun chiffre. */
    public const val DIGITS_MIN_DIAMETER_DP: Float = 22f

    /** À partir de ce diamètre : le signe `%` et le chiffre grand. */
    public const val SIGN_MIN_DIAMETER_DP: Float = 40f

    /**
     * Tailles du chiffre : `MeeshyFontSize.micro` sous 40 dp, `MeeshyFontSize.small` à partir de 40 dp. Figées au diamètre
     * (le composant les pose en dp), jamais agrandies par la taille de police du système : le chiffre se réduit, il ne
     * déborde pas.
     */
    public val MICRO_DIGIT_SP: Float = MeeshyFontSize.micro.value
    public val SMALL_DIGIT_SP: Float = MeeshyFontSize.small.value

    /** La piste à 30 % de l'encre (`MeeshyOpacity.medium`), 60 % sous « augmenter le contraste ». */
    public const val TRACK_OPACITY: Float = MeeshyOpacity.medium
    public const val TRACK_OPACITY_HIGH_CONTRAST: Float = 0.6f

    /** Le chiffre se réduit jusqu'à 60 % plutôt que déborder du cercle intérieur. */
    public const val DIGITS_MIN_SCALE: Float = 0.6f

    /** Le contraste minimal de l'arc (objet graphique) contre son fond. */
    public const val ARC_MIN_CONTRAST: Double = 3.0

    private const val MIN_STROKE_DP: Float = 3f
    private const val MAX_STROKE_DP: Float = 6f
    private const val SMALL_STROKE_DP: Float = 1.5f
    private const val SMALL_STROKE_LIMIT_DP: Float = 22f
    private const val STROKE_DIVISOR: Float = 11f

    public fun resolve(
        progress: Float?,
        diameter: Float,
        sweeps: Boolean,
        showsPercent: Boolean,
        hasCenter: Boolean,
        tone: MeeshyGlassTone?,
        reduceMotion: Boolean,
        increasedContrast: Boolean,
    ): MeeshyProgressRingValues {
        val bounded = boundedDiameter(diameter)
        val fraction = progress?.let(::clampFraction)
        val stroke = strokeWidth(bounded)
        val percent = fraction?.let { (it * 100f).roundToInt() }
        val shownPercent = percent.takeIf { showsPercent && !hasCenter && bounded >= DIGITS_MIN_DIAMETER_DP }
        val indeterminate = fraction == null
        val isSweeping = indeterminate || sweeps
        return MeeshyProgressRingValues(
            fraction = fraction,
            diameterDp = bounded,
            strokeDp = stroke,
            radiusDp = (bounded - stroke) / 2f,
            innerDiameterDp = bounded - 2f * stroke,
            arcFraction = if (indeterminate) SWEEP_FRACTION else max(fraction ?: 0f, ARC_FLOOR),
            percent = percent,
            digits = shownPercent,
            showsSign = shownPercent != null && bounded >= SIGN_MIN_DIAMETER_DP,
            digitSizeSp = digitSize(shownPercent, bounded),
            isIndeterminate = indeterminate,
            sweeps = isSweeping,
            spins = isSweeping && !reduceMotion,
            trackOpacity = if (increasedContrast) TRACK_OPACITY_HIGH_CONTRAST else TRACK_OPACITY,
            ink = if (tone == MeeshyGlassTone.Theme) MeeshyProgressRingInk.ThemeInk else MeeshyProgressRingInk.OnMedia,
            reduceMotion = reduceMotion,
        )
    }

    /** Le trait : 1,5 sous 22 dp, puis `diamètre / 11` borné de 3 à 6. */
    public fun strokeWidth(diameterDp: Float): Float =
        if (diameterDp < SMALL_STROKE_LIMIT_DP) {
            SMALL_STROKE_DP
        } else {
            (diameterDp / STROKE_DIVISOR).roundToInt().toFloat().coerceIn(MIN_STROKE_DP, MAX_STROKE_DP)
        }

    /** La fraction bornée : un non-nombre vaut 0, un dépassement est ramené. */
    public fun clampFraction(value: Float): Float = if (value.isFinite()) value.coerceIn(0f, 1f) else 0f

    /** Le contraste WCAG d'une encre posée sur le disque d'ombre, au pire cas : le disque au-dessus d'une image blanche. */
    public fun scrimContrast(ink: Color): Double =
        MeeshyKitColor.contrast(ink, MeeshyMediaChromeColors.Scrim.compositeOver(Color.White))

    /** Le contraste WCAG le plus faible d'une encre sur des arrêts de couleur (0 sans arrêt). */
    public fun worstContrast(ink: Color, stops: List<Color>): Double =
        stops.minOfOrNull { MeeshyKitColor.contrast(ink, it) } ?: 0.0

    private fun boundedDiameter(diameter: Float): Float {
        val finite = if (diameter.isFinite()) diameter else MIN_DIAMETER_DP
        return finite.coerceIn(MIN_DIAMETER_DP, MAX_DIAMETER_DP)
    }

    private fun digitSize(shownPercent: Int?, diameter: Float): Float? = when {
        shownPercent == null -> null
        diameter >= SIGN_MIN_DIAMETER_DP -> SMALL_DIGIT_SP
        else -> MICRO_DIGIT_SP
    }
}

/** Les mesures d'un anneau, résolues par [MeeshyProgressRingRecipe.resolve]. */
@Immutable
public data class MeeshyProgressRingValues(
    val fraction: Float?,
    val diameterDp: Float,
    val strokeDp: Float,
    val radiusDp: Float,
    val innerDiameterDp: Float,
    val arcFraction: Float,
    val percent: Int?,
    val digits: Int?,
    val showsSign: Boolean,
    val digitSizeSp: Float?,
    val isIndeterminate: Boolean,
    val sweeps: Boolean,
    val spins: Boolean,
    val trackOpacity: Float,
    val ink: MeeshyProgressRingInk,
    val reduceMotion: Boolean,
)

/** Le décompte d'une opération à échéance (K09, mode décompte) : la part qui reste, en valeurs. */
@Immutable
public data class MeeshyProgressRingCountdown(
    val fraction: Float,
    val remainingMinutes: Int?,
    val isContinuous: Boolean,
    val isOver: Boolean,
) {
    public companion object {
        /** Le diamètre d'un décompte : 34 dp, au bout d'une rangée de personne. */
        public const val DIAMETER_DP: Float = 34f

        /**
         * Le temps qui reste : absent = continu (plein, sans minutes). Borné à 0…total ; sans total connu, plein tant qu'il
         * reste du temps. Les minutes s'arrondissent au-dessus.
         */
        public fun resolve(remainingSeconds: Double?, totalSeconds: Double?): MeeshyProgressRingCountdown {
            if (remainingSeconds == null) {
                return MeeshyProgressRingCountdown(fraction = 1f, remainingMinutes = null, isContinuous = true, isOver = false)
            }
            val knownTotal = totalSeconds?.takeIf { it.isFinite() && it > 0.0 }
            val positive = if (remainingSeconds.isFinite()) max(remainingSeconds, 0.0) else 0.0
            val bounded = knownTotal?.let { min(positive, it) } ?: positive
            val fraction = knownTotal?.let { (bounded / it).toFloat() } ?: if (bounded > 0.0) 1f else 0f
            return MeeshyProgressRingCountdown(
                fraction = fraction,
                remainingMinutes = ceil(bounded / SECONDS_PER_MINUTE).toInt(),
                isContinuous = false,
                isOver = bounded <= 0.0,
            )
        }

        private const val SECONDS_PER_MINUTE: Double = 60.0
    }
}

/** Les mots de K09 : la valeur dite et les chiffres. Le nom de l'opération reste à l'hôte. */
public object MeeshyProgressRingWords {

    /**
     * La valeur dite, dans cet ordre : `valueText`, puis le pourcentage (« 62 % », chiffres et ponctuation du lecteur),
     * puis [busyWord] en indéterminé (« En cours »). Jamais dans le nom.
     */
    public fun spokenValue(
        percent: Int?,
        valueText: String?,
        busyWord: String,
        locale: Locale = Locale.getDefault(),
    ): String = when {
        !valueText.isNullOrEmpty() -> valueText
        percent == null -> busyWord
        else -> percentText(percent, locale)
    }

    /** Le chiffre affiché : nombre seul de 22 à 39 dp, pourcentage localisé dès 40 dp. */
    public fun digitsText(digits: Int, showsSign: Boolean, locale: Locale = Locale.getDefault()): String =
        if (showsSign) percentText(digits, locale) else NumberFormat.getIntegerInstance(locale).format(digits)

    /** Le pourcentage dans la langue du lecteur, sans décimale. */
    public fun percentText(percent: Int, locale: Locale = Locale.getDefault()): String =
        NumberFormat.getPercentInstance(locale).apply { maximumFractionDigits = 0 }.format(percent / 100.0)

    /**
     * La valeur dite d'un décompte : « reste 42 min », « reste 7 h 05 », « en continu », « terminé ». Les formulations
     * viennent du catalogue ([MeeshyProgressRingCountdownWords], chaînes brutes à `%1$d`) ; les nombres se forment
     * dans la langue du lecteur.
     */
    public fun countdownValue(
        countdown: MeeshyProgressRingCountdown,
        words: MeeshyProgressRingCountdownWords,
        locale: Locale = Locale.getDefault(),
    ): String {
        val minutes = countdown.remainingMinutes ?: return words.continuous
        return when {
            minutes <= 0 -> words.over
            minutes < MINUTES_PER_HOUR -> String.format(locale, words.minutesFormat, minutes)
            else -> String.format(locale, words.hoursFormat, minutes / MINUTES_PER_HOUR, minutes % MINUTES_PER_HOUR)
        }
    }

    private const val MINUTES_PER_HOUR: Int = 60
}

/**
 * Les formulations du décompte, telles que le catalogue les porte : deux phrases et deux FORMATS (« reste %1$d min »,
 * « reste %1$d h %2$02d »). Des chaînes, jamais des fonctions : la recette reste pure et l'hôte les lit d'un trait.
 */
@Immutable
public data class MeeshyProgressRingCountdownWords(
    val continuous: String,
    val over: String,
    val minutesFormat: String,
    val hoursFormat: String,
)
