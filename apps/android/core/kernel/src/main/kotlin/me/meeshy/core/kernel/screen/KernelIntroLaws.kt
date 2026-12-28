package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.KernelAttemptPolicy

/** La présentation du Kernel, dans l'ordre où on la balaie : à quoi il sert, y ranger, qui le lit, ce qui arrive si on force. */
public enum class KernelIntroPage {
    PURPOSE, ADDING, PRIVACY, DEFENSE;

    public val next: KernelIntroPage? get() = entries.getOrNull(ordinal + 1)
    public val previous: KernelIntroPage? get() = entries.getOrNull(ordinal - 1)
}

/** L'échelle des échecs telle que [KernelAttemptPolicy] l'applique, en paliers : aucun nombre n'est recopié à l'écran. */
public object KernelAttemptLadder {
    public data class Rung(val first: Int, val last: Int, val lockForMs: Long, val destroys: Boolean)

    public val rungs: List<Rung> = (1..KernelAttemptPolicy.DESTROY_AT).fold(emptyList()) { rungs, failures ->
        val outcome = KernelAttemptPolicy.outcome(failures)
        val previous = rungs.lastOrNull()
        when {
            !outcome.destroy && outcome.lockForMs == 0L -> rungs
            previous != null && previous.last == failures - 1 && previous.lockForMs == outcome.lockForMs && !outcome.destroy ->
                rungs.dropLast(1) + previous.copy(last = failures)
            else -> rungs + Rung(failures, failures, outcome.lockForMs, outcome.destroy)
        }
    }

    public fun reached(failures: Int): Rung? = rungs.lastOrNull { it.first <= failures }

    /** Les échecs que la scène montre, un par battement : l'entrée et la fin de chaque palier. */
    public val shownFailures: List<Int> = (rungs.flatMap { listOf(it.first, it.last) } + 0).distinct().sorted()
}

/** L'horloge d'une scène : des battements comptés, le dernier tenu plus longtemps parce qu'il raconte tout. */
public object KernelSceneClock {
    private const val LAST_BEAT_MS = 3_200L
    private const val BEAT_MS = 850L

    public fun plays(isCurrent: Boolean, isActive: Boolean, reduceMotion: Boolean): Boolean = isCurrent && isActive && !reduceMotion

    public fun firstBeat(count: Int, reduceMotion: Boolean): Int = if (reduceMotion) count - 1 else 0

    public fun next(beat: Int, count: Int): Int = if (beat + 1 < count) beat + 1 else 0

    public fun holdMs(beat: Int, count: Int): Long = if (beat == count - 1) LAST_BEAT_MS else BEAT_MS
}

/** L'adresse des alertes, masquée (N2a) : « a•••@exemple.com ». */
public object KernelAlertAddress {
    public fun masked(email: String?): String? {
        val at = email?.indexOf('@') ?: return null
        return if (at < 1) null else "${email.first()}•••${email.substring(at)}"
    }
}
