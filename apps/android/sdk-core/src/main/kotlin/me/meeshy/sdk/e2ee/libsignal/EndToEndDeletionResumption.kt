package me.meeshy.sdk.e2ee.libsignal

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketManager
import timber.log.Timber

/**
 * **Les suppressions pour tous laissées en cours se rejouent** (#24343) : à l'ouverture de la session, puis à chaque
 * reconnexion. L'app tuée entre le masquage de ma bulle et l'envoi du signal ne laisse plus un message masqué chez moi et
 * lisible chez le correspondant. Une reprise à la fois ; journal : des classes d'erreur, jamais un identifiant.
 */
@Singleton
internal class EndToEndDeletionResumption internal constructor(
    private val resume: suspend () -> Unit,
    private val reconnections: Flow<Unit>,
    private val scope: CoroutineScope,
) : RealtimeBinding {

    @Inject
    constructor(gestures: EndToEndGestures, socket: SocketManager) :
        this({ gestures.resumeDeletions() }, socket.connected, CoroutineScope(SupervisorJob() + Dispatchers.IO))

    private val resuming = Mutex()
    private var jobs: List<Job> = emptyList()

    override fun attach() {
        detach()
        jobs = listOf(
            scope.launch { reconnections.collect { guarded() } },
            scope.launch { guarded() },
        )
    }

    override fun detach() {
        jobs.forEach { it.cancel() }
        jobs = emptyList()
    }

    private suspend fun guarded() {
        try {
            resuming.withLock { resume() }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee deletions not resumed: %s", failure.javaClass.simpleName)
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface EndToEndDeletionResumptionModule {
    @Binds
    @IntoSet
    fun bindRealtime(resumption: EndToEndDeletionResumption): RealtimeBinding
}
