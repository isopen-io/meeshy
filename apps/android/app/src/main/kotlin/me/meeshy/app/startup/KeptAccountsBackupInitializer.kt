package me.meeshy.app.startup

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import me.meeshy.sdk.auth.KeptAccountsBackup
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.net.TokenStore

/**
 * Les comptes gardés « Rester connecté » survivent à la réinstallation (#14079) : au lancement, ceux que le coffre porte
 * et que l'appareil ne connaît plus reviennent au sélecteur avec leur session ; ensuite, chaque changement de la liste
 * des comptes accorde le coffre (un compte qu'on ne garde plus, ou dont on se déconnecte, en sort). Un premier code de chat
 * posé, ou le dernier retiré, l'accorde aussi, avec la sauvegarde du compte ouvert (#26891).
 */
class KeptAccountsBackupInitializer @Inject constructor(
    private val backup: KeptAccountsBackup,
    private val savedAccounts: SavedAccountsStore,
    private val locks: ConversationLockStore,
    private val tokens: TokenStore,
) : AppInitializer {
    override fun initialize() {
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            backup.restoreDormant()
            combine(savedAccounts.accounts, locks.holdsCodesFlow) { accounts, _ -> accounts }.collect { accounts ->
                backup.sync(accounts)
                tokens.reviewBackup()
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface KeptAccountsBackupInitializerModule {
    @Binds
    @IntoSet
    fun keptAccountsBackupInitializer(impl: KeptAccountsBackupInitializer): AppInitializer
}
