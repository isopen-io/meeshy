package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelStateEvent
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Test

/**
 * Relecture de la PR #24615 (#24445) : entre l'appui et la feuille, la garde DIT qu'elle prépare ; une coupure réseau se
 * distingue d'un fichier absent et se réessaie ; une feuille demandée sans personne pour la présenter n'est pas perdue.
 */
class KernelKeepPreparingTest {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val server = MockWebServer()

    @After
    fun tearDown() {
        appScope.cancel()
        server.shutdown()
    }

    private fun bytes(size: Int) = ByteArray(size) { (it % 251).toByte() }

    private suspend fun available(parts: KeepParts): Boolean =
        withTimeoutOrNull(2_000) { parts.coordinator.isAvailable.first { it } } ?: false

    private suspend fun preparingEnds(parts: KeepParts) {
        withTimeout(2_000) { parts.coordinator.isPreparing.first { !it } }
    }

    @Test
    fun `the keep says it is preparing from the tap until its read ends, then asks for the sheet`() = runBlocking {
        val fetcher = GatedFetcher(KernelKeepFetch.Read(bytes(8)))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))

        assertThat(parts.coordinator.isPreparing.value).isTrue()
        assertThat(parts.navigator.navigation.value).isNull()
        fetcher.gate.complete(Unit)
        preparingEnds(parts)
        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
    }

    @Test
    fun `a refused read ends the preparing too, and says why`() = runBlocking {
        val fetcher = GatedFetcher(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/huge.mp4", name = "Vacances.mp4")))

        assertThat(parts.coordinator.isPreparing.value).isTrue()
        fetcher.gate.complete(Unit)
        preparingEnds(parts)
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.TOO_LARGE)
        assertThat(parts.announcer.refusedNames).containsExactly("Vacances.mp4")
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `what another app shares opens the sheet on its files then its text, and outlives the copies`() = runBlocking {
        val photo = File.createTempFile("shared", ".jpg").apply { writeBytes(bytes(8)) }
        val parts = KeepParts(HostGateway(), appScope)
        assertThat(available(parts)).isTrue()

        val started = parts.coordinator.keepShared(
            listOf(KernelSharedFile("plage.jpg", "image/jpeg", photo.length(), open = photo::inputStream)),
            text = "https://www.meeshy.me/blog\nà lire",
        )
        assertThat(started).isTrue()
        preparingEnds(parts)
        photo.delete()

        val items = checkNotNull(parts.coordinator.take()).items
        assertThat(items.map { it.name }).containsExactly("plage.jpg", "meeshy.me blog.txt").inOrder()
        assertThat(items.map { it.category }).containsExactly(KernelCategory.IMAGE, KernelCategory.DOCUMENT).inOrder()
        assertThat(checkNotNull(items.last().source).read(0, items.last().size.toInt()).decodeToString()).isEqualTo("https://www.meeshy.me/blog\nà lire")
        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
    }

    @Test
    fun `a shared copy that is gone says so and opens nothing, and an empty share does not start`() = runBlocking {
        val parts = KeepParts(HostGateway(), appScope)
        assertThat(available(parts)).isTrue()

        assertThat(parts.coordinator.keepShared(emptyList(), "  ")).isFalse()
        assertThat(parts.coordinator.keepShared(listOf(KernelSharedFile("a.pdf", "application/pdf", 8) { File("/nowhere/a.pdf").inputStream() }), null)).isTrue()
        preparingEnds(parts)

        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREADABLE)
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `a second tap while a keep is preparing starts no second read`() = runBlocking {
        val fetcher = GatedFetcher(KernelKeepFetch.Read(bytes(8)))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/b.jpg")))
        fetcher.gate.complete(Unit)
        preparingEnds(parts)

        assertThat(fetcher.reads.get()).isEqualTo(1)
    }

    @Test
    fun `without the verb nothing prepares`() {
        assertThat(KernelKeeping.Absent.isPreparing.value).isFalse()
        val parts = KeepParts(HostGateway(), appScope, account = FakeKeepAccount(null))

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))

        assertThat(parts.coordinator.isPreparing.value).isFalse()
    }

    @Test
    fun `an unreachable media offers to try again, on the same requests`() = runBlocking {
        val url = "https://cdn.meeshy.me/a.jpg"
        val fetcher = SequenceFetcher(listOf(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE), KernelKeepFetch.Read(bytes(8))))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(keepRequest(url)))
        withTimeout(2_000) { while (parts.announcer.refusals.isEmpty()) delay(10) }
        preparingEnds(parts)
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREACHABLE)

        parts.announcer.retries.single().invoke()

        assertThat(withTimeout(2_000) { parts.navigator.navigation.filterNotNull().first() }).isEqualTo(KernelKeepNavigation.SHEET)
        assertThat(fetcher.urls).containsExactly(url, url).inOrder()
    }

    @Test
    fun `a sheet asked while nobody presents it waits for the app to come back, then is presented once`() = runBlocking<Unit> {
        val parts = KeepParts(HostGateway(), appScope)

        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("late.jpg")), owner = "me"))

        assertThat(withTimeout(2_000) { parts.navigator.navigation.filterNotNull().first() }).isEqualTo(KernelKeepNavigation.SHEET)
        parts.navigator.presented(KernelKeepNavigation.SHEET)
        assertThat(parts.navigator.navigation.value).isNull()
        assertThat(parts.coordinator.take()?.items?.map { it.name }).containsExactly("late.jpg")
    }

    /**
     * Run 50413236329 : la PREMIÈRE lecture du compte — le même compte — jetait la feuille demandée avant elle ; seul un
     * compte qui CHANGE l'emporte.
     */
    @Test
    fun `the first reading of the same account keeps a sheet asked before it`() {
        val paused = StandardTestDispatcher()
        val scope = CoroutineScope(SupervisorJob() + paused)
        val parts = KeepParts(HostGateway(), scope)

        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("early.jpg")), owner = "me"))
        paused.scheduler.runCurrent()

        assertThat(parts.coordinator.take()?.items?.map { it.name }).containsExactly("early.jpg")
        scope.cancel()
    }

    @Test
    fun `a sheet asked for one account is dropped when another account comes`() {
        val paused = StandardTestDispatcher()
        val scope = CoroutineScope(SupervisorJob() + paused)
        val parts = KeepParts(HostGateway(), scope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("early.jpg")), owner = "me"))
        paused.scheduler.runCurrent()

        parts.account.state.value = "someone-else"
        paused.scheduler.runCurrent()

        assertThat(parts.coordinator.take()).isNull()
        scope.cancel()
    }

    @Test
    fun `presenting a destination already replaced does not swallow the new one`() {
        val navigator = KernelKeepNavigator()
        navigator.sheet()
        navigator.kernel()

        navigator.presented(KernelKeepNavigation.SHEET)

        assertThat(navigator.navigation.value).isEqualTo(KernelKeepNavigation.KERNEL)
    }

    @Test
    fun `a media the network drops is said unreachable, not missing`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START)) }

        val fetched = KernelKeepHttpFetcher().fetch(keepRequest(server.url("/a.jpg").toString()))

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))
    }

    /** Un serveur au compte-gouttes répond toujours avant son délai de lecture : seul le délai total l'arrête (#24653). */
    @Test
    fun `a media served drop by drop ends with the total time`() = runBlocking {
        server.enqueue(MockResponse().setBody(okio.Buffer().write(bytes(300))).throttleBody(1, 50, TimeUnit.MILLISECONDS))

        val fetched = withTimeout(5_000) { KernelKeepHttpFetcher(totalMs = 400).fetch(keepRequest(server.url("/a.jpg").toString())) }

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))
    }

    /** L'arrêt coupe la connexion, il ne vide pas le corps : fermer le flux d'un serveur lent attendait jadis sa dernière goutte. */
    @Test
    fun `a stopped reading never waits for the end of a slow body`() = runBlocking {
        repeat(20) {
            MockWebServer().use { slow ->
                slow.enqueue(MockResponse().setBody(okio.Buffer().write(bytes(300))).throttleBody(1, 50, TimeUnit.MILLISECONDS))
                val fetched = withTimeout(5_000) { KernelKeepHttpFetcher(totalMs = 200L + it).fetch(keepRequest(slow.url("/a.jpg").toString())) }
                assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))
            }
        }
    }

    @Test
    fun `the account leaving stops the reading, says nothing and frees the verb`() = runBlocking {
        val fetcher = GatedFetcher(KernelKeepFetch.Read(bytes(8)))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()
        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
        withTimeout(2_000) { while (fetcher.reads.get() == 0) delay(5) }

        parts.account.state.value = "elle"

        preparingEnds(parts)
        assertThat(fetcher.gate.isCompleted).isFalse()
        assertThat(parts.announcer.anything).isFalse()
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `a media the server says gone is said missing`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404))

        val fetched = KernelKeepHttpFetcher().fetch(keepRequest(server.url("/gone.jpg").toString()))

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE))
    }

    /** Une panne passagère n'est pas une disparition : elle se réessaie. Une réponse 408 se redemande une fois d'elle-même. */
    @Test
    fun `a server that fails for now is said unreachable, not missing`() = runBlocking {
        listOf(408, 429, 500, 503).forEach { code ->
            MockWebServer().use { failing ->
                repeat(2) { failing.enqueue(MockResponse().setResponseCode(code)) }

                val fetched = KernelKeepHttpFetcher().fetch(keepRequest(failing.url("/a.jpg").toString()))

                assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))
            }
        }
    }

    @Test
    fun `a media the server serves is read whole, in memory`() = runBlocking {
        server.enqueue(MockResponse().setBody(okio.Buffer().write(bytes(300))))

        val fetched = KernelKeepHttpFetcher().fetch(keepRequest(server.url("/a.jpg").toString()))

        val source = (fetched as KernelKeepFetch.Read).source
        assertThat(source.read(0, source.size.toInt())).isEqualTo(bytes(300))
    }

    private fun lent(onRelease: () -> Unit) =
        KernelKeepRequest(url = "content://me.meeshy.app.fileprovider/scene_exports/a.mp4", source = KernelKeepSource.PUBLICATION, release = onRelease)

    /** #22821 : « Réessayer » relisait un fichier de rendu que le refus venait d'effacer. */
    @Test
    fun `a lent file lives as long as its new try is offered, then is given back once`() = runBlocking {
        var released = 0
        val fetcher = SequenceFetcher(listOf(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE), KernelKeepFetch.Read(bytes(8))))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()
        parts.coordinator.keep(listOf(lent { released++ }))
        withTimeout(2_000) { while (parts.announcer.refusals.isEmpty()) delay(5) }
        preparingEnds(parts)
        assertThat(released).isEqualTo(0)

        parts.announcer.retries.single().invoke()
        withTimeout(2_000) { parts.navigator.navigation.filterNotNull().first() }
        preparingEnds(parts)
        parts.announcer.forgets.single().invoke()

        assertThat(fetcher.urls).hasSize(2)
        assertThat(released).isEqualTo(1)
    }

    /** Un média d'un autre se lit sans fin, et le nouvel essai d'un fichier prêté vient d'être demandé : il attend son tour. */
    private inner class WaitingRetry(stateEvents: KernelStateEvents = SilentStateEvents) {
        @Volatile var released = 0
        val gate = CompletableDeferred<Unit>()
        val urls = CopyOnWriteArrayList<String>()
        private val fetcher = object : KernelKeepFetching {
            override suspend fun fetch(request: KernelKeepRequest): KernelKeepFetch {
                urls += request.url
                if (request.url.startsWith("https")) gate.await()
                return if (urls.size == 1) KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE) else KernelKeepFetch.Read(bytes(8))
            }
        }
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher, stateEvents = stateEvents)

        suspend fun asked(): WaitingRetry = apply {
            assertThat(available(parts)).isTrue()
            parts.coordinator.keep(listOf(lent { released++ }))
            withTimeout(2_000) { while (parts.announcer.retries.isEmpty()) delay(5) }
            preparingEnds(parts)

            parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
            withTimeout(2_000) { while (urls.size < 2) delay(5) }
            parts.announcer.retries.single().invoke()
            assertThat(released).isEqualTo(0)
        }
    }

    /** Un appui sur « Réessayer » pendant qu'une autre garde lit ses médias : la reprise attend, elle ne se perd pas. */
    @Test
    fun `a new try asked while another keep prepares starts once that one ends`() = runBlocking<Unit> {
        val waiting = WaitingRetry().asked()

        waiting.gate.complete(Unit)
        withTimeout(2_000) { while (waiting.released == 0) delay(5) }

        assertThat(waiting.urls).hasSize(3)
        assertThat(waiting.parts.coordinator.take()?.items).hasSize(2)
        assertThat(waiting.released).isEqualTo(1)
    }

    @Test
    fun `a new try still waiting its turn is forgotten once the Kernel is locked or erased`() = runBlocking<Unit> {
        for (reason in listOf("locked", "destroyed")) {
            val flow = MutableSharedFlow<KernelStateEvent>()
            val waiting = WaitingRetry(object : KernelStateEvents { override val events = flow })
            withTimeout(2_000) { while (flow.subscriptionCount.value < 2) delay(5) }
            waiting.asked()

            flow.emit(KernelStateEvent(reason, origin = null))
            withTimeout(2_000) { while (waiting.released == 0) delay(5) }
            waiting.gate.complete(Unit)
            preparingEnds(waiting.parts)
            delay(50)

            assertThat(waiting.urls).hasSize(2)
            assertThat(waiting.released).isEqualTo(1)
        }
    }

    @Test
    fun `a new try nobody asks for, or an account that leaves, gives the lent file back`() = runBlocking {
        for (leaves in listOf(false, true)) {
            var released = 0
            val parts = KeepParts(HostGateway(), appScope, fetcher = SequenceFetcher(listOf(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE))))
            assertThat(available(parts)).isTrue()
            parts.coordinator.keep(listOf(lent { released++ }))
            withTimeout(2_000) { while (parts.announcer.forgets.isEmpty()) delay(5) }
            preparingEnds(parts)

            if (leaves) parts.account.state.value = "elle" else parts.announcer.forgets.single().invoke()

            withTimeout(2_000) { while (released == 0) delay(5) }
            parts.announcer.retries.single().invoke()
            assertThat(released).isEqualTo(1)
        }
    }

    @Test
    fun `a rendering asked by an account that left is given back, never kept by the next one`() = runBlocking {
        var released = 0
        val fetcher = SequenceFetcher(listOf(KernelKeepFetch.Read(bytes(8))))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()
        val rendered = parts.coordinator.gesture()

        parts.account.state.value = "elle"
        rendered(listOf(lent { released++ }))

        assertThat(released).isEqualTo(1)
        assertThat(fetcher.urls).isEmpty()
    }

    @Test
    fun `the work file a host lends is given back once read, kept or refused, and at once when nothing starts`() = runBlocking {
        for (answer in listOf(KernelKeepFetch.Read(bytes(8)), KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE))) {
            var released = 0
            val fetcher = GatedFetcher(answer)
            val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
            assertThat(available(parts)).isTrue()

            parts.coordinator.keep(listOf(lent { released++ }))
            assertThat(released).isEqualTo(0)
            var second = 0
            parts.coordinator.keep(listOf(lent { second++ }))
            assertThat(second).isEqualTo(1)

            fetcher.gate.complete(Unit)
            preparingEnds(parts)
            assertThat(released).isEqualTo(1)
        }
    }

    private fun rendered(permission: suspend () -> Boolean, onRelease: () -> Unit) = KernelKeepRequest(
        url = "content://me.meeshy.app.fileprovider/scene_exports/a.mp4", source = KernelKeepSource.PUBLICATION,
        release = onRelease, isStillPermitted = permission,
    ).from(null)

    /** #22821 : l'auteur a retiré sa permission pendant le rendu : rien ne se garde, le fichier s'efface. */
    @Test
    fun `a rendering whose permission is withdrawn is never kept`() = runBlocking {
        var released = 0
        val parts = KeepParts(HostGateway(), appScope, fetcher = SequenceFetcher(listOf(KernelKeepFetch.Read(bytes(8)))))
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(rendered({ false }) { released++ }))
        preparingEnds(parts)
        withTimeout(2_000) { while (released == 0) delay(5) }

        assertThat(parts.navigator.navigation.value).isNull()
        assertThat(parts.coordinator.take()).isNull()
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREADABLE)
        assertThat(released).isEqualTo(1)
    }

    /** Coupée du réseau, la relecture ne dit rien de l'auteur : rien ne s'ouvre, et le rendu attend le nouvel essai. */
    @Test
    fun `a rendering whose permission the network hides waits for a new try`() = runBlocking {
        var released = 0
        val parts = KeepParts(HostGateway(), appScope, fetcher = SequenceFetcher(listOf(KernelKeepFetch.Read(bytes(8)))))
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(rendered(permissionReadLater()) { released++ }))
        withTimeout(2_000) { while (parts.announcer.retries.isEmpty()) delay(5) }
        preparingEnds(parts)
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREACHABLE)
        assertThat(parts.navigator.navigation.value).isNull()
        assertThat(released).isEqualTo(0)

        parts.announcer.retries.single().invoke()

        assertThat(withTimeout(2_000) { parts.navigator.navigation.filterNotNull().first() }).isEqualTo(KernelKeepNavigation.SHEET)
    }

    @Test
    fun `a permission is read after the rendering, right before keeping it`() = runBlocking {
        val fetcher = GatedFetcher(KernelKeepFetch.Read(bytes(8)))
        val asked = AtomicInteger(0)
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(rendered({ asked.incrementAndGet() == 1 }) {}))
        withTimeout(2_000) { while (fetcher.reads.get() == 0) delay(5) }
        assertThat(asked.get()).isEqualTo(0)

        fetcher.gate.complete(Unit)
        preparingEnds(parts)
        assertThat(asked.get()).isEqualTo(1)
        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
    }
}
