package me.meeshy.core.kernel.screen

import java.time.LocalDate
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Le type du code du Kernel (N1a) : l'alphanumérique est recommandé. Déclaré par l'appareil qui pose le code du coffre, il
 * dit au pavé dans quelle forme s'ouvrir (#22929). [sample] est un exemple qui respecte sa règle.
 */
@Serializable
public enum class KernelCodeKind(public val minimumLength: Int, public val sample: String) {
    @SerialName("alphanumeric") ALPHANUMERIC(8, "k7m2p9xa"),
    @SerialName("digits") DIGITS(KernelPinEntry.PIN_LENGTH, "849273"),
    ;

    public val sampleStrength: Int get() = KernelCodeChecklist.evaluate(sample, this, emptyList()).strength
}

/** Une règle du code neuf, dans l'ordre où l'écran la dit. */
public enum class KernelCodeRequirement { LENGTH, MIX, SEQUENCE, PERSONAL }

/**
 * Les règles d'un code neuf (N1b, #23915) et sa solidité, miroir de `KernelCodeChecklist` d'iOS : assez long, lettres et
 * chiffres mêlés, ni suite de clavier, ni date, ni nom de la personne.
 */
public data class KernelCodeChecklist(
    val kind: KernelCodeKind,
    val longEnough: Boolean,
    val mixesLettersAndDigits: Boolean,
    val notASequence: Boolean,
    val notPersonal: Boolean,
    val length: Int,
) {
    public val firstBrokenRule: KernelCodeRequirement?
        get() = when {
            !longEnough -> KernelCodeRequirement.LENGTH
            kind == KernelCodeKind.ALPHANUMERIC && !mixesLettersAndDigits -> KernelCodeRequirement.MIX
            !notASequence -> KernelCodeRequirement.SEQUENCE
            !notPersonal -> KernelCodeRequirement.PERSONAL
            else -> null
        }

    public val passes: Boolean get() = firstBrokenRule == null

    /** 0 à [STRONGEST] ; un code à chiffres plafonne à 2 : plus rapide, moins robuste. */
    public val strength: Int
        get() = when {
            kind == KernelCodeKind.DIGITS -> if (passes) 2 else if (longEnough) 1 else 0
            !passes -> listOf(longEnough, mixesLettersAndDigits, notASequence, notPersonal).count { it } / 2
            length >= GREAT_LENGTH -> STRONGEST
            else -> STRONGEST - 1
        }

    public companion object {
        public const val STRONGEST: Int = 4
        private const val GREAT_LENGTH = 12
        private const val PERSONAL_WORD_LENGTH = 3
        private const val SEQUENCE_START = 6
        private val sequences = listOf(
            "0123456789012345", "9876543210987654", "azertyuiop", "qwertyuiop", "qwertzuiop",
            "abcdefghijklmnopqrstuvwxyz", "poiuytreza", "poiuytrewq",
        )

        public fun evaluate(
            code: String,
            kind: KernelCodeKind,
            personalWords: List<String>,
            today: LocalDate = LocalDate.now(),
        ): KernelCodeChecklist {
            val lowered = code.lowercase()
            val words = personalWords.map { it.lowercase() }.filter { it.length >= PERSONAL_WORD_LENGTH }
            return KernelCodeChecklist(
                kind = kind,
                longEnough = code.length >= kind.minimumLength,
                mixesLettersAndDigits = code.any { it.isLetter() } && code.any { it.isDigit() },
                notASequence = !isSequence(lowered),
                notPersonal = !KernelCodeRule.isDateShaped(code, today.year) && words.none { it in lowered },
                length = code.length,
            )
        }

        /** Un seul caractère répété, un morceau de suite, ou un début qui en suit une (« azerty12 »). */
        private fun isSequence(code: String): Boolean {
            if (code.isEmpty()) return false
            if (code.toSet().size == 1) return true
            return sequences.any { code in it || (code.length >= SEQUENCE_START && code.take(SEQUENCE_START) in it) }
        }
    }
}
