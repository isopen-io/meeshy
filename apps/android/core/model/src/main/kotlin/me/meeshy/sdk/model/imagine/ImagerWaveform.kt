package me.meeshy.sdk.model.imagine

import kotlin.math.PI
import kotlin.math.sin

/** L'onde d'un son : stable tant qu'il n'a pas été lu (dérivée de son identifiant), rééchantillonnée en barres. */
object ImagerWaveform {

    /** Une onde STABLE dérivée de [seed] : elle ne change pas d'un aperçu à l'autre. */
    fun synthetic(seed: String, count: Int): List<Double> {
        if (count <= 0) return emptyList()
        var state = FNV_OFFSET
        for (byte in seed.toByteArray(Charsets.UTF_8)) {
            state = state xor (byte.toLong() and 0xFF)
            state *= FNV_PRIME
        }
        return List(count) { index ->
            state = state * LCG_MUL + LCG_ADD
            val noise = ((state ushr 33).toULong() % 1000uL).toDouble() / 1000
            val swell = 0.5 + 0.5 * sin(index.toDouble() / maxOf(count, 1) * PI)
            0.18 + 0.82 * (0.55 * noise + 0.45 * swell)
        }
    }

    /** Ramène une amplitude à [count] barres : la moyenne de chaque tranche. */
    fun resample(samples: List<Double>, count: Int): List<Double> {
        if (count <= 0 || samples.isEmpty()) return emptyList()
        return List(count) { bar ->
            val start = bar * samples.size / count
            val end = maxOf(start + 1, (bar + 1) * samples.size / count)
            samples.subList(start, minOf(end, samples.size)).average()
        }
    }

    private const val FNV_OFFSET = -3750763034362895579L
    private const val FNV_PRIME = 0x0000_0100_0000_01b3L
    private const val LCG_MUL = 6_364_136_223_846_793_005L
    private const val LCG_ADD = 1_442_695_040_888_963_407L
}
