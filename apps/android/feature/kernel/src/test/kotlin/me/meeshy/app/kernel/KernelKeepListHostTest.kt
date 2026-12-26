package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepIncoming
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #26100 — ce qu'on ajoute se lit sous le code, s'aperçoit d'un appui long et se retire d'une croix. Retirer ne touche ni
 * au code tapé ni à l'original ; le dernier retiré ferme la feuille sans rien garder et sans compter d'essai.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelKeepListHostTest {

    private companion object {
        const val PIECE_ONLY = "Only the attachment, not the message."
        val TWO_LARGE_LINES = 64.dp
    }

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** Compte les essais ouverts et ceux menés à leur terme ; [holdFinish] retient la vérification du code. */
    private class CountingGateway(inner: KernelServiceProviding) : KernelServiceProviding by inner {
        private val target = inner
        val started = AtomicInteger(0)
        val settled = AtomicInteger(0)
        @Volatile var holdFinish: CompletableDeferred<Unit>? = null

        override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?) =
            this.target.unlockStart(target, startLoginRequest, session).also { started.incrementAndGet() }

        override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?) =
            run { holdFinish?.await() }.let { target.unlockFinish(loginId, finishLoginRequest, session, position) }.also { settled.incrementAndGet() }
    }

    private val inner = KeepGateway()
    private val gateway = CountingGateway(inner)
    private val parts = KeepParts(gateway, appScope)
    private val closes = AtomicInteger(0)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun lists(name: String) = compose.onAllNodesWithContentDescription(name, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun sheet(vararg items: KernelIncoming, fontScale: Float = 1f, frame: Modifier = Modifier): KernelKeepViewModel {
        runBlocking {
            val setup = KernelVault(inner, HostOpaque(), appScope)
            setup.refresh()
            assertThat(setup.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
            setup.leave().join()
        }
        inner.inner.revoked.clear()
        parts.coordinator.present(KernelKeepBatch(items.toList(), owner = "me"))
        val viewModel = parts.viewModel()
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(density.density, density.fontScale * fontScale)) {
                MeeshyTheme {
                    Box(modifier = frame) { KernelKeepSheet(onClose = { closes.incrementAndGet() }, onCreatePassword = {}, viewModel = viewModel) }
                }
            }
        }
        settle { (viewModel.host.value as? KernelHost.Ready)?.vault?.state?.value?.phase is KernelPhase.Locked }
        settle { shows("Alphanumeric") }
        return viewModel
    }

    private fun tap(digits: String) = digits.forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }

    private fun remove(name: String) = compose.onNodeWithContentDescription("Remove $name").performClick()

    private fun row(name: String) = compose.onNodeWithContentDescription("$name. Filed in", substring = true)

    private fun picture(name: String): KernelIncoming {
        val bitmap = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        val png = ByteArrayOutputStream().use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out); out.toByteArray() }
        return KernelKeepIncoming.of(png, keepRequest("https://cdn.meeshy.me/$name", name, "image/png"), "stamp", { "Photo" })
    }

    @Test
    fun `the list sits right under the alphanumeric choice`() {
        sheet(keptMedia("beach.jpg"))

        val choice = compose.onNodeWithText("Alphanumeric", substring = true).getUnclippedBoundsInRoot()
        val first = row("beach.jpg").getUnclippedBoundsInRoot()

        assertThat(first.top).isAtLeast(choice.bottom)
        assertThat(first.top - choice.bottom).isLessThan(32.dp)
    }

    @Test
    fun `several media say how many, and each says its own folder`() {
        sheet(keptMedia("a.jpg"), keptMedia("b.mp4", mimeType = "video/mp4"))

        assertThat(shows("2 media")).isTrue()
        assertThat(lists("a.jpg. Filed in Images.")).isTrue()
        assertThat(lists("b.mp4. Filed in Videos.")).isTrue()
    }

    @Test
    fun `the piece of a message, kept without it, says so before the code, and another media says nothing`() {
        sheet(keptMedia("beach.jpg", source = KernelKeepSource.CONVERSATION), keptMedia("mine.jpg"))

        assertThat(lists("beach.jpg. $PIECE_ONLY Filed in Images.")).isTrue()
        assertThat(lists("mine.jpg. Filed in Images.")).isTrue()
    }

    @Test
    fun `what the screen reader says of a piece is written under its name, in full`() {
        sheet(keptMedia("a.jpg", source = KernelKeepSource.CONVERSATION), keptMedia("b.jpg"), fontScale = 2f, frame = Modifier.width(360.dp))

        val (piece, media) = listOf("a.jpg.", "b.jpg.").map { compose.onNodeWithContentDescription(it, substring = true).getUnclippedBoundsInRoot().height }
        assertThat(piece - media).isAtLeast(TWO_LARGE_LINES)
    }

    @Test
    fun `an item removed is not kept, the code typed so far stays`() {
        val viewModel = sheet(keptMedia("a.jpg"), keptMedia("b.jpg"))
        val kept = viewModel.items.value.last()
        tap(KEEP_CODE.take(2))

        remove("a.jpg")

        settle { !lists("a.jpg") }
        assertThat(closes.get()).isEqualTo(0)
        tap(KEEP_CODE.drop(2))
        settle { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single()).containsExactly(kept)
        assertThat(inner.created).containsExactly(kept.clientItemId)
        assertThat(gateway.started.get()).isEqualTo(1)
    }

    @Test
    fun `the last item removed closes the sheet once, keeps nothing and counts no attempt`() {
        sheet(keptMedia("a.jpg"), keptMedia("b.jpg"))
        tap(KEEP_CODE.dropLast(1))

        remove("a.jpg")
        settle { !lists("a.jpg") }
        remove("b.jpg")

        settle { closes.get() > 0 }
        compose.waitForIdle()
        assertThat(closes.get()).isEqualTo(1)
        assertThat(gateway.started.get()).isEqualTo(0)
        assertThat(inner.created).isEmpty()
        assertThat(parts.announcer.anything).isFalse()
    }

    @Test
    fun `the last item removed while the code is checked keeps nothing and leaves no attempt pending`() {
        val hold = CompletableDeferred<Unit>()
        gateway.holdFinish = hold
        val viewModel = sheet(keptMedia("beach.jpg"))
        tap(KEEP_CODE)
        settle { gateway.started.get() == 1 }

        remove("beach.jpg")
        settle { closes.get() == 1 }
        hold.complete(Unit)

        settle { gateway.settled.get() == 1 }
        settle { inner.inner.revoked.isNotEmpty() }
        assertThat(viewModel.isHandedOff).isFalse()
        assertThat(inner.created).isEmpty()
        assertThat(closes.get()).isEqualTo(1)
    }

    /** L'hôte ferme en retirant la feuille de la composition : une vérification en cours va quand même à son terme. */
    @Test
    fun `leaving while the code is checked still settles the attempt`() {
        val hold = CompletableDeferred<Unit>()
        gateway.holdFinish = hold
        val viewModel = sheet(keptMedia("beach.jpg"))
        val caller = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        caller.launch { viewModel.unlock(KEEP_CODE, null) }
        settle { gateway.started.get() == 1 }

        viewModel.leave()
        caller.cancel()
        hold.complete(Unit)

        settle { gateway.settled.get() == 1 }
        assertThat(inner.created).isEmpty()
    }

    @Test
    fun `a long press shows the picture without the network, and the code stays`() {
        sheet(picture("beach.png"))
        tap(KEEP_CODE.take(2))

        row("beach.png").performTouchInput { longClick() }

        settle { compose.onAllNodesWithContentDescription("beach.png").fetchSemanticsNodes().isNotEmpty() }
        assertThat((parts.fetcher as MapFetcher).reads.get()).isEqualTo(0)
        compose.onAllNodesWithContentDescription("Close").onFirst().performClick()
        settle { lists("beach.png. Filed in") }
        assertThat(closes.get()).isEqualTo(0)
        tap(KEEP_CODE.drop(2))
        settle { closes.get() == 1 }
    }

    @Test
    fun `a file without a preview says so, without copying its bytes`() {
        val reads = AtomicInteger()
        val source = object : KernelPlainSource {
            override val size = 32L
            override fun read(offset: Long, length: Int) = ByteArray(length).also { reads.incrementAndGet() }
        }
        sheet(KernelIncoming(source, "notes.zip", "application/zip", KernelCategory.DOCUMENT))

        row("notes.zip").performTouchInput { longClick() }

        settle { shows("Preview unavailable for this file type") }
        assertThat(reads.get()).isEqualTo(0)
    }

    @Test
    fun `the row offers its preview and its removal to a screen reader, and the cross is easy to touch`() {
        sheet(keptMedia("a.jpg"), keptMedia("b.jpg"))

        val actions = row("a.jpg").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertThat(actions.map { it.label }).containsExactly("Preview", "Remove").inOrder()
        compose.onNodeWithContentDescription("Remove a.jpg").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)

        compose.runOnUiThread { actions.last().action() }
        settle { !lists("a.jpg") }
        assertThat(lists("b.jpg")).isTrue()
    }

    @Test
    @Config(sdk = [34], qualifiers = "en-w320dp-h568dp", fontScale = 2f)
    fun `on a small screen with large text, twenty media leave the first in sight and the code within reach`() {
        sheet(*Array(20) { keptMedia("photo-$it.jpg") })

        val screen = compose.onNodeWithTag(KERNEL_KEEP_LIST_TAG).getUnclippedBoundsInRoot()
        assertThat(screen.bottom).isAtMost(568.dp)
        assertThat(lists("photo-0.jpg")).isTrue()
        compose.onNodeWithContentDescription("1").performClick()
    }

    @Test
    fun `what a kept link leaves is read in full, however tall the code is`() {
        val mark = KernelLinkMark.publication("0123456789abcdef01234567", "POST", "Awa", "Un matin")!!
        val subject = KernelKeptSubject.Link(mark, KernelKeptLink.Post(mark.id, mark.type))
        compose.setContent {
            MeeshyTheme {
                Column {
                    Box(modifier = Modifier.weight(1f)) {
                        KernelKeepLayout(emptyList(), subject, vault = null, onPreview = {}, onRemove = {}) { Box(Modifier.fillMaxSize()) }
                    }
                    Box(modifier = Modifier.testTag("alone")) { KernelKeepLink(mark) }
                }
            }
        }

        val natural = compose.onNodeWithTag("alone").getUnclippedBoundsInRoot().height
        val shown = compose.onAllNodesWithContentDescription("Awa", substring = true).onFirst().getUnclippedBoundsInRoot().height
        assertThat(shown).isEqualTo(natural)
    }
}
