package me.meeshy.sdk.model

/**
 * **La taille du texte envoyé** (#23152) — miroir Kotlin de `packages/shared/types/message-text-scale.ts` et de
 * `MessageTextScale` (`MessageEffects.swift`) : toute évolution touche les trois. Un PALIER de −2 à +4, logé sur les bits
 * 20 à 22 d'`effectFlags` (code 0 = défaut, 1 à 6 = les paliers non nuls, 7 réservé, lu comme le défaut), relatif à la
 * taille de texte du lecteur. Le palier n'est pas un effet : il n'arme aucun plan d'effet.
 *
 * **Un commentaire le porte à DEMI-ÉCART** (#24745) : `1 + (facteur − 1) / 2`, soit 0,9 → 1,75 — l'écart à la taille
 * de base est la moitié de celui d'un message.
 */
object MessageTextScale {

    const val SHIFT: Int = 20
    const val MASK: Int = 0b111 shl SHIFT
    const val MIN_STEP: Int = -2
    const val MAX_STEP: Int = 4
    val STEPS: List<Int> = (MIN_STEP..MAX_STEP).toList()

    private val NON_DEFAULT_STEPS = listOf(-2, -1, 1, 2, 3, 4)
    private val FACTORS = mapOf(-2 to 0.8, -1 to 0.9, 0 to 1.0, 1 to 1.25, 2 to 1.5, 3 to 2.0, 4 to 2.5)

    fun stepOf(effectFlags: Int?): Int {
        val code = ((effectFlags ?: 0) and MASK) ushr SHIFT
        return NON_DEFAULT_STEPS.getOrNull(code - 1) ?: 0
    }

    fun withStep(effectFlags: Int, step: Int): Int {
        val index = NON_DEFAULT_STEPS.indexOf(clamp(step))
        val code = if (index == -1) 0 else index + 1
        return (effectFlags and MASK.inv()) or (code shl SHIFT)
    }

    /** Le facteur d'un MESSAGE au palier [step]. */
    fun factor(step: Int): Double = FACTORS[clamp(step)] ?: 1.0

    /** Le facteur d'un COMMENTAIRE au palier [step] : la moitié de l'écart d'un message (`commentTextScaleFactor`). */
    fun commentFactor(step: Int): Double = 1.0 + (factor(step) - 1.0) / 2.0

    /** Le facteur d'un commentaire lu directement dans ses drapeaux servis. */
    fun commentFactorOf(effectFlags: Int?): Double = commentFactor(stepOf(effectFlags))

    private fun clamp(step: Int): Int = step.coerceIn(MIN_STEP, MAX_STEP)
}
