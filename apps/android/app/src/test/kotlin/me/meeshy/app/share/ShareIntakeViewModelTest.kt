package me.meeshy.app.share

import android.content.Intent
import android.net.Uri
import androidx.lifecycle.viewModelScope
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import me.meeshy.app.composer.inbound.ComposerSeedStore
import me.meeshy.app.composer.inbound.InboundShareIntake
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.model.share.ShareShortfall
import me.meeshy.sdk.session.InMemoryAnonymousSessionStore
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** #26812 — un partage entrant se montre dès l'intent lu ; chaque pièce se copie ensuite, à côté des autres. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class ShareIntakeViewModelTest {
    @get:Rule val folder = TemporaryFolder()
    private val context = ApplicationProvider.getApplicationContext<android.app.Application>()
    private val opened = mutableListOf<ShareIntakeViewModel>()
    private val copies: List<String> get() = MediaIntake.directory(context.cacheDir).list().orEmpty().toList()

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    /** Le travail d'un écran finit avant que le fil principal soit rendu au test suivant. */
    @After
    fun tearDown() {
        runBlocking { withTimeout(PATIENCE_MILLIS) { opened.forEach { it.viewModelScope.coroutineContext.job.cancelAndJoin() } } }
        Dispatchers.resetMain()
    }

    private fun intake(signedIn: Boolean = true, hasAccount: Boolean = true): ShareIntakeViewModel {
        val auth = mockk<AuthRepository>()
        every { auth.isAuthenticated } returns signedIn
        every { auth.hasAccountSession } returns hasAccount
        val seeds = ComposerSeedStore(File(folder.root, "inbound").also { it.mkdirs() }, { 0L }, SecureRandom())
        return ShareIntakeViewModel(context, InboundShareIntake(context, seeds), auth, InMemoryAnonymousSessionStore()).also { opened += it }
    }

    private fun photo(name: String, stream: InputStream): Uri =
        Uri.parse("content://com.example.gallery/$name").also { shadowOf(context.contentResolver).registerInputStream(it, stream) }

    private fun small(): InputStream = ByteArrayInputStream(ByteArray(32) { 1 })

    private fun sharing(vararg streams: Uri): Intent =
        Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/jpeg").putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(*streams))

    private val ShareIntakeViewModel.ready: ShareIntakeUiState.Ready get() = state.value as ShareIntakeUiState.Ready

    private fun ShareIntakeViewModel.await(condition: (ShareIntakeUiState.Ready) -> Boolean): ShareIntakeUiState.Ready = runBlocking {
        withTimeout(PATIENCE_MILLIS) { state.first { it is ShareIntakeUiState.Ready && condition(it) } as ShareIntakeUiState.Ready }
    }

    private fun awaitTheEndOfTheCopies() = runBlocking { withTimeout(PATIENCE_MILLIS) { ShareStagingRegistry.copying.withLock { } } }

    /** Une app lente : sa première tranche passe, la suite attend [go] ; [size] octets en tout. */
    private class SlowStream(private val size: Long, private val go: CountDownLatch, private val onStart: () -> Unit = {}) : InputStream() {
        @Volatile var served = 0L
        val started = CountDownLatch(1)

        override fun read(): Int = error("lu par tranches")
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (served > 0L) {
                started.countDown()
                go.await(PATIENCE_MILLIS, TimeUnit.MILLISECONDS)
            } else {
                onStart()
            }
            if (served >= size) return -1
            val n = minOf(len.toLong(), size - served).toInt()
            served += n
            return n
        }
    }

    @Test
    fun `every piece has its tile while its copy is still running`() {
        val go = CountDownLatch(1)
        val first = photo("a.jpg", SlowStream(100, go))
        val second = photo("b.jpg", SlowStream(100, go))
        val vm = intake()

        vm.prepare(sharing(first, second))

        val shown = vm.await { it.pieces.size == 2 }
        assertThat(shown.pieces.map { it.source }).containsExactly(first, second).inOrder()
        assertThat(shown.pieces.map { it.file }).containsExactly(null, null)
        assertThat(shown.files).isNull()

        go.countDown()
        val files = vm.await { it.files != null }.files.orEmpty()
        assertThat(files.map { it.fileName }).containsExactly("a.jpg", "b.jpg").inOrder()
        assertThat(files.map { it.sizeBytes }).containsExactly(100L, 100L)
    }

    @Test
    fun `a piece that cannot be read leaves and is said, the others are ready`() {
        val broken = object : InputStream() {
            override fun read(): Int = throw IOException("révoqué")
            override fun read(b: ByteArray, off: Int, len: Int): Int = throw IOException("révoqué")
        }
        val vm = intake()

        vm.prepare(sharing(photo("a.jpg", small()), photo("b.jpg", broken), photo("c.jpg", small())))

        val ready = vm.await { it.failures.isNotEmpty() && it.files != null }
        assertThat(ready.pieces.map { it.key }).containsExactly("incoming:0", "incoming:2").inOrder()
        assertThat(ready.shortfalls).containsExactly(ShareShortfall.Unprepared)
    }

    @Test
    fun `removing a piece stops its copy, erases it and says nothing, while the others land`() {
        val go = CountDownLatch(1)
        val removed = SlowStream(40L * 1024L * 1024L, go)
        val vm = intake()
        vm.prepare(sharing(photo("a.jpg", removed), photo("b.jpg", small())))
        assertThat(removed.started.await(PATIENCE_MILLIS, TimeUnit.MILLISECONDS)).isTrue()

        vm.keepOnly(setOf("incoming:1"))
        go.countDown()
        awaitTheEndOfTheCopies()

        val ready = vm.await { it.files != null }
        assertThat(ready.files.orEmpty().map { it.fileName }).containsExactly("b.jpg")
        assertThat(ready.shortfalls).isEmpty()
        assertThat(removed.served).isLessThan(1024L * 1024L)
        assertThat(copies).hasSize(1)
    }

    @Test
    fun `closing the screen after a send keeps the sent copies, even while a removed piece is still being read`() {
        val go = CountDownLatch(1)
        val removed = SlowStream(40L * 1024L * 1024L, go)
        val vm = intake()
        vm.prepare(sharing(photo("a.jpg", removed), photo("b.jpg", small())))
        assertThat(removed.started.await(PATIENCE_MILLIS, TimeUnit.MILLISECONDS)).isTrue()
        vm.keepOnly(setOf("incoming:1"))
        vm.await { it.files?.size == 1 }

        vm.onSendAttempted()
        vm.viewModelScope.cancel()
        go.countDown()
        awaitTheEndOfTheCopies()

        assertThat(copies).hasSize(1)
    }

    @Test
    fun `a copy already made is erased when its piece is removed`() {
        val vm = intake()
        vm.prepare(sharing(photo("a.jpg", small()), photo("b.jpg", small())))
        vm.await { it.files != null }

        vm.keepOnly(setOf("incoming:0"))

        assertThat(vm.ready.files.orEmpty().map { it.fileName }).containsExactly("a.jpg")
        assertThat(copies).hasSize(1)
    }

    @Test
    fun `three pieces at most are copied at the same time`() {
        val go = CountDownLatch(1)
        val running = AtomicInteger()
        val threeStarted = CountDownLatch(3)
        val pieces = (0 until 6).map { rank ->
            photo("p$rank.jpg", SlowStream(100, go) { running.incrementAndGet(); threeStarted.countDown() })
        }
        val vm = intake()

        vm.prepare(sharing(*pieces.toTypedArray()))

        assertThat(threeStarted.await(PATIENCE_MILLIS, TimeUnit.MILLISECONDS)).isTrue()
        Thread.sleep(100)
        assertThat(running.get()).isEqualTo(3)
        go.countDown()
        assertThat(vm.await { it.files != null }.files).hasSize(6)
    }

    @Test
    fun `a guest whose link takes no photo sees it leave by name, and nothing of it stays on the device`() {
        val vm = intake(hasAccount = false)

        vm.prepare(sharing(photo("a.jpg", small())))

        val ready = vm.await { it.guestRefusals.isNotEmpty() }
        assertThat(ready.pieces).isEmpty()
        assertThat(ready.guestRefusals.single().fileName).isEqualTo("a.jpg")
        awaitTheEndOfTheCopies()
        assertThat(copies).isEmpty()
    }

    @Test
    fun `without a session no piece is read nor shown`() {
        val never = SlowStream(100, CountDownLatch(1))
        val vm = intake(signedIn = false)

        vm.prepare(sharing(photo("a.jpg", never)))

        val ready = vm.await { true }
        assertThat(ready.signedIn).isFalse()
        assertThat(ready.pieces).isEmpty()
        assertThat(never.served).isEqualTo(0L)
    }

    private companion object {
        const val PATIENCE_MILLIS = 10_000L
    }
}
