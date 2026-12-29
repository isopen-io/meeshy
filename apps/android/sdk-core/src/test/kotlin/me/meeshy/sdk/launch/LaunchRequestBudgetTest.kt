package me.meeshy.sdk.launch

import android.content.Context
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import java.io.File
import java.nio.file.Files
import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.inject.Provider
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.battery.BatteryRepository
import me.meeshy.sdk.blooddistance.BloodDistanceRepository
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.store.FakeClock
import me.meeshy.sdk.cache.store.inMemoryDatabase
import me.meeshy.sdk.callavailability.CallAvailabilityRepository
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.dailyactivity.DailyActivityRepository
import me.meeshy.sdk.fall.FallRepository
import me.meeshy.sdk.friend.FriendRepository
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.inactivity.InactivityRepository
import me.meeshy.sdk.listening.ListeningRepository
import me.meeshy.sdk.localtime.LocalTimeRepository
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.motion.MotionRepository
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.BatteryApi
import me.meeshy.sdk.net.api.BloodDistanceApi
import me.meeshy.sdk.net.api.CallAvailabilityApi
import me.meeshy.sdk.net.api.ConsentsApi
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.DailyActivityApi
import me.meeshy.sdk.net.api.FallApi
import me.meeshy.sdk.net.api.FriendApi
import me.meeshy.sdk.net.api.InactivityApi
import me.meeshy.sdk.net.api.LocalTimeApi
import me.meeshy.sdk.net.api.MotionApi
import me.meeshy.sdk.net.api.NotificationApi
import me.meeshy.sdk.net.api.PhoneCallApi
import me.meeshy.sdk.net.api.PhoneReachabilityApi
import me.meeshy.sdk.net.api.PreferencesApi
import me.meeshy.sdk.net.api.PreferencesCategoryApi
import me.meeshy.sdk.net.api.RelationsApi
import me.meeshy.sdk.net.api.SleepApi
import me.meeshy.sdk.net.api.UnwellApi
import me.meeshy.sdk.notification.InMemoryNotificationPreferencesStore
import me.meeshy.sdk.notification.NotificationRepository
import me.meeshy.sdk.audio.InMemoryAudioPreferencesStore
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.phonecall.PhoneCallRepository
import me.meeshy.sdk.phonereachability.PhoneReachabilityRepository
import me.meeshy.sdk.preferences.CategorySyncRepository
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.preferences.PreferencesSyncCoordinator
import me.meeshy.sdk.preferences.UserPreferencesManager
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.relation.AvatarCircleDirectory
import me.meeshy.sdk.relation.RelationsRepository
import me.meeshy.sdk.relation.RelativeStatesReader
import me.meeshy.sdk.relation.SharedLocationSharingCenter
import me.meeshy.sdk.relation.SharedLocationsRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.sleep.SleepRepository
import me.meeshy.sdk.socket.BatterySocketEventsManager
import me.meeshy.sdk.socket.BloodDistanceSocketEventsManager
import me.meeshy.sdk.socket.CallAvailabilitySocketEventsManager
import me.meeshy.sdk.socket.DailyActivitySocketEventsManager
import me.meeshy.sdk.socket.FallSocketEventsManager
import me.meeshy.sdk.socket.InactivitySocketEventsManager
import me.meeshy.sdk.socket.LocalTimeSocketEventsManager
import me.meeshy.sdk.socket.MotionSocketEventsManager
import me.meeshy.sdk.socket.NowPlayingSocketEventsManager
import me.meeshy.sdk.socket.PhoneCallSocketEventsManager
import me.meeshy.sdk.socket.PhoneReachabilitySocketEventsManager
import me.meeshy.sdk.socket.PreferencesSocketManager
import me.meeshy.sdk.socket.RelationSocketEventsManager
import me.meeshy.sdk.socket.SleepSocketEventsManager
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketEventRouter
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.socket.UnwellSocketEventsManager
import me.meeshy.sdk.unwell.UnwellRepository
import me.meeshy.sdk.voice.ConsentsRepository
import me.meeshy.sdk.voice.InMemoryGrantedConsentsStore
import okhttp3.Dispatcher
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** La passerelle d'un lancement : elle note chaque requête, dans l'ordre, et répond ce que rend un compte neuf. */
private class CountingGateway(private val closeFriend: Boolean) : Interceptor {
    val asked = CopyOnWriteArrayList<Request>()

    /** Chaque appel OkHttp répond sur place : le temps virtuel du témoin est le seul. */
    private val inline = object : AbstractExecutorService() {
        override fun execute(command: Runnable) = command.run()
        override fun shutdown() = Unit
        override fun shutdownNow(): MutableList<Runnable> = mutableListOf()
        override fun isShutdown() = false
        override fun isTerminated() = false
        override fun awaitTermination(timeout: Long, unit: TimeUnit) = true
    }

    private val retrofit = MeeshyApi.buildRetrofit(
        MeeshyConfig(apiBaseUrl = "https://gateway.test/api/v1/", socketUrl = "https://gateway.test"),
        OkHttpClient.Builder().dispatcher(Dispatcher(inline)).addInterceptor(this).build(),
    )

    inline fun <reified T : Any> api(): T = create(T::class.java)

    fun <T : Any> create(type: Class<T>): T = retrofit.create(type)

    fun lines(): List<String> = asked.map { request ->
        "${request.method} ${request.url.encodedPath.removePrefix("/api/v1/")}" + request.url.query?.let { "?$it" }.orEmpty()
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        asked += request
        return Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
            .body(answer(request).toResponseBody("application/json".toMediaType())).build()
    }

    private fun answer(request: Request): String = when (request.url.encodedPath.removePrefix("/api/v1/")) {
        "relations" ->
            if (closeFriend) """{"success":true,"data":[{"userId":"u2","effectiveLevel":"CLOSE","grantedByMe":"CLOSE"}]}""" else EMPTY_LIST
        "relations/states" -> {
            val kinds = request.url.queryParameter("kinds").orEmpty().split(",")
            """{"success":true,"data":{"states":{${kinds.joinToString(",") { """"$it":{"items":[]}""" }}}}}"""
        }
        "me/preferences" ->
            """{"success":true,"data":{"notification":{},"privacy":{},"audio":{},"video":{},"message":{},"document":{},"application":{}}}"""
        "me/consents" -> """{"success":true,"data":{"consents":{}}}"""
        "relations/locations", "relations/locations/mine" -> """{"success":true,"data":{"items":[]}}"""
        else -> EMPTY_LIST
    }

    private companion object {
        const val EMPTY_LIST =
            """{"success":true,"data":[],"pagination":{"total":0,"offset":0,"limit":100,"hasMore":false},"cursorPagination":{"hasMore":false,"nextCursor":null}}"""
    }
}

/**
 * #26689 — CE QU'UN LANCEMENT DEMANDE À LA PASSERELLE, compté. Le compte s'ouvre, la socket s'accroche : les magasins et
 * les coordinateurs de production, sur un Retrofit de production, dans l'ordre de `AppSessionStepRunner` et de
 * `RealtimeSessionCoordinator`.
 *
 * Les plafonds sont des PLAFONDS : une requête de plus au lancement les dépasse, et se justifie ici ou se joint à une
 * autre. Le second témoin garde l'inventaire : un nouveau fichier qui se réveille à la connexion doit dire ce qu'il coûte.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class LaunchRequestBudgetTest {

    private lateinit var db: MeeshyDatabase
    private lateinit var files: File

    /** Les fils de la base : un par file, pour que [awaitDatabase] sache quand tout ce qui est demandé est servi. */
    private val databaseThreads = List(2) { Executors.newSingleThreadExecutor() }

    @Before fun setUp() {
        val (queries, transactions) = databaseThreads
        db = inMemoryDatabase(queries, transactions)
        files = Files.createTempDirectory("launch").toFile()
    }

    @After fun tearDown() {
        db.close()
        databaseThreads.forEach { it.shutdown() }
        files.deleteRecursively()
    }

    /**
     * La base répond sur de vrais fils, que l'horloge virtuelle n'attend pas : sans cette barrière, une machine chargée
     * compte les requêtes avant que la lecture des liens, écrite en base, n'ait ouvert celle des états.
     */
    private fun awaitDatabase() = databaseThreads.forEach { it.submit {}.get(DATABASE_TIMEOUT_SECONDS, TimeUnit.SECONDS) }

    /** Un appareil neuf qui ouvre l'application, compte retenu. */
    private suspend fun TestScope.launchedRequests(closeFriend: Boolean): List<String> {
        val gateway = CountingGateway(closeFriend)
        val dispatcher = StandardTestDispatcher(testScheduler)
        val json = MeeshyApi.json
        val link = MutableStateFlow(SocketConnectionState.DISCONNECTED)
        val socket = mockk<SocketManager> {
            every { connectionState } returns link
            every { connected } returns MutableSharedFlow()
            every { didReconnect } returns MutableSharedFlow()
        }
        val session = mockk<SessionRepository> {
            every { currentUserId } returns ME
            every { currentUser } returns MutableStateFlow(MeeshyUser(id = ME, username = "me", role = "USER"))
        }
        val context = mockk<Context> {
            every { filesDir } returns files
            every { cacheDir } returns files
            every { noBackupFilesDir } returns files
            every { applicationContext } returns this
        }
        val outbox = mockk<OutboxRepository>(relaxed = true) { coEvery { hasDeliverable(any(), any()) } returns false }
        val router = SocketEventRouter(mockk(relaxed = true), dispatcher)

        val friends = FriendRepository(gateway.api<FriendApi>(), outbox)
        val friendships = FriendshipCache()
        val notifications = NotificationRepository(gateway.api<NotificationApi>(), ioDispatcher = dispatcher)
        val snapshots = InMemoryPreferenceSnapshotStore()
        val notificationStore = InMemoryNotificationPreferencesStore()
        val privacyStore = InMemoryPrivacyPreferencesStore()
        val audioStore = InMemoryAudioPreferencesStore()
        val categorySync = CategorySyncRepository(session, outbox, gateway.api<PreferencesCategoryApi>(), snapshots, FakeClock())
        val coordinator = PreferencesSyncCoordinator(
            socketManager = mockk<PreferencesSocketManager> { every { categoryPreferencesUpdated } returns MutableSharedFlow() },
            connectionManager = socket,
            preferencesApi = gateway.api<PreferencesApi>(),
            outboxRepository = outbox,
            notificationStore = notificationStore,
            privacyStore = privacyStore,
            audioStore = audioStore,
            scope = backgroundScope,
            categorySync = categorySync,
        )
        val account = MutableStateFlow<String?>(ME)
        val preferences = UserPreferencesManager(
            scope = backgroundScope,
            sync = categorySync,
            snapshotStore = snapshots,
            notificationStore = notificationStore,
            privacyStore = privacyStore,
            audioStore = audioStore,
            consents = ConsentsRepository(gateway.api<ConsentsApi>(), InMemoryGrantedConsentsStore()),
            connection = socket,
            coordinator = coordinator,
            clock = FakeClock(),
            utcOffsetMinutes = { 0 },
            accounts = account,
        )
        val relationSockets = RelationSocketEventsManager(router, json)
        val relationsApi = gateway.api<RelationsApi>()
        val relations = RelationsRepository(
            api = relationsApi,
            cache = KeyedJsonCache(db.keyedJsonCacheDao(), FakeClock()),
            friends = friends,
            friendList = mockk(),
            friendshipCache = friendships,
            outbox = outbox,
            users = mockk(),
            flush = {},
            viewerId = { ME },
            now = { 0L },
        )
        val circles = AvatarCircleDirectory(Provider { relations }, relationSockets, session, dispatcher)
        val states = RelativeStatesReader(relationsApi, circles, socket, session, json, dispatcher)
        val stores = listOf<Any>(
            BatteryRepository(context, gateway.api<BatteryApi>(), BatterySocketEventsManager(router, json), states, session, json, dispatcher),
            BloodDistanceRepository(context, gateway.api<BloodDistanceApi>(), BloodDistanceSocketEventsManager(router, json), states, session, json, dispatcher),
            CallAvailabilityRepository(context, gateway.api<CallAvailabilityApi>(), CallAvailabilitySocketEventsManager(router, json), states, session, json, dispatcher),
            DailyActivityRepository(context, gateway.api<DailyActivityApi>(), DailyActivitySocketEventsManager(router, json), states, session, json, dispatcher),
            FallRepository(context, gateway.api<FallApi>(), FallSocketEventsManager(router, json), states, session, json, dispatcher),
            InactivityRepository(context, gateway.api<InactivityApi>(), InactivitySocketEventsManager(router, json), states, session, json, dispatcher),
            ListeningRepository(relationsApi, NowPlayingSocketEventsManager(router, json), states, session, dispatcher),
            LocalTimeRepository(context, gateway.api<LocalTimeApi>(), LocalTimeSocketEventsManager(router, json), states, session, json, dispatcher),
            MotionRepository(context, gateway.api<MotionApi>(), MotionSocketEventsManager(router, json), states, session, json, dispatcher),
            PhoneCallRepository(context, gateway.api<PhoneCallApi>(), PhoneCallSocketEventsManager(router, json), states, session, json, dispatcher),
            PhoneReachabilityRepository(context, gateway.api<PhoneReachabilityApi>(), PhoneReachabilitySocketEventsManager(router, json), states, session, json, dispatcher),
            SleepRepository(context, gateway.api<SleepApi>(), SleepSocketEventsManager(router, json), states, session, json, dispatcher),
            UnwellRepository(context, gateway.api<UnwellApi>(), UnwellSocketEventsManager(router, json), states, session, json, dispatcher),
            SharedLocationsRepository(relationsApi, relationSockets, socket, session, json, dispatcher),
            SharedLocationSharingCenter(
                mockk(relaxed = true), mockk(relaxed = true), { false },
                mockk(relaxed = true) { every { load(any()) } returns null },
                session, socket, relationSockets, relationsApi, json, dispatcher,
            ),
        )
        assertThat(stores).hasSize(RelativeStateKind.entries.size + 2)
        val conversations = ConversationRepository(
            gateway.api<ConversationApi>(), db, db.conversationDao(), db.syncMetaDao(), OutboxRepository(db, db.outboxDao()),
        )

        preferences.onAppCreate()
        backgroundScope.launch { coordinator.hydrateOnEachAccount(account) }
        backgroundScope.launch { friendships.hydrateCoalesced(fetch = { (friends.friendshipGraph(ME) as? NetworkResult.Success)?.data }) }
        backgroundScope.launch { notifications.ensureUnreadCount() }
        coordinator.start()
        preferences.attach()
        preferences.onForeground()
        link.value = SocketConnectionState.CONNECTED
        notifications.applyCounts(0)
        // Après la socket : la base écrit sur un vrai fil, et l'horloge virtuelle, libre d'avancer pendant ce temps,
        // passerait le délai de grâce du compteur avant que la socket ne l'apporte.
        conversations.refresh()
        repeat(SETTLING_ROUNDS) {
            testScheduler.advanceTimeBy(1_000)
            testScheduler.runCurrent()
            awaitDatabase()
        }
        testScheduler.runCurrent()
        return gateway.lines().sorted()
    }

    @Test
    fun `un lancement sans lien reste sous son plafond`() = runTest {
        val asked = launchedRequests(closeFriend = false)

        assertWithMessage(asked.joinToString("\n")).that(asked.size).isAtMost(WITHOUT_LINK)
        assertThat(asked.filter { it.startsWith("GET relations/") && !it.startsWith("GET relations/locations") }).isEmpty()
        assertThat(asked).containsNoDuplicates()
    }

    @Test
    fun `avec un Proche, tous les etats tiennent en une requete de plus`() = runTest {
        val asked = launchedRequests(closeFriend = true)

        assertWithMessage(asked.joinToString("\n")).that(asked.size).isAtMost(WITH_CLOSE_FRIEND)
        assertThat(asked.filter { it.startsWith("GET relations/states?") }).hasSize(1)
        assertThat(asked).containsNoDuplicates()
    }

    /** Les fichiers qui écoutent la connexion de la socket, hors gestionnaires de la socket elle-même et états de proches. */
    private fun connectionListeners(): Set<String> {
        val android = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "settings.gradle.kts").isFile }
        return listOf("sdk-core", "app", "feature")
            .flatMap { module -> File(android, module).walkTopDown().filter { it.isFile && it.extension == "kt" } }
            .filter { file -> "/src/main/" in file.invariantSeparatorsPath && "/me/meeshy/sdk/socket/" !in file.invariantSeparatorsPath }
            .filter { file ->
                val code = file.readLines().filterNot { line -> line.trimStart().let { it.startsWith("*") || it.startsWith("/") || it.startsWith("import ") } }
                code.any(LISTENS::containsMatchIn) && code.none { "states.catchUps(" in it }
            }
            .map { it.nameWithoutExtension }
            .toSet()
    }

    @Test
    fun `tout ce qui se reveille a la connexion dit ce qu'il coute au lancement`() {
        assertThat(connectionListeners()).containsExactlyElementsIn(COUNTED_HERE + COSTS_ELSEWHERE.keys)
    }

    private companion object {
        val LISTENS = Regex("""\b(socket|sockets|socketManager|socialSocket|connection|connectionManager)\.(connected|connectionState|didReconnect|reconnected|linkState)\b""")

        /** Comptés par les deux premiers témoins. */
        val COUNTED_HERE = setOf(
            "PreferencesSyncCoordinator", "RelativeStatesReader", "SharedLocationSharingCenter", "SharedLocationsRepository", "UserPreferencesManager",
        )

        /** Ce que coûte chacun des autres à un lancement sans rien en attente. */
        val COSTS_ELSEWHERE = mapOf(
            "CallLaunchResume" to "une lecture de l'appel en cours, une fois par processus",
            "CallScreenShareCapability" to "rien : il lit l'état de la socket",
            "ChatResyncController" to "rien : le fil ouvert seulement",
            "ConnectionStatusModule" to "rien : il lit l'état de la socket",
            "ConversationListMessagePrefetchTriggers" to "les fils en tête de liste dont l'appareil ne tient pas la fenêtre",
            "ConversationListViewModel" to "la liste, comptée ici par son dépôt",
            "ConversationSyncCoordinator" to "rien : une reconnexion ou un retour seulement, et la liste partage sa lecture",
            "EndToEndDeletionResumption" to "rien sans suppression en attente",
            "EndToEndEnvelopeBinding" to "les enveloppes en attente : à l'ouverture, puis à la connexion",
            "EndToEndPlaintextJanitor" to "rien : le coffre local",
            "EndToEndSignalApplier" to "rien : le coffre local",
            "FeedViewModel" to "rien : une reconnexion seulement",
            "GroupChallengeLiveBinding" to "rien : une reconnexion seulement",
            "JoinedThreadWindows" to "rien : ses fenêtres voyagent avec la liste",
            "LiveReceiptsBinding" to "rien : il date la connexion",
            "NotificationGapResyncCoordinator" to "rien : une reconnexion ou un retour seulement",
            "OutboxDrainTriggers" to "rien sans envoi en attente",
            "PeopleReads" to "rien : une reconnexion oublie ce qui est gardé",
            "PostCommentsViewModel" to "rien : une reconnexion seulement",
            "PostDetailViewModel" to "rien : une reconnexion seulement",
            "StoriesViewModel" to "rien : une reconnexion seulement",
            "TalkieWakeService" to "rien : un réveil de talkie seulement",
            "TranslationRequestModule" to "rien sans demande en attente",
        )

        const val ME = "me"
        const val SETTLING_ROUNDS = 20
        const val DATABASE_TIMEOUT_SECONDS = 30L

        const val WITHOUT_LINK = 8
        const val WITH_CLOSE_FRIEND = WITHOUT_LINK + 1
    }
}
