package me.meeshy.app.kernel

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.kernel.vault.KernelOpenVaults
import me.meeshy.sdk.session.SessionEndingHook

/**
 * Se déconnecter ou changer de compte referme chaque Kernel ouvert et révoque sa session AVANT que le jeton du compte ne
 * parte (#23870, #24619) : après lui, `/me/kernel/lock` serait refusé. Une garde sans écran s'arrête sans un mot, comme
 * `KernelBackgroundKeep.endBeforeSignOut` d'iOS.
 */
class KernelSessionEnding @Inject constructor(
    private val background: KernelBackgroundKeep,
    private val openVaults: KernelOpenVaults,
) : SessionEndingHook {
    override suspend fun beforeCredentialsLeave() {
        background.accountChanged(null)
        openVaults.leaveAll()
    }

    override fun afterCredentialsLeft() = openVaults.reopen()
}

@Module
@InstallIn(SingletonComponent::class)
internal object KernelSessionEndingModule {
    @Provides
    @Singleton
    fun provideKernelOpenVaults(): KernelOpenVaults = KernelOpenVaults.process

    @Provides
    @IntoSet
    fun provideKernelSessionEnding(hook: KernelSessionEnding): SessionEndingHook = hook
}
