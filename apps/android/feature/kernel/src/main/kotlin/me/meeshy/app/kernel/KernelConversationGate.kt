package me.meeshy.app.kernel

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelEntryAvailability
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.sdk.lock.ConversationKernelGate
import me.meeshy.sdk.lock.KernelReadiness
import me.meeshy.sdk.net.ServedKernelMemory

/** Le verdict du serveur sur le Kernel ; une panne ne tranche rien. */
internal suspend fun KernelServiceProviding.served(): KernelServed = KernelEntryAvailability.verdict(
    try {
        status()
        null
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        error
    },
)

/** Ce que la liste des chats sait du Kernel (#26785, miroir de `ConversationKernelMove` d'iOS). */
@Singleton
class KernelConversationGate @Inject constructor(
    private val service: KernelServiceProviding,
    private val clients: KernelClientProviding,
    private val account: KernelKeepAccount,
    private val memory: ServedKernelMemory,
    @KernelAppScope private val appScope: CoroutineScope,
) : ConversationKernelGate {

    private val hasClient = MutableStateFlow(false)

    override val isOffered: StateFlow<Boolean> =
        combine(account.owners, memory.served, hasClient) { owner, served, client -> owner != null && served && client }
            .stateIn(appScope, SharingStarted.Eagerly, false)

    init {
        appScope.launch { hasClient.value = clients.client() != null }
    }

    override suspend fun revalidate() {
        if (account.current() == null || clients.client() == null) return
        val served = service.served()
        if (served != KernelServed.UNKNOWN) memory.learn(served == KernelServed.SERVED)
    }

    /** « Kernel » demandé sur un chat : sans Kernel prêt, on mène à sa création plutôt que d'enfermer un chat dans un coffre absent. */
    override suspend fun readiness(): KernelReadiness {
        if (account.current() == null || clients.client() == null) return KernelReadiness.UNKNOWN
        val status = try {
            service.status()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: KernelServiceError.NoVault) {
            return KernelReadiness.NEEDS_KERNEL
        } catch (_: Exception) {
            return KernelReadiness.UNKNOWN
        }
        return if (status.state == KernelStatus.State.ACTIVE && status.ready != false) KernelReadiness.READY else KernelReadiness.NEEDS_KERNEL
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelConversationGateModule {
    @Binds
    fun bindGate(impl: KernelConversationGate): ConversationKernelGate
}
