package me.meeshy.app.startup

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.takeWhile
import kotlinx.coroutines.launch
import me.meeshy.sdk.lock.AccountConversationLockStore
import me.meeshy.sdk.lock.OpenAccount
import timber.log.Timber

/**
 * #20764 — les codes de chats étaient communs à tous les comptes : les comptes passés par l'appareil avant se comptent, puis
 * chacun reçoit sa copie, hors du fil principal. Une session qui s'ouvre plus tôt les compte d'abord (`AuthRepository`). Refusé
 * par le coffre, cela se refait à chaque compte qui s'ouvre puis au lancement suivant ; d'ici là les codes communs ferment
 * encore les chats de leurs héritiers. Une fois fini, il n'y a plus rien à lire.
 */
class SharedLockCodesInitializer internal constructor(
    private val locks: AccountConversationLockStore,
    private val account: OpenAccount,
    private val io: CoroutineDispatcher,
) : AppInitializer {

    @Inject
    constructor(locks: AccountConversationLockStore, account: OpenAccount) : this(locks, account, Dispatchers.IO)

    override fun initialize() {
        start(CoroutineScope(SupervisorJob() + io))
    }

    internal fun start(scope: CoroutineScope): Job = scope.launch {
        runCatching { account.ids.takeWhile { !handsOver() }.collect {} }
            .onFailure { Timber.w(it, "Shared conversation codes not handed over") }
    }

    private fun handsOver(): Boolean = runCatching { locks.handOverSharedCodes() }
        .onFailure { Timber.w(it, "Shared conversation codes not handed over") }
        .getOrDefault(false)
}

@Module
@InstallIn(SingletonComponent::class)
interface SharedLockCodesModule {
    @Binds
    @IntoSet
    fun sharedLockCodesInitializer(impl: SharedLockCodesInitializer): AppInitializer
}
