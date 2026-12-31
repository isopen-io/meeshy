package me.meeshy.app.widget

import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import me.meeshy.app.startup.AppInitializer
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.unprotected
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.socket.PresenceStore

/**
 * Repeint les widgets dès que ce qu'ils montrent change : une conversation de la fenêtre qu'ils
 * lisent (message reçu par socket ou par push, lecture, épingle, changement de compte), le palier
 * de présence d'un contact affiché (jamais chaque événement), la langue du lecteur, le mode nuit
 * du système, la protection d'un chat. Aucune lecture réseau : tout vient du cache local, comme le
 * widget lui-même. `updatePeriodMillis` n'est plus que le filet.
 */
class WidgetRepaintInitializer @Inject constructor(
    @ApplicationContext private val context: Context,
    private val conversations: ConversationRepository,
    private val refresher: WidgetRefresher,
    private val presence: PresenceStore,
    private val tokenStore: TokenStore,
    private val locks: ConversationLockStore,
) : AppInitializer {
    override fun initialize() {
        val nightMode = NightModeChange(context.resources.configuration.uiMode)
        context.registerComponentCallbacks(
            object : ComponentCallbacks {
                override fun onConfigurationChanged(newConfig: Configuration) {
                    if (nightMode.observe(newConfig.uiMode)) refresher.request()
                }

                @Deprecated("Sans objet : les widgets ne retiennent aucune mémoire.")
                override fun onLowMemory() = Unit
            },
        )
        val displayedPeers = conversations.recentCachedFingerprint().map {
            WidgetPresenceTiers.displayedPeerIds(locks.unprotected(conversations.recentCachedConversations()), tokenStore.userId)
        }
        val presenceTiers = WidgetPresenceTiers.changes(displayedPeers, presence.entries, presence.decayTicks, presence::nowMillis)
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            WidgetRepaintPolicy
                .triggers(conversations.recentCachedFingerprint(), merge(refresher.requests, protections()), presenceTiers)
                .collect { refresher.repaintAll() }
        }
    }

    /** Un chat protégé quitte les widgets aussitôt, et y revient quand sa protection s'en va. */
    private fun protections(): Flow<Unit> = locks.shelterFlow.drop(1).map { }
}

@Module
@InstallIn(SingletonComponent::class)
interface WidgetRepaintModule {
    @Binds
    @IntoSet
    fun widgetRepaintInitializer(impl: WidgetRepaintInitializer): AppInitializer
}
