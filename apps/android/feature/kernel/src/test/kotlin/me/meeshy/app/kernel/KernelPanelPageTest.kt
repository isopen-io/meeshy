package me.meeshy.app.kernel

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.composer.LocalComposerPanelPageSearch
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #24444 — le Kernel dans l'onglet du panneau d'ajout : il se verrouille dès qu'on en sort, et choisir n'y supprime rien. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelPanelPageTest {

    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val photo = thumbnailEntry("photo-1", KernelCategory.IMAGE)
    private val song = thumbnailEntry("song-1", KernelCategory.AUDIO, thumbnail = null)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun show(content: @Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun tile(name: String) = compose.onAllNodes(hasContentDescription(name) and hasClickAction()).onFirst()

    private fun open(viewModel: KernelViewModel): KernelVault {
        settle { viewModel.host.value is KernelHost.Ready }
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        assertThat(runBlocking { vault.create("246813") }).isEqualTo(KernelCreateOutcome.CREATED)
        settle { vault.state.value.phase == KernelPhase.Open && shows("Leave") }
        return vault
    }

    private fun viewModel(gateway: HostGateway) =
        KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())

    @Test
    fun `changing tab revokes the session and closes the vault`() {
        val gateway = HostGateway()
        val kernel = viewModel(gateway)
        var current by mutableStateOf(true)
        show { KernelPanelPage(current, Color.Red, onLeave = {}, onPick = {}, onCreatePassword = {}, viewModel = kernel) }
        val vault = open(kernel)

        current = false

        settle { gateway.revoked.isNotEmpty() }
        assertThat(gateway.revoked).containsExactly("s1")
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(shows("Leave")).isFalse()
    }

    @Test
    fun `leaving locks at once and gives the panel back`() {
        val gateway = HostGateway()
        val kernel = viewModel(gateway)
        val left = AtomicInteger(0)
        show { KernelPanelPage(current = true, accent = Color.Red, onLeave = { left.incrementAndGet() }, onPick = {}, onCreatePassword = {}, viewModel = kernel) }
        val vault = open(kernel)

        compose.onNodeWithText("Leave").performClick()

        settle { gateway.revoked.isNotEmpty() }
        assertThat(left.get()).isEqualTo(1)
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    private class Sent {
        val ids = mutableListOf<List<String>>()
        val decoded = mutableListOf<Map<String, ByteArray>>()
    }

    private fun picking(sent: Sent, search: ComposerPanelPageSearch? = null, read: ByteArray? = null) {
        val facts = KernelHomeFacts(
            library = thumbnailLibrary(photo, song),
            readable = KernelCategory.entries.toSet(),
            recentFolders = listOf(KernelCategory.IMAGE),
            decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1),
            isWorking = false,
        )
        val actions = KernelHomeActions(
            decodeEverything = {}, read = { _, _ -> read }, unlockCategory = { _, _ -> null }, delete = {},
            categoryEntered = {}, categoryLeft = {}, openSettings = {}, exit = {},
        )
        val pick = KernelPick(cap = 10) { entries, decoded ->
            sent.ids += entries.map { it.id }
            sent.decoded += decoded
        }
        show {
            CompositionLocalProvider(LocalComposerPanelPageSearch provides search) {
                KernelHome(facts, remember { KernelThumbnails() }, actions, pick)
            }
        }
    }

    @Test
    fun `touching shows the item, and sending from there reuses what was decrypted`() {
        val sent = Sent()
        val plain = requireNotNull(photo.manifest.thumbnail).copyOf()
        picking(sent, read = plain)

        tile("photo-1.png").performClick()
        settle { shows("Send") }
        settle { compose.onAllNodes(hasContentDescription("photo-1.png") and !hasClickAction()).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Send").performClick()

        settle { sent.ids.isNotEmpty() }
        assertThat(sent.ids).containsExactly(listOf("photo-1"))
        assertThat(sent.decoded.single()["photo-1"]).isEqualTo(photo.manifest.thumbnail)
        assertThat(shows("Send")).isFalse()
    }

    @Test
    fun `a long press selects several to send, and deletes nothing`() {
        val sent = Sent()
        picking(sent)

        tile("photo-1.png").performTouchInput { longClick() }
        settle { shows("Send (1)") }
        assertThat(shows("Delete")).isFalse()
        compose.onNodeWithText("Send (1)").performClick()

        settle { sent.ids.isNotEmpty() }
        assertThat(sent.ids).containsExactly(listOf("photo-1"))
        assertThat(shows("Leave")).isTrue()
    }

    @Test
    fun `searching everywhere finds an item of another folder by its name`() {
        val searchable = mutableListOf<Boolean>()
        val search = ComposerPanelPageSearch(
            text = { "SONG" }, isEverywhere = { true }, onWrite = {}, onEverywhere = {}, nothing = { _, _ -> },
            onSearchable = { searchable += it },
        )
        picking(Sent(), search)

        settle { shows("song-1.png") }
        assertThat(searchable).containsExactly(true)
        assertThat(compose.onAllNodes(hasContentDescription("photo-1.png")).fetchSemanticsNodes()).isEmpty()
    }
}
