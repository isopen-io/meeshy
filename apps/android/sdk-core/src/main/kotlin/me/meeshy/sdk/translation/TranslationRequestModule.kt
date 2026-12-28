package me.meeshy.sdk.translation

import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.net.api.TranslationQualityApi
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/** Ce que le serveur dit d'une demande, et le retour de la socket : `translation:request-updated`, au seul demandeur. */
@Singleton
class TranslationRequestRealtime @Inject constructor(
    private val center: TranslationRequestCenter,
    private val socket: SocketManager,
    private val json: Json,
) : RealtimeBinding {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val isListening = AtomicBoolean(false)
    private var watcher: Job? = null

    override fun attach() {
        // Le gestionnaire garde ses écoutes d'une connexion à l'autre : une seule suffit.
        if (isListening.compareAndSet(false, true)) {
            socket.on(EVENT) { args -> decode(args.firstOrNull()?.toString())?.let(center::receive) }
        }
        watcher?.cancel()
        watcher = scope.launch {
            socket.connectionState.filter { it == SocketConnectionState.CONNECTED }.collect { center.resume() }
        }
    }

    override fun detach() {
        watcher?.cancel()
        watcher = null
    }

    internal fun decode(raw: String?): TranslationRequest? =
        raw?.let { runCatching { json.decodeFromString<TranslationRequest>(it) }.getOrNull() }

    internal companion object {
        const val EVENT: String = "translation:request-updated"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object TranslationRequestProvidesModule {
    @Provides
    @Singleton
    fun providePills(): TranslationPillCenter = TranslationPillCenter(CoroutineScope(SupervisorJob() + Dispatchers.Default))

    @Provides
    @Singleton
    fun provideQuality(api: TranslationQualityApi): TranslationQualityReporter =
        TranslationQualityReporter(CoroutineScope(SupervisorJob() + Dispatchers.Default)) { api.send(it) }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Provides
    @Singleton
    fun provideCenter(
        service: TranslationRequestsService,
        store: PreferenceSnapshotStore,
        session: SessionRepository,
        clock: CacheClock,
        pills: TranslationPillCenter,
        quality: TranslationQualityReporter,
    ): TranslationRequestCenter = TranslationRequestCenter(
        service = service,
        store = store,
        currentAccount = { session.currentUserId },
        nowMillis = clock::nowMillis,
        announcer = pills,
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1)),
        quality = quality,
        gatherMillis = TranslationRequestCenter.GATHER_MILLIS,
    )
}

@Module
@InstallIn(SingletonComponent::class)
internal interface TranslationRequestBindingsModule {
    @Binds @IntoSet
    fun lifecycleHook(center: TranslationRequestCenter): AppLifecycleHook

    @Binds @IntoSet
    fun accountCache(center: TranslationRequestCenter): PerAccountCache

    @Binds @IntoSet
    fun realtime(binding: TranslationRequestRealtime): RealtimeBinding
}
