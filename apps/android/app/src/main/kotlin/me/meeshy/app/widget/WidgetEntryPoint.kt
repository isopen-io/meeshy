package me.meeshy.app.widget

import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.engagement.EngagementProgressRepository
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.unprotected
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.socket.PresenceStore

/**
 * Every `GlanceAppWidget` in `apps/android` is a `Hilt`-unsupported entry point
 * (unlike Activities/Fragments/Services/BroadcastReceivers) — it cannot use
 * field/constructor injection. [dagger.hilt.android.EntryPointAccessors] against
 * this shared interface is the documented Hilt pattern for reaching `@Singleton`
 * bindings from exactly this kind of caller (same shape as a `WorkManager`
 * `Worker` that isn't `@HiltWorker`).
 */
@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface WidgetEntryPoint {
    fun conversationRepository(): ConversationRepository

    /** Les verrous : un chat protégé ne paraît sur aucun widget (#26785). */
    fun conversationLocks(): ConversationLockStore

    /**
     * Persisted current-user id — see [TokenStore.userId]'s doc for why a widget
     * reads this instead of `SessionRepository.currentUserId` (in-memory only,
     * unpopulated in a cold widget-update process).
     */
    fun tokenStore(): TokenStore

    /** Le total partage : le widget compteur affiche le meme nombre que la cloche et l'icone. */
    fun unreadBadgeCoordinator(): me.meeshy.sdk.notification.UnreadBadgeCoordinator

    /** La carte de présence vivante : l'état SERVI des pairs affichés, rien d'autre (#13747). */
    fun presenceStore(): PresenceStore

    /** Le dernier bloc `game` connu, lu au disque seul : la Flamme et les actes du jour de « Ma Flamme » (#20566). */
    fun engagementProgress(): EngagementProgressRepository

    /** « Jeu masqué », lu pour le compte NOMMÉ par [tokenStore] : il ne se perd pas dans un processus à froid. */
    fun gameDevicePrefs(): GameDevicePrefsStore
}

/** Les conversations qu'un widget peut montrer : celles du cache, sans les chats protégés. */
internal suspend fun WidgetEntryPoint.visibleConversations(): List<ApiConversation> =
    conversationLocks().unprotected(conversationRepository().recentCachedConversations())
