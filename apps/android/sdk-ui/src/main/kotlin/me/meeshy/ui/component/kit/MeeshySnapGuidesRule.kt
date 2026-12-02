package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import kotlin.math.abs

/**
 * Les lignes d'aimantation, en FRACTIONS du calque (0 à 1, comptées depuis la gauche et le haut physiques). [vertical] :
 * les abscisses des lignes verticales ; [horizontal] : les ordonnées des lignes horizontales. Hors bornes et non fini,
 * une fraction est ignorée au dessin. Miroir de `MeeshySnapLines` (iOS).
 */
@Immutable
public data class MeeshySnapLines(
    public val vertical: List<Float> = emptyList(),
    public val horizontal: List<Float> = emptyList(),
) {
    public val isEmpty: Boolean get() = vertical.isEmpty() && horizontal.isEmpty()

    public companion object {
        public val None: MeeshySnapLines = MeeshySnapLines()
    }
}

/** Le tic que le calque joue à l'entrée d'une nouvelle ligne engagée. [None] laisse l'hôte jouer le sien. */
public enum class MeeshySnapHaptic { Light, None }

/** Ce que le calque peint : les lignes engagées, et les candidates qui ne se confondent avec aucune engagée. */
@Immutable
public data class MeeshySnapGuidesPlan(
    public val engaged: MeeshySnapLines,
    public val candidates: MeeshySnapLines,
) {
    public val isEmpty: Boolean get() = engaged.isEmpty && candidates.isEmpty
}

/**
 * La loi PURE des repères : ce qui se peint, où, et quand le tic se joue. La loi d'aimantation elle-même (les cibles et leur
 * portée) n'est pas ici : le calque reçoit des fractions, il ne les décide pas. Miroir de `MeeshySnapGuidesRule` (iOS).
 */
public object MeeshySnapGuidesRule {

    /** Les fractions dessinables : finies, dans 0…1, sans doublon, dans l'ordre reçu. */
    public fun drawable(fractions: List<Float>): List<Float> =
        fractions.fold(emptyList()) { kept, fraction ->
            if (fraction.isFinite() && fraction in 0f..1f && !contains(kept, fraction)) kept + fraction else kept
        }

    public fun sanitized(lines: MeeshySnapLines): MeeshySnapLines =
        MeeshySnapLines(vertical = drawable(lines.vertical), horizontal = drawable(lines.horizontal))

    /** Inactif, rien ne se peint (`null`). Une candidate sur une ligne engagée se masque : une ligne engagée ne se double pas. */
    public fun plan(isActive: Boolean, engaged: MeeshySnapLines, candidates: MeeshySnapLines): MeeshySnapGuidesPlan? {
        if (!isActive) return null
        val engagedLines = sanitized(engaged)
        val candidateLines = sanitized(candidates)
        return MeeshySnapGuidesPlan(
            engaged = engagedLines,
            candidates = MeeshySnapLines(
                vertical = candidateLines.vertical.filterNot { contains(engagedLines.vertical, it) },
                horizontal = candidateLines.horizontal.filterNot { contains(engagedLines.horizontal, it) },
            ),
        )
    }

    /** La position d'une fraction sur une longueur du calque. */
    public fun points(fractions: List<Float>, length: Float): List<Float> = fractions.map { it * length }

    /** Combien de lignes ENTRENT : présentes dans [next], absentes de [previous]. Une ligne qui reste, sort ou est hors bornes n'en est pas une. */
    public fun enteredCount(previous: MeeshySnapLines, next: MeeshySnapLines): Int {
        val before = sanitized(previous)
        val after = sanitized(next)
        return after.vertical.count { !contains(before.vertical, it) } + after.horizontal.count { !contains(before.horizontal, it) }
    }

    /**
     * Un tic par nouvelle ligne, jamais en continu, jamais à la sortie ; aucun avec [MeeshySnapHaptic.None]. Rend le nombre
     * de tics joués.
     */
    public fun perform(previous: MeeshySnapLines, next: MeeshySnapLines, haptic: MeeshySnapHaptic, play: () -> Unit): Int {
        if (haptic != MeeshySnapHaptic.Light) return 0
        val entered = enteredCount(previous, next)
        repeat(entered) { play() }
        return entered
    }

    private fun contains(fractions: List<Float>, fraction: Float): Boolean =
        fractions.any { abs(it - fraction) < MeeshySelectionFeedbackRecipe.SAME_LINE_TOLERANCE }
}
