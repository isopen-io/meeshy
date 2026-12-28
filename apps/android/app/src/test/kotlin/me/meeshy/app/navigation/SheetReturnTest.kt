package me.meeshy.app.navigation

import androidx.lifecycle.ViewModelStore
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.navArgument
import androidx.navigation.compose.ComposeNavigator
import androidx.navigation.compose.DialogNavigator
import androidx.navigation.compose.composable
import androidx.navigation.createGraph
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.robolectric.RuntimeEnvironment
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #13371 — une feuille qui ouvre un écran empilé revient au retour, comme sur iOS. */
@RunWith(RobolectricTestRunner::class)
class SheetReturnTest {

    private fun entry(id: String, sheet: Boolean = false, route: String = id, returns: Boolean = false) =
        StackEntry(id = id, isSheet = sheet, route = route, returnsOnPop = returns)

    private val home = entry("home")
    private val posts = entry("p1", sheet = true, route = "profile/u1/posts", returns = true)
    private val post = entry("d1")

    @Test
    fun `the sheet comes back when the screen it opened is popped`() {
        val memory = SheetReturnMemory()
        assertThat(memory.onStackChanged(listOf(home, posts), listOf(home, post))).isNull()
        assertThat(memory.onStackChanged(listOf(home, post), listOf(home))).isEqualTo("profile/u1/posts")
    }

    /** #26637 — une notification a ramené à la conversation : la feuille ouverte depuis elle ne revient pas la couvrir. */
    @Test
    fun `a conversation returned to by a notification keeps its message in sight`() {
        val memory = SheetReturnMemory()
        val kept = posts.copy(destinationId = 42)
        memory.decide(listOf(home, kept), listOf(home, post))

        val decision = memory.decide(listOf(home, post), listOf(home), reopens = false)

        assertThat(decision).isEqualTo(SheetReturnDecision(reopen = null, forget = listOf(42)))
    }

    @Test
    fun `a sheet simply closed does not come back`() {
        val memory = SheetReturnMemory()
        assertThat(memory.onStackChanged(listOf(home, posts), listOf(home))).isNull()
    }

    @Test
    fun `a sheet not declared as returning stays gone`() {
        val memory = SheetReturnMemory()
        val plain = entry("s1", sheet = true, route = "new-conversation")
        memory.onStackChanged(listOf(home, plain), listOf(home, post))
        assertThat(memory.onStackChanged(listOf(home, post), listOf(home))).isNull()
    }

    @Test
    fun `a screen replaced by another does not bring the sheet back`() {
        val memory = SheetReturnMemory()
        memory.onStackChanged(listOf(home, posts), listOf(home, post))
        val other = entry("o1")
        assertThat(memory.onStackChanged(listOf(home, post), listOf(home, other))).isNull()
        assertThat(memory.onStackChanged(listOf(home, other), listOf(home))).isNull()
    }

    @Test
    fun `a sheet reopened then closed by back does not come back again`() {
        val memory = SheetReturnMemory()
        memory.onStackChanged(listOf(home, posts), listOf(home, post))
        memory.onStackChanged(listOf(home, post), listOf(home))
        val reopened = entry("p2", sheet = true, route = "profile/u1/posts", returns = true)
        assertThat(memory.onStackChanged(listOf(home), listOf(home, reopened))).isNull()
        assertThat(memory.onStackChanged(listOf(home, reopened), listOf(home))).isNull()
    }

    @Test
    fun `a replaced screen frees the kept state of its sheet`() {
        val memory = SheetReturnMemory()
        val kept = posts.copy(destinationId = 42)
        memory.decide(listOf(home, kept), listOf(home, post))
        val decision = memory.decide(listOf(home, post), listOf(home, entry("o1")))
        assertThat(decision.reopen).isNull()
        assertThat(decision.forget).containsExactly(42)
    }

    private fun navigation(): NavHostController =
        NavHostController(RuntimeEnvironment.getApplication()).apply {
            navigatorProvider.addNavigator(ComposeNavigator())
            navigatorProvider.addNavigator(DialogNavigator())
            setViewModelStore(ViewModelStore())
            val self = this
            graph = createGraph(startDestination = "root") {
                composable("root") {}
                composable("detail") {}
                sheetComposable(Routes.DASHBOARD, self) { _, _ -> }
                sheetComposable(Routes.GLOBAL_SEARCH, self) { _, _ -> }
                sheetComposable(
                    route = Routes.USER_POSTS,
                    navController = self,
                    arguments = listOf(navArgument("userId") { type = NavType.StringType }),
                ) { _, _ -> }
            }
        }

    private fun NavHostController.followSheetReturns() =
        CoroutineScope(Dispatchers.Unconfined).launch { sheetReturns().collect { applySheetReturn(it) } }

    @Test
    fun `real navigation - sheet to screen and back shows the sheet again`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.DASHBOARD)
        nav.navigate("detail")
        assertThat(nav.currentDestination?.route).isEqualTo("detail")

        nav.popBackStack()

        assertThat(nav.currentDestination?.route).isEqualTo(Routes.DASHBOARD)
        nav.popBackStack()
        assertThat(nav.currentDestination?.route).isEqualTo("root")
        job.cancel()
    }

    @Test
    fun `real navigation - the sheet comes back in the same state`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.DASHBOARD)
        val before = nav.currentBackStackEntry!!
        before.savedStateHandle["scroll"] = 12

        nav.navigateKeepingSheet(before, "detail")
        assertThat(nav.currentDestination?.route).isEqualTo("detail")
        nav.popBackStack()

        val after = nav.currentBackStackEntry!!
        assertThat(after.destination.route).isEqualTo(Routes.DASHBOARD)
        assertThat(after.viewModelStore).isSameInstanceAs(before.viewModelStore)
        assertThat(after.savedStateHandle.get<Int>("scroll")).isEqualTo(12)
        job.cancel()
    }

    @Test
    fun `real navigation - a result opened from the global search comes back to the same results`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.GLOBAL_SEARCH)
        val search = nav.currentBackStackEntry!!
        search.savedStateHandle["query"] = "recette"

        nav.navigateKeepingSheet(search, "detail")
        nav.popBackStack()

        val back = nav.currentBackStackEntry!!
        assertThat(back.destination.route).isEqualTo(Routes.GLOBAL_SEARCH)
        assertThat(back.viewModelStore).isSameInstanceAs(search.viewModelStore)
        assertThat(back.savedStateHandle.get<String>("query")).isEqualTo("recette")
        job.cancel()
    }

    @Test
    fun `real navigation - a conversation opened from the global search closes it for good`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.GLOBAL_SEARCH)
        val search = nav.currentBackStackEntry!!

        nav.navigateClosingSheet(search, "detail")
        assertThat(nav.currentDestination?.route).isEqualTo("detail")
        nav.popBackStack()

        assertThat(nav.currentDestination?.route).isEqualTo("root")
        job.cancel()
    }

    @Test
    fun `real navigation - a result touched twice from the global search opens one screen`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.GLOBAL_SEARCH)
        val search = nav.currentBackStackEntry!!

        nav.navigateClosingSheet(search, "detail")
        nav.navigateClosingSheet(search, "detail")
        nav.popBackStack()

        assertThat(nav.currentDestination?.route).isEqualTo("root")
        job.cancel()
    }

    @Test
    fun `real navigation - a screen kept over a sheet is pushed once for a double touch`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.DASHBOARD)
        val dashboard = nav.currentBackStackEntry!!

        nav.navigateKeepingSheet(dashboard, "detail")
        nav.navigateKeepingSheet(dashboard, "detail")
        nav.popBackStack()

        assertThat(nav.currentDestination?.route).isEqualTo(Routes.DASHBOARD)
        job.cancel()
    }

    @Test
    fun `real navigation - a sheet with arguments comes back with the same arguments`() {
        val nav = navigation()
        val job = nav.followSheetReturns()
        nav.navigate(Routes.userPosts("u1"))
        nav.navigate("detail")
        nav.popBackStack()

        assertThat(nav.currentDestination?.route).isEqualTo(Routes.USER_POSTS)
        assertThat(nav.currentBackStackEntry?.arguments?.getString("userId")).isEqualTo("u1")
        job.cancel()
    }
}
