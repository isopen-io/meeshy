package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayInputStream
import java.io.InputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.vault.KernelStateEvent
import org.junit.After
import org.junit.Test

/**
 * « Ajouter au Kernel » de toute l'application (#24445) : le verbe n'existe que pour un compte inscrit, un client OPAQUE
 * et un Kernel servi ; les médias se lisent EN MÉMOIRE, bornés, tous ou aucun ; la feuille G6 ne s'empile pas.
 */
class KernelKeepFlowTest {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun bytes(size: Int) = ByteArray(size) { (it % 251).toByte() }

    /** Un flux qui refuse d'être lu : une taille annoncée trop grande ne doit pas en toucher le premier octet. */
    private object Untouchable : InputStream() {
        override fun read(): Int = throw AssertionError("lu alors que la taille annoncée suffisait à refuser")
    }

    private val tenBytes: (Long?) -> KernelKeepRefusal? = { size -> KernelKeepRefusal.TOO_LARGE.takeIf { size != null && size > 10 } }

    @Test
    fun `a size announced beyond what the keep holds in memory is refused before the first byte`() {
        val fetched = KernelKeepReader.read(Untouchable, declaredLength = 11, refusal = tenBytes)

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
    }

    @Test
    fun `an unannounced size is refused as soon as the stream goes past the bound`() {
        val fetched = KernelKeepReader.read(ByteArrayInputStream(bytes(11)), declaredLength = null, refusal = tenBytes)

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
    }

    @Test
    fun `a stream longer than its announce is still bounded`() {
        val fetched = KernelKeepReader.read(ByteArrayInputStream(bytes(11)), declaredLength = 4, refusal = tenBytes)

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
    }

    @Test
    fun `a media cut before its announced size is refused rather than kept in half`() {
        val fetched = KernelKeepReader.read(ByteArrayInputStream(bytes(6)), declaredLength = 9, refusal = tenBytes)

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE))
    }

    private val KernelKeepFetch.whole: ByteArray
        get() = (this as KernelKeepFetch.Read).source.let { it.read(0, it.size.toInt()) }

    @Test
    fun `what fits is read whole, announced or not`() {
        val announced = KernelKeepReader.read(ByteArrayInputStream(bytes(9)), declaredLength = 9, refusal = tenBytes)
        val unannounced = KernelKeepReader.read(ByteArrayInputStream(bytes(9)), declaredLength = null, refusal = tenBytes)

        assertThat(announced.whole).isEqualTo(bytes(9))
        assertThat(unannounced.whole).isEqualTo(bytes(9))
    }

    @Test
    fun `an unannounced size spanning several blocks is read whole, every range where it was`() {
        val size = 3 * 64 * 1024 + 17
        val fetched = KernelKeepReader.read(ByteArrayInputStream(bytes(size)), declaredLength = null, refusal = { null })
        val source = (fetched as KernelKeepFetch.Read).source

        assertThat(source.size).isEqualTo(size.toLong())
        assertThat(fetched.whole).isEqualTo(bytes(size))
        assertThat(source.read(64 * 1024 - 3, 9)).isEqualTo(bytes(size).copyOfRange(64 * 1024 - 3, 64 * 1024 + 6))
        assertThat(source.read(size.toLong(), 0)).isEmpty()
    }

    @Test
    fun `a stream longer than its announce, within the bound, keeps every byte in order`() {
        val fetched = KernelKeepReader.read(ByteArrayInputStream(bytes(9)), declaredLength = 4, refusal = tenBytes)

        assertThat(fetched.whole).isEqualTo(bytes(9))
    }

    @Test
    fun `the heap budget is a third of what the device still has free, never below nothing`() {
        assertThat(KernelKeepHeap.budget(max = 300, used = 0)).isEqualTo(100L)
        assertThat(KernelKeepHeap.budget(max = 300, used = 150)).isEqualTo(50L)
        assertThat(KernelKeepHeap.budget(max = 100, used = 200)).isEqualTo(0L)
    }

    @Test
    fun `a size announced beyond the heap budget is refused before any allocation, for the device, not for the Kernel`() {
        val fetched = KernelKeepReader.read(Untouchable, declaredLength = 1_000, refusal = KernelKeepHeap.refusal(budget = 999))

        assertThat(fetched).isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.DEVICE_MEMORY))
        assertThat(KernelKeepHeap.refusal(budget = 999)(999)).isNull()
    }

    @Test
    fun `a file the Kernel would hold but the heap cannot is never said too large for the Kernel`() {
        val eightyMebibytes = 80L * 1024 * 1024
        val budget = KernelKeepHeap.budget(max = 256L * 1024 * 1024, used = 60L * 1024 * 1024)

        assertThat(KernelKeepHeap.refusal(budget = budget)(eightyMebibytes)).isEqualTo(KernelKeepRefusal.DEVICE_MEMORY)
    }

    @Test
    fun `the Kernel bound still holds when the heap is vast`() {
        assertThat(KernelKeepHeap.refusal(budget = Long.MAX_VALUE)(100L * 1024 * 1024 + 1)).isEqualTo(KernelKeepRefusal.TOO_LARGE)
    }

    /** Un flux dont la lecture épuise le tas : la garde dit que l'appareil manque de mémoire au lieu de tuer le processus. */
    private object Exhausting : InputStream() {
        override fun read(): Int = throw OutOfMemoryError("tas épuisé")

        override fun read(b: ByteArray, off: Int, len: Int): Int = throw OutOfMemoryError("tas épuisé")
    }

    @Test
    fun `a read that exhausts the heap is said short of memory on the device, announced or not`() {
        assertThat(KernelKeepReader.read(Exhausting, declaredLength = 8, refusal = tenBytes))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.DEVICE_MEMORY))
        assertThat(KernelKeepReader.read(Exhausting, declaredLength = null, refusal = tenBytes))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.DEVICE_MEMORY))
    }

    @Test
    fun `the bound of the keep is a hundred megabytes, the size it can hold in memory`() {
        assertThat(KernelKeepReader.read(Untouchable, declaredLength = 100L * 1024 * 1024 + 1))
            .isEqualTo(KernelKeepFetch.Refused(KernelKeepRefusal.TOO_LARGE))
    }

    @Test
    fun `a batch is prepared whole, or not at all`() = runBlocking {
        val fetched = mutableListOf<String>()
        val outcome = KernelKeepPreparation.prepare(
            requests = listOf(keepRequest("https://a/1.jpg"), keepRequest("https://a/2.jpg"), keepRequest("https://a/3.jpg")),
            fetch = { request ->
                fetched += request.url
                if (request.url.endsWith("2.jpg")) KernelKeepFetch.Refused(KernelKeepRefusal.UNREADABLE) else KernelKeepFetch.Read(bytes(4))
            },
            build = { _, request, _ -> keptMedia(request.url.substringAfterLast('/')) },
        )

        assertThat(outcome).isEqualTo(KernelKeepPreparation.Outcome.Refused(KernelKeepRefusal.UNREADABLE))
        assertThat(fetched).containsExactly("https://a/1.jpg", "https://a/2.jpg").inOrder()
    }

    @Test
    fun `ten photos added together have ten names, in the chosen order`() = runBlocking {
        val outcome = KernelKeepPreparation.prepare(
            requests = (1..10).map { keepRequest("https://a/$it", mimeType = "image/jpeg") },
            fetch = { KernelKeepFetch.Read(bytes(4)) },
            build = { source, request, taken ->
                KernelKeepIncoming.of(source, request, stamp = "2026-12-23 16.20.00", untitled = { "Photo" }, taken = taken)
            },
        )

        assertThat((outcome as KernelKeepPreparation.Outcome.Ready).items.map { it.name }).containsExactlyElementsIn(
            listOf("Photo 2026-12-23 16.20.00.jpg") + (2..10).map { "Photo 2026-12-23 16.20.00 ($it).jpg" },
        ).inOrder()
    }

    private suspend fun available(parts: KeepParts, wait: Long = 2_000): Boolean =
        withTimeoutOrNull(wait) { parts.coordinator.isAvailable.first { it } } ?: false

    @Test
    fun `a registered account with the opaque client and a served Kernel is offered the verb`() = runBlocking {
        assertThat(available(KeepParts(HostGateway(), appScope))).isTrue()
    }

    @Test
    fun `a guest, a build without the opaque client and an unserved Kernel never see the verb`() = runBlocking {
        val unserved = HostGateway().apply { statusFailure = KernelServiceError.Unavailable }

        assertThat(available(KeepParts(HostGateway(), appScope, account = FakeKeepAccount(null)), wait = 300)).isFalse()
        assertThat(available(KeepParts(HostGateway(), appScope, clients = NoClient), wait = 300)).isFalse()
        assertThat(available(KeepParts(unserved, appScope), wait = 300)).isFalse()
    }

    @Test
    fun `keeping reads the media in memory, then presents the sheet with them, taken once`() = runBlocking {
        val fetcher = MapFetcher(
            mapOf(
                "https://cdn.meeshy.me/a.jpg" to KernelKeepFetch.Read(bytes(8)),
                "https://cdn.meeshy.me/b" to KernelKeepFetch.Read(bytes(8)),
            ),
        )
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()
        val sheet = async(start = CoroutineStart.UNDISPATCHED) { parts.navigator.navigation.filterNotNull().first() }

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg", name = "a.jpg"), keepRequest("https://cdn.meeshy.me/b", mimeType = "image/*")))

        assertThat(withTimeout(2_000) { sheet.await() }).isEqualTo(KernelKeepNavigation.SHEET)
        val batch = parts.coordinator.take()
        assertThat(batch?.items?.map { it.name }).containsExactly("a.jpg", "Photo 2026-12-18 09.41.07.jpg").inOrder()
        assertThat(batch?.items?.map { it.category }).containsExactly(KernelCategory.IMAGE, KernelCategory.IMAGE)
        assertThat(parts.coordinator.take()).isNull()
    }

    @Test
    fun `a media that cannot be read says so and opens nothing`() = runBlocking {
        val parts = KeepParts(HostGateway(), appScope)
        assertThat(available(parts)).isTrue()

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/gone.jpg")))

        withTimeout(2_000) { while (parts.announcer.refusals.isEmpty()) delay(10) }
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREADABLE)
        assertThat(parts.coordinator.take()).isNull()
    }

    /** #26578 : l'échec nomme le média comme la personne le connaît, ou ne le nomme pas. */
    @Test
    fun `a refusal never says a name an app made up`() = runBlocking {
        suspend fun refusedName(name: String): String? {
            val parts = KeepParts(HostGateway(), appScope)
            assertThat(available(parts)).isTrue()
            parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/gone.mp4", name = name)))
            withTimeout(2_000) { while (parts.announcer.refusals.isEmpty()) delay(10) }
            return parts.announcer.refusedNames.single()
        }

        assertThat(refusedName("compressed_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.mp4")).isNull()
        assertThat(refusedName("vacances.mp4")).isEqualTo("vacances.mp4")
    }

    @Test
    fun `without the verb nothing is read`() = runBlocking {
        val fetcher = MapFetcher(emptyMap())
        val parts = KeepParts(HostGateway(), appScope, account = FakeKeepAccount(null), fetcher = fetcher)

        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
        delay(50)

        assertThat(fetcher.reads.get()).isEqualTo(0)
        assertThat(parts.announcer.anything).isFalse()
    }

    @Test
    fun `a sheet already on screen does not stack a second one`() = runBlocking {
        val parts = KeepParts(HostGateway(), appScope)
        parts.coordinator.take()
        val sheet = async(start = CoroutineStart.UNDISPATCHED) { withTimeoutOrNull(200) { parts.navigator.navigation.filterNotNull().first() } }

        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("late.jpg")), owner = "me"))

        assertThat(sheet.await()).isNull()
    }

    @Test
    fun `a batch asked while a sheet is on screen waits for it to leave`() {
        val parts = KeepParts(HostGateway(), appScope)
        parts.coordinator.take()
        val late = keptMedia("late.jpg")
        val later = keptMedia("later.jpg")
        parts.coordinator.present(KernelKeepBatch(listOf(late), owner = "me"))
        parts.coordinator.present(KernelKeepBatch(listOf(later), owner = "me"))

        parts.coordinator.sheetClosed()

        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
        assertThat(parts.coordinator.take()?.items).containsExactly(late, later).inOrder()
    }

    @Test
    fun `a keep stopped before its sheet has left is asked again once it has`() {
        val parts = KeepParts(HostGateway(), appScope)
        val item = keptMedia("beach.jpg")
        parts.coordinator.present(KernelKeepBatch(listOf(item), owner = "me"))
        parts.navigator.presented(KernelKeepNavigation.SHEET)
        parts.coordinator.take()
        parts.coordinator.sheetHandedOff()
        parts.coordinator.resumer(listOf(item))

        parts.coordinator.sheetClosed()

        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
        assertThat(parts.coordinator.take()?.items).containsExactly(item)
    }

    @Test
    fun `a sheet that leaves with nothing waiting asks for no other`() {
        val parts = KeepParts(HostGateway(), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("one.jpg")), owner = "me"))
        parts.navigator.presented(KernelKeepNavigation.SHEET)
        parts.coordinator.take()

        parts.coordinator.sheetClosed()

        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `signing out forgets the batch waiting for its sheet`() = runBlocking {
        val parts = KeepParts(HostGateway(), appScope)
        assertThat(available(parts)).isTrue()
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("mine.jpg")), owner = "me"))

        parts.account.state.value = null

        withTimeout(2_000) { while (parts.coordinator.isAvailable.value) delay(10) }
        delay(100)
        assertThat(parts.coordinator.take()).isNull()
    }

    /** #26073 — une activité recréée peut prendre le lot avant que le changement de compte ne soit lu. */
    @Test
    fun `a batch is never given to another account, not even before the change is read`() {
        val paused = StandardTestDispatcher()
        val scope = CoroutineScope(SupervisorJob() + paused)
        val parts = KeepParts(HostGateway(), scope)
        val mine = keptMedia("mine.jpg")
        val late = keptMedia("late.jpg")
        parts.coordinator.present(KernelKeepBatch(listOf(mine), owner = "me"))

        parts.account.state.value = "someone-else"
        parts.coordinator.present(KernelKeepBatch(listOf(late), owner = "me"))

        assertThat(parts.coordinator.take()).isNull()
        assertThat(mine.isReleased).isTrue()
        assertThat(late.isReleased).isTrue()
        scope.cancel()
    }

    @Test
    fun `the Kernel locked or erased forgets the batch that waits, anything else keeps it`() = runBlocking {
        for ((reason, forgets) in listOf("locked" to true, "destroyed" to true, "category-code-changed" to false, "created" to false)) {
            val flow = MutableSharedFlow<KernelStateEvent>()
            val parts = KeepParts(HostGateway(), appScope, stateEvents = object : KernelStateEvents { override val events = flow })
            withTimeout(2_000) { while (flow.subscriptionCount.value < 2) delay(10) }
            val item = keptMedia("mine.jpg")
            parts.coordinator.present(KernelKeepBatch(listOf(item), owner = "me"))

            flow.emit(KernelStateEvent(reason, origin = null))
            if (forgets) withTimeout(2_000) { while (parts.announcer.withdrawals.get() == 0) delay(10) } else delay(100)

            assertThat(item.isReleased).isEqualTo(forgets)
            assertThat(parts.navigator.navigation.value).isEqualTo(if (forgets) null else KernelKeepNavigation.SHEET)
            assertThat(parts.coordinator.take() == null).isEqualTo(forgets)
        }
    }

    @Test
    fun `trying again after a refused read does nothing under another account`() = runBlocking {
        val fetcher = MapFetcher(mapOf("https://cdn.meeshy.me/a.jpg" to KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE)))
        val parts = KeepParts(HostGateway(), appScope, fetcher = fetcher)
        assertThat(available(parts)).isTrue()
        parts.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
        withTimeout(2_000) { while (parts.announcer.retries.isEmpty() || parts.coordinator.isPreparing.value) delay(10) }
        parts.account.state.value = "someone-else"
        delay(100)
        withTimeout(2_000) { while (!parts.coordinator.isAvailable.value) delay(10) }

        parts.announcer.retries.single().invoke()
        delay(100)

        assertThat(fetcher.reads.get()).isEqualTo(1)
    }
}
