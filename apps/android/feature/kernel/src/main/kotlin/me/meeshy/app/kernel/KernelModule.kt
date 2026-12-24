package me.meeshy.app.kernel

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Qualifier
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.opaque.KernelOpaqueNative
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.vault.KernelDepositor

/** La portée qui SURVIT à l'écran : sortir du Kernel y révoque la session serveur après que l'écran est parti. */
@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class KernelAppScope

/**
 * Le client OPAQUE de ce build, sondé UNE fois : un APK sans la bibliothèque native rend `null`, et l'écran dit
 * « pas encore disponible sur cet appareil » au lieu de planter au premier code.
 */
interface KernelClientProviding {
    suspend fun client(): KernelOpaqueClient?
}

@Singleton
class KernelNativeClientProvider @Inject constructor() : KernelClientProviding {
    private val lock = Mutex()
    private var probed: Boolean? = null
    private val native = KernelOpaqueNative()

    override suspend fun client(): KernelOpaqueClient? = lock.withLock {
        val embedded = probed ?: native.isAvailable().also { probed = it }
        native.takeIf { embedded }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object KernelModule {
    @Provides
    @Singleton
    @KernelAppScope
    fun provideKernelAppScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Provides
    @Singleton
    fun provideKernelClient(provider: KernelNativeClientProvider): KernelClientProviding = provider

    @Provides
    @Singleton
    fun provideKernelDepositor(service: KernelDepositingServiceProviding, clock: KernelClock): KernelDepositor = KernelDepositor(service, clock::now)
}
