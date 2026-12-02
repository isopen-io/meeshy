package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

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

/** La loi PURE des repères (à compléter). */
public object MeeshySnapGuidesRule {
    public fun drawable(fractions: List<Float>): List<Float> = TODO("K23")

    public fun sanitized(lines: MeeshySnapLines): MeeshySnapLines = TODO("K23")

    public fun plan(isActive: Boolean, engaged: MeeshySnapLines, candidates: MeeshySnapLines): MeeshySnapGuidesPlan? = TODO("K23")

    public fun points(fractions: List<Float>, length: Float): List<Float> = TODO("K23")

    public fun enteredCount(previous: MeeshySnapLines, next: MeeshySnapLines): Int = TODO("K23")

    public fun perform(previous: MeeshySnapLines, next: MeeshySnapLines, haptic: MeeshySnapHaptic, play: () -> Unit): Int = TODO("K23")
}
