package me.meeshy.sdk.di

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.preferencesDataStoreFile
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.auth.SharedPrefsSavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.SystemCacheClock
import me.meeshy.sdk.category.CategorySnapshotStore
import me.meeshy.sdk.category.DataStoreCategorySnapshotStore
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import me.meeshy.sdk.chat.ConversationDraftStore
import me.meeshy.sdk.chat.DataStoreConversationDraftStore
import me.meeshy.sdk.chat.LocallyHiddenMessagesStore
import me.meeshy.sdk.chat.SharedPrefsLocallyHiddenMessagesStore
import me.meeshy.sdk.chat.SharedPrefsStarredMessagesStore
import me.meeshy.sdk.chat.StarredMessagesStore
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.language.DataStoreInterfaceLanguageStore
import me.meeshy.sdk.language.InterfaceLanguageStore
import me.meeshy.sdk.locale.DeviceLocaleProvider
import me.meeshy.sdk.locale.SystemDeviceLocaleProvider
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.media.AndroidNetworkConditionMonitor
import me.meeshy.sdk.media.DataStoreMediaDownloadPreferencesStore
import me.meeshy.sdk.media.MediaDownloadPreferencesStore
import me.meeshy.sdk.media.NetworkConditionMonitor
import me.meeshy.sdk.network.NetworkPathSource
import me.meeshy.sdk.notification.DataStoreNotificationPreferencesStore
import me.meeshy.sdk.notification.NotificationPreferencesStore
import me.meeshy.sdk.notification.NotificationRepository
import me.meeshy.sdk.privacy.DataStorePrivacyPreferencesStore
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import me.meeshy.sdk.story.DataStoreStoryComposerDraftStore
import me.meeshy.sdk.post.DataStorePostComposerDraftStore
import me.meeshy.sdk.post.PostComposerDraftStore
import me.meeshy.sdk.post.DataStoreStatusComposerDraftStore
import me.meeshy.sdk.post.StatusComposerDraftStore
import me.meeshy.sdk.story.StoryComposerDraftStore
import me.meeshy.sdk.reaction.EmojiUsageStore
import me.meeshy.sdk.reaction.SharedPrefsEmojiUsageStore
import me.meeshy.sdk.lock.AccountConversationLockStore
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.session.AnonymousSessionStore
import me.meeshy.sdk.session.DataStoreAnonymousSessionStore
import me.meeshy.sdk.session.SecureAnonymousSessionStore
import me.meeshy.core.datastore.ConversationLockVault
import me.meeshy.core.datastore.SecretVault
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.session.DefaultSessionTeardown
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.theme.DataStoreThemeStore
import me.meeshy.sdk.theme.ThemeStore
import javax.inject.Singleton
import me.meeshy.sdk.chrome.FloatingButtonPositionStore
import me.meeshy.sdk.chrome.DataStoreFloatingButtonPositionStore

/**
 * Hilt bindings for sdk-core dependencies not covered by NetworkModule
 * (ARCHITECTURE.md §2).
 *
 * The [Json] instance mirrors [MeeshyApi.json] so socket payloads and REST
 * responses share the same lenient deserialization settings.
 */
@Module
@InstallIn(SingletonComponent::class)
object SdkModule {

    @Provides
    @Singleton
    fun providesCacheClock(): CacheClock = SystemCacheClock

    @Provides
    @Singleton
    fun providesDeviceLocaleProvider(): DeviceLocaleProvider = SystemDeviceLocaleProvider

    @Provides
    @Singleton
    fun providesEmojiUsageStore(@ApplicationContext context: Context): EmojiUsageStore =
        SharedPrefsEmojiUsageStore(context)

    @Provides
    @Singleton
    fun providesRecentEmojiStore(@ApplicationContext context: Context): me.meeshy.sdk.reaction.RecentEmojiStore =
        me.meeshy.sdk.reaction.SharedPrefsRecentEmojiStore.shared(context)

    @Provides
    @Singleton
    fun providesRecentSearchesStore(
        @ApplicationContext context: Context,
        json: Json,
    ): me.meeshy.sdk.search.RecentSearchesStore =
        me.meeshy.sdk.search.SharedPrefsRecentSearchesStore(context, json)

    @Provides
    @Singleton
    fun providesLocallyHiddenMessagesStore(
        @ApplicationContext context: Context,
    ): LocallyHiddenMessagesStore = SharedPrefsLocallyHiddenMessagesStore(context)

    @Provides
    @Singleton
    fun providesStarredMessagesStore(
        @ApplicationContext context: Context,
        json: Json,
    ): StarredMessagesStore = SharedPrefsStarredMessagesStore(context, json)

    @Provides
    @Singleton
    fun providesUnsentCommentStore(
        @ApplicationContext context: Context,
        json: Json,
    ): me.meeshy.sdk.post.UnsentCommentStore = me.meeshy.sdk.post.SharedPrefsUnsentCommentStore(context, json)

    @Provides
    @Singleton
    fun providesSavedAccountsStore(
        @ApplicationContext context: Context,
        json: Json,
        config: me.meeshy.sdk.net.MeeshyConfig,
    ): SavedAccountsStore = SharedPrefsSavedAccountsStore(context, json) { config.serverOrigin }

    @Provides
    @Singleton
    fun providesThemeStore(@ApplicationContext context: Context): ThemeStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_theme")
        }
        return DataStoreThemeStore(dataStore, scope)
    }

    @Provides
    @Singleton
    fun providesFloatingButtonPositionStore(
        @ApplicationContext context: Context,
    ): FloatingButtonPositionStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_floating_buttons")
        }
        return DataStoreFloatingButtonPositionStore(dataStore, scope)
    }

    @Provides
    @Singleton
    fun providesInterfaceLanguageStore(@ApplicationContext context: Context): InterfaceLanguageStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_language")
        }
        return DataStoreInterfaceLanguageStore(dataStore, scope)
    }

    /**
     * The read side of `user:preferences-updated` (category scope) — issue #4133 — and the
     * per-connection hydration that catches up what a backgrounded phone never heard (#4197).
     * Built here rather than by `@Inject` for the same reason the stores are: the graph
     * binds no `CoroutineScope`, and this owner holds a session-long collector.
     */
    @Provides
    @Singleton
    fun providesPreferencesSyncCoordinator(
        socketManager: me.meeshy.sdk.socket.PreferencesSocketManager,
        connectionManager: me.meeshy.sdk.socket.SocketManager,
        preferencesApi: me.meeshy.sdk.net.api.PreferencesApi,
        outboxRepository: me.meeshy.sdk.outbox.OutboxRepository,
        notificationStore: NotificationPreferencesStore,
        privacyStore: PrivacyPreferencesStore,
        audioStore: me.meeshy.sdk.audio.AudioPreferencesStore,
        categorySync: me.meeshy.sdk.preferences.CategorySyncRepository,
    ): me.meeshy.sdk.preferences.PreferencesSyncCoordinator =
        me.meeshy.sdk.preferences.PreferencesSyncCoordinator(
            socketManager = socketManager,
            connectionManager = connectionManager,
            preferencesApi = preferencesApi,
            outboxRepository = outboxRepository,
            notificationStore = notificationStore,
            privacyStore = privacyStore,
            audioStore = audioStore,
            scope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
            categorySync = categorySync,
        )

    @Provides
    @Singleton
    fun providesNotificationPreferencesStore(@ApplicationContext context: Context): NotificationPreferencesStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_notifications")
        }
        return DataStoreNotificationPreferencesStore(dataStore, scope)
    }

    @Provides
    @Singleton
    fun providesMediaDownloadPreferencesStore(@ApplicationContext context: Context): MediaDownloadPreferencesStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_media_download")
        }
        return DataStoreMediaDownloadPreferencesStore(dataStore, scope)
    }

    @Provides
    @Singleton
    fun providesNetworkConditionMonitor(source: NetworkPathSource): NetworkConditionMonitor {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        return AndroidNetworkConditionMonitor(source, scope)
    }

    @Provides
    @Singleton
    fun providesPrivacyPreferencesStore(@ApplicationContext context: Context): PrivacyPreferencesStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_privacy")
        }
        return DataStorePrivacyPreferencesStore(dataStore, scope)
    }

    @Provides
    @Singleton
    fun providesCategorySnapshotStore(
        @ApplicationContext context: Context,
        json: Json,
    ): CategorySnapshotStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_categories")
        }
        return DataStoreCategorySnapshotStore(dataStore, json)
    }

    @Provides
    @Singleton
    fun providesConversationDraftStore(
        @ApplicationContext context: Context,
        json: Json,
    ): ConversationDraftStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_conversation_drafts")
        }
        return DataStoreConversationDraftStore(dataStore, json)
    }

    @Provides
    @Singleton
    fun providesStoryComposerDraftStore(
        @ApplicationContext context: Context,
        json: Json,
    ): StoryComposerDraftStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_story_composer_draft")
        }
        return DataStoreStoryComposerDraftStore(dataStore, json)
    }

    @Provides
    @Singleton
    fun providesPostComposerDraftStore(
        @ApplicationContext context: Context,
        json: Json,
    ): PostComposerDraftStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_post_composer_draft")
        }
        return DataStorePostComposerDraftStore(dataStore, json)
    }

    @Provides
    @Singleton
    fun providesStatusComposerDraftStore(
        @ApplicationContext context: Context,
        json: Json,
    ): StatusComposerDraftStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_status_composer_draft")
        }
        return DataStoreStatusComposerDraftStore(dataStore, json)
    }

    @Provides
    @Singleton
    fun providesAnonymousSessionStore(
        @ApplicationContext context: Context,
        @SecretVault secureStore: SecureStore,
        json: Json,
        tokenStore: me.meeshy.sdk.net.TokenStore,
    ): AnonymousSessionStore {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val dataStore = PreferenceDataStoreFactory.create(scope = scope) {
            context.preferencesDataStoreFile("meeshy_anonymous_session")
        }
        return me.meeshy.sdk.session.AccountAwareAnonymousSessionStore(
            SecureAnonymousSessionStore(secureStore, DataStoreAnonymousSessionStore(dataStore, json), json),
            tokenStore,
        )
    }

    @Provides
    @Singleton
    fun providesAccountConversationLockStore(
        @ConversationLockVault store: SecureStore,
        kernel: me.meeshy.sdk.net.ServedKernelMemory,
        account: me.meeshy.sdk.lock.OpenAccount,
        known: dagger.Lazy<me.meeshy.sdk.lock.DeviceKnownAccounts>,
        heirs: me.meeshy.sdk.lock.SharedPrefsLockHeirs,
        traces: dagger.Lazy<me.meeshy.sdk.lock.DeviceAccountTraces>,
    ): AccountConversationLockStore = AccountConversationLockStore(
        store,
        kernel.served,
        account,
        known = { known.get().ids() },
        heirs = heirs,
        traces = { traces.get().ids() },
        derivation = Dispatchers.Default,
    )

    /** Un compte supprimé quitte l'appareil : ses codes de chats aussi (#20764). */
    @Provides
    @dagger.multibindings.IntoSet
    fun providesConversationLocksEraser(locks: AccountConversationLockStore): me.meeshy.sdk.session.AccountDeviceDataEraser =
        me.meeshy.sdk.session.AccountDeviceDataEraser(locks::eraseAccount)

    @Provides
    fun providesConversationLockStore(locks: AccountConversationLockStore): ConversationLockStore = locks

    @Provides
    @Singleton
    fun providesSessionTeardown(
        database: MeeshyDatabase,
        categorySnapshotStore: CategorySnapshotStore,
        conversationDraftStore: ConversationDraftStore,
        storyComposerDraftStore: StoryComposerDraftStore,
        friendshipCache: FriendshipCache,
        notificationRepository: NotificationRepository,
        blockCache: BlockCache,
        preferenceSnapshotStore: PreferenceSnapshotStore,
        perAccountCaches: Set<@JvmSuppressWildcards PerAccountCache>,
        guestSessions: me.meeshy.sdk.session.AnonymousSessionStore,
        fence: me.meeshy.sdk.session.AccountFence,
        feedbackToasts: me.meeshy.sdk.feedback.FeedbackToastCenter,
        lostSends: me.meeshy.sdk.session.LostSendsNotifier,
    ): SessionTeardown =
        DefaultSessionTeardown(
            database,
            categorySnapshotStore,
            conversationDraftStore,
            storyComposerDraftStore,
            friendshipCache,
            notificationRepository,
            blockCache,
            preferenceSnapshotStore,
            perAccountCaches,
            guestSessions,
            fence,
            feedbackToasts,
            lostSends,
        )

    @Provides
    @Singleton
    fun providesJson(): Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }
}
