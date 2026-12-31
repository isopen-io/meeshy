package me.meeshy.core.kernel

/**
 * Miroir Kotlin de la loi partagée `packages/shared/utils/kernel-attempt-policy.ts` (et de `KernelAttemptPolicy.swift`).
 * La passerelle APPLIQUE l'échelle (elle seule compte les essais) ; l'app ne fait que l'AFFICHER.
 * Seul le code du Kernel se compte ; celui d'un dossier, faux ou juste, ne touche pas à l'échelle (#26902).
 * Vecteurs communs : `packages/shared/fixtures/kernel-attempt-policy.vectors.json`.
 */
public object KernelAttemptPolicy {
    /** Le n-ième échec CONSÉCUTIF qui détruit le coffre. */
    public const val DESTROY_AT: Int = 10

    public enum class AlertEmail(public val wire: String) {
        FIRST_ALERT("first-alert"),
        OFFER_DESTROY("offer-destroy"),
        FINAL_WARNING("final-warning"),
        DESTROYED("destroyed"),
    }

    public enum class Consequence(public val wire: String) { PAUSE("pause"), DESTROY("destroy") }

    public data class Outcome(val lockForMs: Long, val email: AlertEmail?, val destroy: Boolean)

    public data class NextConsequence(val attempts: Int, val consequence: Consequence, val lockForMs: Long)

    private const val HOUR_MS = 3_600_000L
    private data class PauseStep(val at: Int, val lockForMs: Long, val email: AlertEmail)
    private val pauseSteps = listOf(
        PauseStep(3, 1 * HOUR_MS, AlertEmail.FIRST_ALERT),
        PauseStep(5, 12 * HOUR_MS, AlertEmail.OFFER_DESTROY),
        PauseStep(7, 48 * HOUR_MS, AlertEmail.OFFER_DESTROY),
    )
    private val offeringEmails = setOf(AlertEmail.OFFER_DESTROY, AlertEmail.FINAL_WARNING)
    private const val LATE_LOCK_MS = 48 * HOUR_MS
    private val none = Outcome(0, null, false)

    public fun outcome(failures: Int, destroyAt: Int = DESTROY_AT): Outcome {
        if (failures < 1) return none
        if (failures >= destroyAt) return Outcome(0, AlertEmail.DESTROYED, true)
        val finalWarning = failures == destroyAt - 1
        if (failures > pauseSteps.last().at) {
            return Outcome(LATE_LOCK_MS, if (finalWarning) AlertEmail.FINAL_WARNING else AlertEmail.OFFER_DESTROY, false)
        }
        val step = pauseSteps.firstOrNull { it.at == failures } ?: return none
        return Outcome(step.lockForMs, if (finalWarning) AlertEmail.FINAL_WARNING else step.email, false)
    }

    /** Essais restants avant la prochaine conséquence, et sa nature. */
    public fun attemptsBeforeNextConsequence(failures: Int, destroyAt: Int = DESTROY_AT): NextConsequence {
        val start = maxOf(0, failures)
        if (start + 1 > destroyAt) return NextConsequence(0, Consequence.DESTROY, 0)
        for (next in (start + 1)..destroyAt) {
            val o = outcome(next, destroyAt)
            if (o.destroy) return NextConsequence(next - start, Consequence.DESTROY, 0)
            if (o.lockForMs > 0) return NextConsequence(next - start, Consequence.PAUSE, o.lockForMs)
        }
        return NextConsequence(0, Consequence.DESTROY, 0)
    }

    public fun nextFailureDestroys(failures: Int, destroyAt: Int = DESTROY_AT): Boolean = failures + 1 >= destroyAt

    /**
     * L'effacement se propose-t-il (#26091) ? Dès le premier échec dont le courriel le propose, puis sans se retirer.
     * Avant, l'écran ne montre rien.
     */
    public fun offersDestroy(failures: Int, destroyAt: Int = DESTROY_AT): Boolean =
        (1..minOf(failures, destroyAt)).any { outcome(it, destroyAt).email in offeringEmails }

    public fun minimumTimeToDestroyMs(destroyAt: Int = DESTROY_AT): Long = (1 until destroyAt).sumOf { outcome(it, destroyAt).lockForMs }
}
