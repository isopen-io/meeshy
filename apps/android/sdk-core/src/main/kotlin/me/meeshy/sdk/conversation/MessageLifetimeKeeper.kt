package me.meeshy.sdk.conversation

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import me.meeshy.core.common.IoDispatcher
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.socket.RealtimeBinding
import timber.log.Timber

/**
 * UN SEUL RÉVEIL POUR TOUTES LES DURÉES DE VIE (#26334) : à la prochaine échéance de la base, les messages arrivés au bout de
 * la leur partent ([EndedMessages]), fil ouvert ou non, hors ligne compris. Une échéance plus proche qui s'écrit avance le
 * réveil ; le retour au premier plan recalcule tout, un appareil endormi ayant pu les laisser passer.
 *
 * L'attente est bornée ([MAX_WAIT_MILLIS]) : une durée va jusqu'à cinq ans, et l'heure de l'appareil peut changer entre-temps.
 */
@Singleton
internal class MessageLifetimeKeeper(
    private val sweep: suspend (nowMillis: Long) -> Unit,
    private val nextDeadline: (afterMillis: Long) -> Flow<Long?>,
    private val foregrounds: Flow<Unit>,
    private val clock: CacheClock,
    private val dispatcher: CoroutineDispatcher,
) : RealtimeBinding {

    @Inject
    constructor(
        ended: EndedMessages,
        messageDao: MessageDao,
        foreground: AppForegroundSignal,
        clock: CacheClock,
        @IoDispatcher io: CoroutineDispatcher,
    ) : this(ended::sweep, messageDao::observeNextDeadline, foreground.entered, clock, io)

    private var scope: CoroutineScope? = null

    override fun attach() {
        detach()
        val live = CoroutineScope(SupervisorJob() + dispatcher).also { scope = it }
        live.launch { foregrounds.onStart { emit(Unit) }.collectLatest { keep() } }
    }

    override fun detach() {
        scope?.coroutineContext?.get(Job)?.cancel()
        scope = null
    }

    private suspend fun keep() {
        while (true) {
            val now = clock.nowMillis()
            try {
                sweep(now)
                awaitNextDeadline(now)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (@Suppress("TooGenericExceptionCaught") failure: Exception) {
                Timber.w(failure, "Durées de vie : balayage interrompu")
                delay(RETRY_MILLIS)
            }
        }
    }

    /** Rend la main à la première échéance après [sweptAt], ou au bout de l'attente bornée. Sans aucune, n'attend qu'une écriture. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun awaitNextDeadline(sweptAt: Long) {
        nextDeadline(sweptAt).distinctUntilChanged().transformLatest { deadline ->
            if (deadline != null) {
                delay((deadline - clock.nowMillis()).coerceIn(0L, MAX_WAIT_MILLIS))
                emit(Unit)
            }
        }.first()
    }

    companion object {
        const val MAX_WAIT_MILLIS = 60 * 60 * 1_000L
        const val RETRY_MILLIS = 60 * 1_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MessageLifetimeModule {
    @Binds
    @IntoSet
    fun bindKeeper(keeper: MessageLifetimeKeeper): RealtimeBinding
}
