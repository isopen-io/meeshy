package me.meeshy.app.startup

import android.icu.text.PluralRules
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.time.ZoneId
import java.util.Locale
import javax.inject.Inject
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.sdk.lock.ConversationLockStore
import timber.log.Timber

/**
 * #13647 — ouvre hors du fil principal ce que la première image de la liste lirait sinon dessus : le coffre
 * Keystore des verrous de conversation (que la liste lit avant d'afficher une ligne) et les règles du fuseau
 * horaire (première date formatée). Rien n'est rendu plus tard : la liste lit la même valeur, déjà prête.
 *
 * #13660 — et les règles de pluriel d'ICU : le premier `pluralStringResource` d'une rangée construisait leurs
 * tables sur le fil principal (~100 ms sous le profileur, sur le S8). ICU les garde pour le process : la rangée
 * les retrouve construites.
 */
class OffMainWarmUpInitializer internal constructor(
    private val lockStore: ConversationLockStore,
    private val io: CoroutineDispatcher,
    private val warmPluralRules: () -> Unit = PluralRulesWarmUp::run,
) : AppInitializer {

    @Inject
    constructor(lockStore: ConversationLockStore) : this(lockStore, Dispatchers.IO)

    override val priority: Int = Int.MIN_VALUE

    override fun initialize() {
        CoroutineScope(SupervisorJob() + io).launch {
            runCatching { lockStore.lockedConversationIdsFlow.value }.onFailure { Timber.w(it, "coffre des verrous illisible") }
            runCatching { lockStore.shelter to lockStore.asksProtectedCode.value }.onFailure { Timber.w(it, "coffre des verrous illisible") }
            runCatching { ZoneId.systemDefault().rules }
            runCatching(warmPluralRules).onFailure { Timber.w(it, "règles de pluriel illisibles") }
        }
    }
}

/** Les règles de pluriel de la locale du process, que la liste lit sinon sur le fil principal. */
internal object PluralRulesWarmUp {
    fun run() {
        PluralRules.forLocale(Locale.getDefault())
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface OffMainWarmUpModule {
    @Binds
    @IntoSet
    fun offMainWarmUpInitializer(impl: OffMainWarmUpInitializer): AppInitializer
}
