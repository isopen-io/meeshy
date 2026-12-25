package me.meeshy.core.kernel.screen

import java.time.DateTimeException
import java.time.LocalDate
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * La saisie du pavé, sans vue (miroir de `KernelPinEntry` d'iOS) : un code soumis est REMIS À ZÉRO, sans quoi la
 * confirmation repartait des six chiffres du premier (#22695). Le code soumis garde ses points (#23671) : `held` dit
 * combien en remplir tant que le pavé le tient (le battement du dernier point, puis la vérification).
 */
public data class KernelPinEntry(val code: String = "", val held: Int = 0) {
    public data class Tap(val entry: KernelPinEntry, val submitted: String?)

    public fun tap(key: String, minimumLength: Int = PIN_LENGTH): Tap {
        if (key == DELETE) return Tap(KernelPinEntry(code.dropLast(1)), null)
        val typed = KernelPinEntry(code + key)
        return if (typed.code.length >= PIN_LENGTH) typed.submit(minimumLength) else Tap(typed, null)
    }

    public fun submit(minimumLength: Int = PIN_LENGTH): Tap =
        if (code.length < minimumLength) Tap(this, null) else Tap(KernelPinEntry(held = code.length), code)

    /** Les points pleins : la saisie, et, tant que le pavé tient le code soumis, tous ses points. */
    public fun filledCount(holding: Boolean): Int = if (holding) max(code.length, held) else code.length

    override fun toString(): String = "KernelPinEntry(${code.length}, held=$held)"

    public companion object {
        public const val PIN_LENGTH: Int = 6
        public const val DELETE: String = "⌫"
    }
}

/**
 * Quelle forme le pavé montre (#22929) : celle que la passerelle dit, sinon celle qu'on a choisie à la bascule. Une forme
 * servie en cours de saisie ne perd rien : un code commencé au champ y finit s'il ne tient pas sur les touches, et la
 * bascule reste alors, pour en sortir.
 */
public object KernelPinKindLaw {
    public fun shown(served: KernelCodeKind?, chosen: KernelCodeKind, typed: String): KernelCodeKind = when {
        served == null -> chosen
        served == KernelCodeKind.DIGITS && chosen == KernelCodeKind.ALPHANUMERIC && !fitsTheKeys(typed) -> KernelCodeKind.ALPHANUMERIC
        else -> served
    }

    public fun offersSwitch(served: KernelCodeKind?, shown: KernelCodeKind): Boolean = served != shown

    private fun fitsTheKeys(typed: String): Boolean = typed.length < KernelPinEntry.PIN_LENGTH && typed.all { it in '0'..'9' }
}

/** Pourquoi un nouveau code est refusé ; l'écran le dit dans la langue de l'appareil. */
public enum class KernelCodeRejection { TOO_SHORT, REPEATED, SEQUENCE, DATE, MISMATCH }

/** Saisie puis confirmation d'un nouveau code (N1, N2, N9) : la création du coffre et les réglages partagent cette loi. */
public data class KernelNewCodeFlow(private val first: String? = null) {
    public sealed interface Step {
        public data object Confirm : Step
        public data class Rejected(val reason: KernelCodeRejection) : Step
        public data class Save(val code: String) : Step {
            override fun toString(): String = "Save(…)"
        }
    }

    public data class Received(val flow: KernelNewCodeFlow, val step: Step)

    public fun receive(code: String, today: LocalDate = LocalDate.now()): Received {
        KernelCodeRule.rejection(code, today)?.let { return Received(this, Step.Rejected(it)) }
        val confirmed = first ?: return Received(KernelNewCodeFlow(code), Step.Confirm)
        if (confirmed != code) return Received(KernelNewCodeFlow(), Step.Rejected(KernelCodeRejection.MISMATCH))
        return Received(KernelNewCodeFlow(), Step.Save(code))
    }

    override fun toString(): String = "KernelNewCodeFlow(confirming=${first != null})"
}

/**
 * Codes refusés à la création (N1) : trop courts, faits d'un seul caractère, en suite, ou en forme de date — une date
 * de naissance se devine, et l'appareil ne la connaît pas : toute date plausible est refusée.
 */
public object KernelCodeRule {
    private const val ASCENDING = "0123456789012345"
    private const val DESCENDING = "9876543210987654"

    public fun rejection(code: String, today: LocalDate = LocalDate.now()): KernelCodeRejection? = when {
        code.length < KernelPinEntry.PIN_LENGTH -> KernelCodeRejection.TOO_SHORT
        code.toSet().size == 1 -> KernelCodeRejection.REPEATED
        code in ASCENDING || code in DESCENDING -> KernelCodeRejection.SEQUENCE
        isDateShaped(code, today.year) -> KernelCodeRejection.DATE
        else -> null
    }

    /** JJMMAA, MMJJAA, AAMMJJ, JJMMAAAA, MMJJAAAA ou AAAAMMJJ d'un jour qui existe. */
    public fun isDateShaped(code: String, thisYear: Int): Boolean {
        if (code.length != 6 && code.length != 8 || !code.all { it in '0'..'9' }) return false
        fun n(from: Int, to: Int) = code.substring(from, to).toInt()
        val candidates = if (code.length == 6) {
            listOf(Triple(n(0, 2), n(2, 4), 1900 + n(4, 6)), Triple(n(2, 4), n(0, 2), 1900 + n(4, 6)), Triple(n(4, 6), n(2, 4), 1900 + n(0, 2)))
        } else {
            listOf(Triple(n(0, 2), n(2, 4), n(4, 8)), Triple(n(2, 4), n(0, 2), n(4, 8)), Triple(n(6, 8), n(4, 6), n(0, 4)))
        }
        return candidates.any { (day, month, year) ->
            val years = if (code.length == 6) listOf(year, year + 100) else listOf(year)
            years.any { it in 1900..thisYear && exists(it, month, day) }
        }
    }

    private fun exists(year: Int, month: Int, day: Int): Boolean = try {
        LocalDate.of(year, month, day)
        true
    } catch (_: DateTimeException) {
        false
    }
}

/**
 * Le pavé vivant (#23088, #23671) : le grossissement d'un point rempli, le rebond des touches, le battement qui
 * laisse voir le dernier point avant que le code parte, puis l'onde des points pleins pendant la vérification.
 * Sous « Supprimer les animations », ni ressort ni onde : le changement d'état reste, le mouvement part.
 */
public object KernelPinPadLook {
    public const val PRESSED_KEY_SCALE: Float = 0.86f
    public const val FILLED_DOT_SCALE: Float = 1.35f

    /** Une frappe franche garde la touche enfoncée et allumée ce temps de plus : un toucher bref ne dure qu'une image. */
    public const val TAP_HOLD_MS: Long = 110
    public const val LIT_ALPHA: Float = 0.38f
    public const val HALO_SCALE: Float = 1.42f
    public const val HALO_ALPHA: Float = 0.75f
    public const val HALO_MS: Int = 420
    public const val LAST_DOT_BEAT_MS: Long = 220
    public const val WAVE_PERIOD_S: Double = 0.9
    public const val WAVE_LAG: Double = 0.12
    public const val WAVE_AMPLITUDE: Float = 0.28f

    /** La plus petite touche, en dp : la cible tactile de Material. */
    public const val SMALLEST_KEY: Float = 48f

    /** La plus grande : celle du verrouillage du système. */
    public const val LARGEST_KEY: Float = 88f

    /** Les points et les marges du pavé ; puis ses lignes de texte, qui suivent la taille choisie jusqu'à [LARGEST_TEXT_SCALE]. */
    private const val CHROME_FIXED = 158f
    private const val CHROME_TEXT = 112f
    private const val LARGEST_TEXT_SCALE = 1.5f
    private const val COLUMN_GAP = 0.3f
    private const val ROW_GAP = 0.2f
    private const val DIGIT_SHARE = 0.4f
    private const val LARGEST_DIGIT_SHARE = 0.7f
    private const val SMALLEST_DIGIT = 22f

    /**
     * La touche prend la place que sa surface lui donne (#23920, iOS #25157) : trois colonnes dans la largeur, quatre
     * rangées dans la hauteur que le reste laisse. Au plancher, le pavé défile. [width] est nette de ses marges.
     */
    public fun keySide(width: Float, height: Float, fontScale: Float): Float {
        val chrome = CHROME_FIXED + CHROME_TEXT * fontScale.coerceIn(1f, LARGEST_TEXT_SCALE)
        return min(width / (3 + 2 * COLUMN_GAP), (height - chrome) / (4 + 3 * ROW_GAP)).coerceIn(SMALLEST_KEY, LARGEST_KEY)
    }

    public fun columnGap(side: Float): Float = side * COLUMN_GAP

    public fun rowGap(side: Float): Float = side * ROW_GAP

    /** Le chiffre, en dp : il suit sa touche et la taille du texte, sans jamais s'y rogner. */
    public fun digitSize(side: Float, fontScale: Float): Float =
        min(max(SMALLEST_DIGIT, side * DIGIT_SHARE) * fontScale, side * LARGEST_DIGIT_SHARE)

    public fun keyScale(pressed: Boolean, reduceMotion: Boolean): Float = if (pressed && !reduceMotion) PRESSED_KEY_SCALE else 1f

    /** La touche s'allume à la frappe ; c'est un état, « Supprimer les animations » le garde. */
    public fun keyGlow(pressed: Boolean): Float = if (pressed) LIT_ALPHA else 0f

    /** L'anneau d'une frappe, de sa naissance (0) à son effacement (1). */
    public fun haloScale(progress: Float): Float = 0.9f + (HALO_SCALE - 0.9f) * progress

    public fun haloAlpha(progress: Float): Float = HALO_ALPHA * (1f - progress)

    public fun showsHalo(taps: Int, reduceMotion: Boolean): Boolean = taps > 0 && !reduceMotion

    public fun dotScale(filled: Boolean): Float = if (filled) FILLED_DOT_SCALE else 1f

    public fun waves(isWorking: Boolean, reduceMotion: Boolean): Boolean = isWorking && !reduceMotion

    /** Le facteur de l'onde d'un point plein à l'instant [timeSeconds] : chaque point au sommet à son tour. */
    public fun waveScale(index: Int, timeSeconds: Double): Float {
        val turn = (timeSeconds / WAVE_PERIOD_S - index * WAVE_LAG).mod(1.0)
        return 1f + WAVE_AMPLITUDE * max(0.0, sin(2 * PI * turn)).toFloat()
    }
}
