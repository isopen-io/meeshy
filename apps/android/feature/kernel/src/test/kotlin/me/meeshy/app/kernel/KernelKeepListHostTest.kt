package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Color
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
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
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.util.Locale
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
        const val ENGLISH = "values"
        const val ARABIC = "values-ar"
        const val PIECE_ONLY = "Only the attachment, not the message."
        val TWO_LARGE_LINES = 64.dp
        const val LEGIBLE = 4.5f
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

        override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?) =
            run { holdFinish?.await() }.let { target.unlockFinish(loginId, finishLoginRequest, session, position, recover) }.also { settled.incrementAndGet() }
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

    private lateinit var view: View

    private fun sheet(
        vararg items: KernelIncoming,
        fontScale: Float = 1f,
        frame: Modifier = Modifier,
        dark: Boolean = false,
        words: String = ENGLISH,
    ): KernelKeepViewModel {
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
            view = LocalView.current
            CompositionLocalProvider(
                LocalReduceMotion provides true,
                LocalDensity provides Density(density.density, density.fontScale * fontScale),
                LocalLayoutDirection provides if (words == ARABIC) LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) {
                MeeshyTheme(darkTheme = dark) {
                    Box(modifier = frame) { KernelKeepSheet(onClose = { closes.incrementAndGet() }, onCreatePassword = {}, viewModel = viewModel) }
                }
            }
        }
        settle { (viewModel.host.value as? KernelHost.Ready)?.vault?.state?.value?.phase is KernelPhase.Locked }
        settle { shows(said("kernel_pin_useAlphanumeric", words)) }
        return viewModel
    }

    /** Le texte de cette langue, ses trous remplis. */
    private fun said(name: String, words: String, vararg blanks: Any): String =
        String.format(Locale.ROOT, KernelWrittenWords.of("feature/kernel", words, name).single(), *blanks)

    /** Lus dans cet ordre, tous. */
    private fun assertReadInOrder(vararg said: String) {
        val order = readingOrder(compose.onRoot().fetchSemanticsNode())
        assertThat(order).containsAtLeastElementsIn(said).inOrder()
    }

    private fun tap(digits: String) = digits.forEach { compose.onNodeWithContentDescription(it.toString()).performClick() }

    private fun remove(name: String) = compose.onNodeWithContentDescription("Remove $name").performClick()

    private fun row(name: String, limit: String = "Filed in") = compose.onNodeWithContentDescription("$name. $limit", substring = true)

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
    fun `a screen reader hears what will be added, then the code`() {
        sheet(keptMedia("a.jpg"), keptMedia("b.jpg"))

        assertReadInOrder(
            "Add to Kernel", "2 media", "a.jpg. Filed in Images.", "Remove a.jpg", "b.jpg. Filed in Images.", "Remove b.jpg", "1", "0", "Alphanumeric code",
        )
    }

    @Test
    fun `in the dark, what will be added and the code stay readable`() {
        sheet(keptMedia("beach.jpg", source = KernelKeepSource.CONVERSATION), dark = true)

        listOf(row("beach.jpg", PIECE_ONLY), compose.onNodeWithContentDescription("1")).forEach { node ->
            val ink = compose.ink(view, node.fetchSemanticsNode().boundsInRoot)
            assertThat(ink.isDark).isTrue()
            assertThat(ink.contrast).isAtLeast(LEGIBLE)
        }
        assertReadInOrder("beach.jpg. $PIECE_ONLY Filed in Images.", "1")
    }

    @Test
    @Config(sdk = [34], qualifiers = "ar-w411dp-h891dp")
    fun `in arabic, the sheet speaks arabic, runs from the right and says what will be added first`() {
        sheet(keptMedia("beach.jpg", source = KernelKeepSource.CONVERSATION), words = ARABIC)
        val pieceOnly = said("kernel_kept_goes_pieceOnly", ARABIC)
        val filed = said("kernel_keep_filedIn", ARABIC, said("kernel_category_image", ARABIC))
        val line = "beach.jpg. $pieceOnly $filed"
        val remove = said("kernel_keep_line_removeNamed", ARABIC, "beach.jpg")

        assertReadInOrder(said("kernel_keep_action", ARABIC), line, remove, "1", said("kernel_pin_useAlphanumeric", ARABIC))
        val (shown, cross) = listOf(line, remove).map { compose.onNodeWithContentDescription(it).getUnclippedBoundsInRoot() }
        val keys = compose.onNodeWithText(said("kernel_pin_useAlphanumeric", ARABIC)).getUnclippedBoundsInRoot()
        assertThat(cross.right).isAtMost(shown.left)
        assertThat(cross.left).isAtLeast(0.dp)
        assertThat(shown.top).isAtLeast(keys.bottom)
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

    /** Un lien et un message prennent la place de la liste : ils se lisent eux aussi avant le code. */
    @Test
    fun `a kept link is heard before the code`() {
        val mark = KernelLinkMark.publication("0123456789abcdef01234567", "POST", "Awa", "Un matin")!!
        compose.setContent {
            MeeshyTheme {
                KernelKeepLayout(emptyList(), KernelKeptSubject.Link(mark, KernelKeptLink.Post(mark.id, mark.type)), vault = null, onPreview = {}, onRemove = {}) {
                    KernelPinPad(title = "Code", onSubmit = { _, _ -> })
                }
            }
        }

        val order = readingOrder(compose.onRoot().fetchSemanticsNode())
        assertThat(order.indexOfFirst { it.startsWith("Awa") }).isIn(0 until order.indexOf("Code"))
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
