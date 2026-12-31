package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import java.time.ZoneId
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelPickEvent
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val MADE_UP = "3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0"
private const val ADDED = 1_786_009_200_000L

/** #26578 — un nom qu'une app a fabriqué ne se montre nulle part dans le Kernel ; le nom d'une personne, partout. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelShownNamesTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val instant = KernelKeepStamp.format(ADDED, ZoneId.systemDefault())
    private val film = entry("film", KernelCategory.VIDEO, "compressed_$MADE_UP.mp4", "video/mp4")
    private val report = entry("report", KernelCategory.DOCUMENT, "$MADE_UP.pdf", "application/pdf")
    private val contract = entry("contract", KernelCategory.DOCUMENT, "contrat-$MADE_UP.pdf", "application/pdf")

    @After
    fun tearDown() = appScope.cancel()

    private fun entry(id: String, category: KernelCategory, name: String, mimeType: String): KernelEntry =
        thumbnailEntry(id, category, thumbnail = null).let { it.copy(manifest = it.manifest.copy(name = name, mimeType = mimeType, addedAtEpochMillis = ADDED)) }

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun tiles(name: String) = compose.onAllNodes(hasContentDescription(name) and hasClickAction())

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun home(vararg entries: KernelEntry) {
        val facts = KernelHomeFacts(
            library = thumbnailLibrary(*entries), readable = KernelCategory.entries.toSet(), recentFolders = listOf(KernelCategory.VIDEO),
            decodeKey = "", folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1), isWorking = false,
        )
        val actions = KernelHomeActions(
            decodeEverything = {}, read = { _, _ -> null }, unlockCategory = { _, _ -> null }, delete = {},
            categoryEntered = {}, categoryLeft = {}, openSettings = {}, exit = {},
        )
        show { KernelHome(facts, remember { KernelThumbnails() }, actions) }
    }

    @Test
    fun `a tile and the viewer it opens say the kind and the instant`() {
        home(film)

        tiles("Video $instant.mp4").onFirst().performClick()

        settle { shows("Video $instant.mp4") }
    }

    @Test
    fun `the list says the kind and the instant, and keeps what a person wrote`() {
        home(report, contract)
        tiles("Documents").onFirst().performScrollTo().performClick()

        settle { shows("Document $instant.pdf") }
        assertThat(shows("contrat-$MADE_UP.pdf")).isTrue()
    }

    @Test
    fun `the search looks into the names that are shown`() {
        val names = KernelNames(listOf(film, contract), KernelShownNames(PlainLabels))

        assertThat(names.found(names.listed, ComposerPanelQuery("photo 2026"))).containsExactly(film)
        assertThat(names.found(names.listed, ComposerPanelQuery("compressed"))).isEmpty()
        assertThat(names.found(names.listed, ComposerPanelQuery("contrat"))).containsExactly(contract)
    }

    @Test
    fun `sending from the panel names the copy as the Kernel shows it`() {
        val kernel = KernelViewModel(HostGateway(), HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        val sent = CopyOnWriteArrayList<KernelPickEvent>()
        show { KernelPanelPage(current = true, accent = Color.Red, onLeave = {}, onPick = { sent += it }, onCreatePassword = {}, viewModel = kernel) }
        settle { kernel.host.value is KernelHost.Ready }
        val vault = (kernel.host.value as KernelHost.Ready).vault
        assertThat(runBlocking { vault.create(KEEP_CODE) }).isEqualTo(KernelCreateOutcome.CREATED)
        settle { vault.state.value.phase == KernelPhase.Open && shows("Leave") }
        runBlocking {
            vault.library.loadEntries(KernelCategory.IMAGE)
            vault.library.add(KernelIncoming(KernelPlainSource.of(byteArrayOf(1)), "$MADE_UP.png", "image/png", KernelCategory.IMAGE), relists = false)
        }
        val kept = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single().manifest
        val shown = "Photo ${KernelKeepStamp.format(kept.addedAtEpochMillis, ZoneId.systemDefault())}.png"
        settle { tiles(shown).fetchSemanticsNodes().isNotEmpty() }

        tiles(shown).onFirst().performTouchInput { longClick() }
        settle { shows("Send (1)") }
        compose.onNodeWithText("Send (1)").performClick()

        settle { sent.isNotEmpty() }
        assertThat((sent.first() as KernelPickEvent.Started).name).isEqualTo(shown)
    }

    @Test
    fun `a file of a kept message without a chosen name says what it is`() {
        fun file(name: String) = KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 1, "application/pdf", name = name)
        val kept = KernelKeptMessage(
            keptAt = "2026-12-18T10:00:00.000Z", sentAt = "2026-12-18T10:00:00.000Z", messageType = "file", author = KernelKeptAuthor("Awa"),
            ref = KernelKeptOrigin("c1", "m1", wasE2EE = false), pieces = listOf(file("$MADE_UP.pdf"), file("contrat.pdf")),
        )

        show { Column { KernelKeptPieces(kept, listOf("en"), read = { _, _ -> KernelKeptBytes.Failed }, onOpen = {}) } }

        assertThat(shows("File")).isTrue()
        assertThat(shows("contrat.pdf")).isTrue()
        assertThat(shows("$MADE_UP.pdf")).isFalse()
    }

    @Test
    fun `the viewer of a kept piece never says a made up name`() {
        val clip = KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 1, "video/mp4", name = "compressed_$MADE_UP.mp4")

        show { KernelViewer("k1", clip, read = { _, _ -> KernelKeptBytes.TooHeavy }, onClose = {}) }

        settle { shows("Video") }
        assertThat(shows("compressed_$MADE_UP.mp4")).isFalse()
    }

    @Test
    fun `a manifest says its own instant, never the one of now`() {
        val asked = CopyOnWriteArrayList<Long>()
        val names = KernelShownNames(object : KernelKeepLabels by PlainLabels {
            override fun stamp(epochMs: Long): String = "ajouté".also { asked += epochMs }
        })

        assertThat(names.of(KernelManifest(name = "$MADE_UP.png", mimeType = "image/png", plainSize = 1, addedAtEpochMillis = ADDED))).isEqualTo("Photo ajouté.png")
        assertThat(asked).containsExactly(ADDED)
    }
}
