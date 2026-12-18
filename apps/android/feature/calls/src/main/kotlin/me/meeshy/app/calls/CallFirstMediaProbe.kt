package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.call.CallStatsCollector
import me.meeshy.sdk.model.call.CallStats
import javax.inject.Inject

/**
 * Attend le premier octet média reçu du pair (#24455), pour la ligne « décroché → premier média » que #24181 exige.
 *
 * L'échantillonneur de qualité ne lit les statistiques que toutes les cinq secondes, et seulement une fois connecté :
 * un instant pris sur lui serait faux de zéro à cinq secondes, ce qui ne prouve rien contre un objectif de deux. La
 * sonde lit donc `inbound-rtp` à sa propre cadence, depuis le décroché, et s'arrête au premier octet ou à son budget.
 */
interface CallFirstMediaProbe {
    /** `true` dès que le pair a reçu un octet média, `false` au bout du budget sans en avoir reçu. */
    suspend fun awaitFirstMedia(): Boolean

    companion object {
        /** Aucune sonde : aucun instant de premier média, donc aucune ligne. */
        val None: CallFirstMediaProbe = object : CallFirstMediaProbe {
            override suspend fun awaitFirstMedia(): Boolean = false
        }
    }
}

class StatsCallFirstMediaProbe internal constructor(
    private val collector: suspend () -> CallStats?,
    private val intervalMs: Long,
    private val budgetMs: Long,
) : CallFirstMediaProbe {
    @Inject
    constructor(collector: CallStatsCollector) : this(collector::collect, PROBE_INTERVAL_MS, PROBE_BUDGET_MS)

    override suspend fun awaitFirstMedia(): Boolean = withTimeoutOrNull(budgetMs) {
        while (!received()) delay(intervalMs)
        true
    } ?: false

    private suspend fun received(): Boolean = try {
        (collector()?.bytesReceived ?: 0L) > 0L
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        false
    }

    companion object {
        /** La précision de l'instant : un dixième de seconde contre un objectif de deux secondes. */
        const val PROBE_INTERVAL_MS: Long = 100L

        /** Au-delà, l'appel est de toute façon raté pour #24181 ; la sonde ne lit pas les statistiques tout l'appel. */
        const val PROBE_BUDGET_MS: Long = 30_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallFirstMediaProbeModule {
    @Binds
    fun bindCallFirstMediaProbe(impl: StatsCallFirstMediaProbe): CallFirstMediaProbe
}
