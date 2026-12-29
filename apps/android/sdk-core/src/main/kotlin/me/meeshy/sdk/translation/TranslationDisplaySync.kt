package me.meeshy.sdk.translation

import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.database.dao.ConversationDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.lifecycle.AccountAwaitedRead
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.model.PreferenceCategoryCodecs
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.TranslationDisplayApi
import me.meeshy.sdk.net.conditionalApiCall
import me.meeshy.sdk.preferences.CategorySyncRepository
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import me.meeshy.sdk.preferences.PreferencesSyncCoordinator
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Alimente [TranslationDisplaySettings] : le réglage du compte (le bloc application, local d'abord), celui des
 * conversations (les lignes en cache) et les paires ouvertes par le serveur, relues à chaque retour au premier plan (sous
 * condition : un 304 garde celles de l'appareil, #26646) et dès que le compte est connu quand ce retour l'a devancé, gardées sur l'appareil. Une relecture ratée laisse la dernière liste connue ; une liste illisible rend l'original.
 */
class TranslationDisplaySync(
    private val scope: CoroutineScope,
    private val store: PreferenceSnapshotStore,
    private val conversations: ConversationDao,
    private val api: TranslationDisplayApi,
    private val hasSession: () -> Boolean,
    private val nowMillis: () -> Long,
    accounts: Flow<String?> = emptyFlow(),
    /** La lecture partagée des préférences, qui joint les règles (#26646) : `true` quand elle vient d'en répondre. */
    private val readWithPreferences: suspend () -> Boolean = { false },
) : AppLifecycleHook, PerAccountCache {

    private val rules = ServedTranslationRules(store, nowMillis)

    private var jobs: List<Job> = emptyList()
    private val awaitedRules = AccountAwaitedRead(accounts)

    override suspend fun onAppCreate() {
        if (jobs.isNotEmpty()) return
        jobs = listOf(
            scope.launch { accountDisplay().collect(TranslationDisplaySettings::adoptAccount) },
            scope.launch { conversationDisplays().collect(TranslationDisplaySettings::adoptConversations) },
            scope.launch { rules.observe().collect(TranslationDisplaySettings::adoptRules) },
            scope.launch { awaitedRules.run(::readRules) },
        )
    }

    override suspend fun onForeground() {
        if (hasSession()) readRules() else awaitedRules.await()
    }

    /** Une seule requête au retour : celle des préférences. Une passerelle qui ne joint pas les règles les sert par leur route. */
    private suspend fun readRules() {
        if (readWithPreferences()) return
        val served = conditionalApiCall { api.document(rules.routeValidator()) } as? ConditionalResult.Fresh ?: return
        rules.keepFromRoute(served.data, served.etag)
    }

    override suspend fun clear() {
        TranslationDisplaySettings.reset()
        awaitedRules.await()
    }

    private fun accountDisplay(): Flow<String?> =
        store.observe(CategorySyncRepository.blockKey(PreferenceCategory.APPLICATION))
            .map { PreferenceCategoryCodecs.application.fromStorage(it).translationDisplay }
            .distinctUntilChanged()

    private fun conversationDisplays(): Flow<Map<String, String>> =
        conversations.observePayloadsContaining(CONVERSATION_NEEDLE)
            .distinctUntilChanged()
            .map { payloads -> payloads.mapNotNull(::displayOf).toMap() }

    private fun displayOf(payload: String): Pair<String, String>? {
        val conversation = runCatching { MeeshyApi.json.decodeFromString<ApiConversation>(payload) }.getOrNull() ?: return null
        return conversation.resolvedPreferences?.translationDisplay?.let { conversation.id to it }
    }

    internal companion object {
        /** Seules les lignes qui portent un choix sont décodées ; un choix absent n'est pas écrit dans la charge. */
        const val CONVERSATION_NEEDLE: String = "\"translationDisplay\":\""
    }
}

/**
 * Le choix du compte, écrit par la seule personne : les deux clés partent seules, jamais le bloc entier, qui
 * remettrait au serveur le thème et la langue que cet appareil n'a pas relus.
 */
class TranslationDisplayPreference @Inject constructor(
    private val store: PreferenceSnapshotStore,
    private val sync: CategorySyncRepository,
    private val clock: CacheClock,
) {
    /** Rend `true` quand une écriture attend d'être envoyée : l'appelant réveille la file. */
    suspend fun setAutomatic(automatic: Boolean, language: String): Boolean {
        val choice = if (automatic) TranslationDisplay.Setting.TRANSLATED else TranslationDisplay.Setting.ORIGINAL
        val display = requireNotNull(choice.wire)
        val codec = PreferenceCategoryCodecs.application
        val key = CategorySyncRepository.blockKey(PreferenceCategory.APPLICATION)
        val next = codec.fromStorage(store.observe(key).first())
            .copy(translationDisplay = display, translationLanguage = language)
        store.save(key, codec.storageValue(next), clock.nowMillis())
        TranslationDisplaySettings.adoptAccount(display)
        return sync.enqueueTranslationDisplay(display, language)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object TranslationDisplaySyncProvidesModule {
    @Provides
    @Singleton
    fun provideTranslationDisplaySync(
        store: PreferenceSnapshotStore,
        conversations: ConversationDao,
        api: TranslationDisplayApi,
        sync: CategorySyncRepository,
        session: SessionRepository,
        clock: CacheClock,
        preferences: PreferencesSyncCoordinator,
    ): TranslationDisplaySync = TranslationDisplaySync(
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
        store = store,
        conversations = conversations,
        api = api,
        hasSession = sync::hasSession,
        nowMillis = clock::nowMillis,
        accounts = session.registeredAccountId,
        readWithPreferences = preferences::readTranslationRules,
    )
}

@Module
@InstallIn(SingletonComponent::class)
internal interface TranslationDisplaySyncBindingsModule {
    @Binds @IntoSet
    fun lifecycleHook(sync: TranslationDisplaySync): AppLifecycleHook

    @Binds @IntoSet
    fun accountCache(sync: TranslationDisplaySync): PerAccountCache
}
