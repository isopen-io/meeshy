package me.meeshy.sdk.net

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import me.meeshy.core.datastore.SecretVault
import me.meeshy.core.datastore.TokenVault
import me.meeshy.sdk.model.security.SecureStore
import dagger.hilt.components.SingletonComponent
import me.meeshy.core.network.BuildConfig
import me.meeshy.sdk.model.auth.ServerEnvironmentResolver
import me.meeshy.sdk.net.api.ActiveCallApi
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.net.api.BlockApi
import me.meeshy.sdk.net.api.CallHistoryApi
import me.meeshy.sdk.net.api.CommunityApi
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.DataExportApi
import me.meeshy.sdk.net.api.FriendApi
import me.meeshy.sdk.net.api.LinkApi
import me.meeshy.sdk.net.api.MediaApi
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.api.NotificationApi
import me.meeshy.sdk.net.api.MessageAuthors
import me.meeshy.sdk.net.api.AuthorCompletingMessageApi
import me.meeshy.sdk.net.api.AuthorCompletingPostApi
import me.meeshy.sdk.net.api.AuthorCompletingStoryApi
import me.meeshy.sdk.net.api.SurfaceAuthors
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PreferencesApi
import me.meeshy.sdk.net.api.ReactionApi
import me.meeshy.sdk.net.api.ReportApi
import me.meeshy.sdk.net.api.ShareLinkApi
import me.meeshy.sdk.net.api.StoryApi
import me.meeshy.sdk.net.api.TranslationApi
import me.meeshy.sdk.net.api.TusApi
import me.meeshy.sdk.net.api.UserApi
import retrofit2.Retrofit
import javax.inject.Singleton

/**
 * Hilt bindings for the networking layer (ARCHITECTURE.md §2, §10).
 * The typed API surfaces are derived from the single [MeeshyApi] instance.
 */
@Module
@InstallIn(SingletonComponent::class)
internal object NetworkModule {

    @Provides
    @Singleton
    fun providesServerEnvironmentStore(
        @ApplicationContext context: Context,
    ): ServerEnvironmentStore = SharedPrefsServerEnvironmentStore(context)

    /**
     * Derives [MeeshyConfig] from the persisted developer/QA environment selection —
     * the Android equivalent of iOS `MeeshyConfig.restoreEnvironment()` "at app
     * launch": both re-derive the API/socket URLs from a persisted selection once,
     * before the first network call. Unlike iOS's mutable singleton (re-read per
     * request), Android's [MeeshyApi] bakes `apiBaseUrl` into a `Retrofit.Builder`
     * at Hilt-graph construction, so a selection made on the login screen
     * ([ServerEnvironmentStore]) takes effect on the next app launch, not
     * mid-session — a deliberate, called-out simplification (see
     * `feature-parity.md`), not an oversight.
     */
    @Provides
    @Singleton
    fun providesMeeshyConfig(store: ServerEnvironmentStore): MeeshyConfig {
        val apiBaseUrl = ServerEnvironmentResolver.apiBaseUrl(store.selectedEnvironment, store.customHost)
        return MeeshyConfig(
            apiBaseUrl = "$apiBaseUrl/",
            socketUrl = ServerEnvironmentResolver.serverOrigin(apiBaseUrl),
            enableLogging = BuildConfig.DEBUG,
        )
    }

    @Provides
    @Singleton
    fun providesServedKernelMemory(
        @ApplicationContext context: Context,
        config: MeeshyConfig,
    ): ServedKernelMemory = SharedPrefsServedKernelMemory(context, config.serverOrigin)

    @Provides
    @Singleton
    fun providesTokenStore(
        @TokenVault store: SecureStore,
        @SecretVault profileStore: SecureStore,
        backup: SessionBackup,
        consent: SessionBackupConsent,
        shelf: AccountShelf,
    ): TokenStore = BackedUpTokenStore(EncryptedTokenStore(store, profileStore), backup, shelf = shelf, consent = consent)

    @Provides
    @Singleton
    fun providesSessionExpiryNotifier(): SessionExpiryNotifier = SessionExpiryNotifier()

    @Provides
    @Singleton
    fun providesMeeshyApi(retrofit: Retrofit): MeeshyApi = MeeshyApi.from(retrofit)

    @Provides
    fun providesAuthApi(api: MeeshyApi): AuthApi = api.auth

    @Provides
    fun providesConversationApi(api: MeeshyApi): ConversationApi = api.conversations

    @Provides
    fun providesMessageApi(api: MeeshyApi, authors: MessageAuthors): MessageApi = AuthorCompletingMessageApi.over(api, authors)

    @Provides
    fun providesReactionApi(api: MeeshyApi): ReactionApi = api.reactions

    @Provides
    fun providesPostApi(api: MeeshyApi, authors: SurfaceAuthors): PostApi = AuthorCompletingPostApi.over(api, authors)

    @Provides
    fun providesUserApi(api: MeeshyApi): UserApi = api.users

    @Provides
    fun providesFriendApi(api: MeeshyApi): FriendApi = api.friends

    @Provides
    fun providesBlockApi(api: MeeshyApi): BlockApi = api.blocks

    @Provides
    fun providesNotificationApi(api: MeeshyApi): NotificationApi = api.notifications

    @Provides
    fun providesCommunityApi(api: MeeshyApi): CommunityApi = api.communities

    @Provides
    fun providesStoryApi(api: MeeshyApi, authors: SurfaceAuthors): StoryApi = AuthorCompletingStoryApi.over(api, authors)

    @Provides
    fun providesCallHistoryApi(api: MeeshyApi): CallHistoryApi = api.callHistory

    @Provides
    fun providesActiveCallApi(api: MeeshyApi): ActiveCallApi = api.activeCall

    @Provides
    fun providesTranslationApi(api: MeeshyApi): TranslationApi = api.translation

    @Provides
    fun providesMediaApi(api: MeeshyApi): MediaApi = api.media

    @Provides
    fun providesTusApi(api: MeeshyApi): TusApi = api.tus

    @Provides
    fun providesPreferencesApi(api: MeeshyApi): PreferencesApi = api.preferences

    @Provides
    fun providesReportApi(api: MeeshyApi): ReportApi = api.reports

    @Provides
    fun providesDataExportApi(api: MeeshyApi): DataExportApi = api.dataExport

    @Provides
    fun providesShareLinkApi(api: MeeshyApi): ShareLinkApi = api.shareLinks

    @Provides
    fun providesLinkApi(api: MeeshyApi): LinkApi = api.links
}
