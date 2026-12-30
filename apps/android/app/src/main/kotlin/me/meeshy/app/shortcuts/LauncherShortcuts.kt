package me.meeshy.app.shortcuts

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.unprotected
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/** Les raccourcis de l'icône : les chats du cache, sans ceux qui sont protégés (#26785). */
@Singleton
class LauncherShortcuts @Inject constructor(
    @ApplicationContext private val context: Context,
    private val conversations: ConversationRepository,
    private val session: SessionRepository,
    private val locks: ConversationLockStore,
) {
    suspend fun publish() = withContext(Dispatchers.IO) {
        val cached = conversations.recentCachedConversations()
        val shown = locks.unprotected(cached)
        val hidden = locks.lockedConversationIds + cached.map { it.id } - shown.map { it.id }.toSet()
        DynamicShortcutsPublisher.publish(context, shown, hidden, session.currentUserId)
    }
}

/** Un chat qu'on protège quitte les raccourcis aussitôt, sans attendre le prochain retour dans l'application. */
class LauncherShortcutsInitializer @Inject constructor(
    private val shortcuts: LauncherShortcuts,
    private val locks: ConversationLockStore,
) : AppInitializer {
    override fun initialize() {
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            locks.shelterFlow.drop(1).collect {
                try {
                    shortcuts.publish()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    Timber.w("raccourcis de l'icône : %s", failure.javaClass.simpleName)
                }
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface LauncherShortcutsModule {
    @Binds
    @IntoSet
    fun launcherShortcutsInitializer(impl: LauncherShortcutsInitializer): AppInitializer
}
