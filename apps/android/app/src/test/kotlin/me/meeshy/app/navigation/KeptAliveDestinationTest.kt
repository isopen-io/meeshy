package me.meeshy.app.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22566 — la liste des conversations est tenue vivante sous le `NavHost` : revenir d'un écran empilé ne la compose
 * plus à neuf, elle n'est ni affichée ni lisible tant qu'un écran la couvre, et elle meurt avec son entrée.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KeptAliveDestinationTest {

    @get:Rule val compose = createComposeRule()

    private class Probe {
        var compositions = 0
        var disposals = 0
        var owner: ViewModelStoreOwner? = null
    }

    class ListScopedViewModel : ViewModel()

    private lateinit var nav: NavHostController

    @Composable
    private fun ListContent(probe: Probe) {
        remember { probe.compositions++ }
        DisposableEffect(Unit) { onDispose { probe.disposals++ } }
        probe.owner = LocalViewModelStoreOwner.current
        viewModel<ListScopedViewModel>()
        Text(LIST_TEXT)
    }

    private fun setUp(probe: Probe, kept: Boolean = true) {
        compose.setContent {
            nav = rememberNavController()
            val screen = remember { KeptAliveScreen(LIST) }
            CompositionLocalProvider(LocalKeptAliveScreen provides screen.takeIf { kept }) {
                Box(Modifier.fillMaxSize()) {
                    if (kept) KeptAliveHost(screen, nav) { ListContent(probe) }
                    NavHost(navController = nav, startDestination = LIST) {
                        composable(LIST) { entry -> KeptAliveSlot(entry, nav) { ListContent(probe) } }
                        composable(CHAT) { Text(CHAT_TEXT) }
                        composable(OTHER_ROOT) { Text(OTHER_TEXT) }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun goToChatAndBack() {
        compose.runOnIdle { nav.navigate(CHAT) }
        compose.waitForIdle()
        compose.runOnIdle { nav.popBackStack() }
        compose.waitForIdle()
    }

    @Test
    fun returningFromAStackedScreen_keepsTheListComposition() {
        val probe = Probe()
        setUp(probe)

        goToChatAndBack()
        goToChatAndBack()

        assertThat(probe.compositions).isEqualTo(1)
        assertThat(probe.disposals).isEqualTo(0)
        compose.onNodeWithText(LIST_TEXT).assertExists()
    }

    @Test
    fun withoutTheHost_theListIsComposedAfreshOnEveryReturn() {
        val probe = Probe()
        setUp(probe, kept = false)

        goToChatAndBack()

        assertThat(probe.compositions).isEqualTo(2)
    }

    @Test
    fun aCoveredList_isNeitherShownNorReadable() {
        val probe = Probe()
        setUp(probe)

        compose.runOnIdle { nav.navigate(CHAT) }
        compose.waitForIdle()

        compose.onNodeWithText(CHAT_TEXT).assertExists()
        compose.onNodeWithText(LIST_TEXT).assertDoesNotExist()
        assertThat(probe.disposals).isEqualTo(0)
    }

    @Test
    fun theKeptList_isScopedToItsBackStackEntry() {
        val probe = Probe()
        setUp(probe)

        val listEntry = compose.runOnIdle { nav.getBackStackEntry(LIST) }

        assertThat(probe.owner).isSameInstanceAs(listEntry)
    }

    @Test
    fun poppingTheListEntry_disposesTheKeptComposition() {
        val probe = Probe()
        setUp(probe)

        compose.runOnIdle { nav.navigate(OTHER_ROOT) { popUpTo(LIST) { inclusive = true } } }
        compose.waitForIdle()

        assertThat(probe.disposals).isEqualTo(1)
        assertThat(probe.compositions).isEqualTo(1)
        compose.onNodeWithText(OTHER_TEXT).assertExists()
    }

    @Test
    fun keptEntry_isTheLastOneOfItsRoute() {
        val ids = listOf("graph" to null, "a" to LIST, "b" to CHAT, "c" to LIST)

        assertThat(KeptAlive.entryIdOf(ids, LIST)).isEqualTo("c")
        assertThat(KeptAlive.entryIdOf(ids, "absent")).isNull()
    }

    private companion object {
        const val LIST = "list"
        const val CHAT = "chat"
        const val OTHER_ROOT = "other"
        const val LIST_TEXT = "la liste"
        const val CHAT_TEXT = "le fil"
        const val OTHER_TEXT = "ailleurs"
    }
}
