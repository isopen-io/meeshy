package me.meeshy.app.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalSavedStateRegistryOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController

/**
 * Un écran racine tenu VIVANT sous le `NavHost` (#22566) : la liste des conversations. Sur iOS, la pile de navigation
 * garde la liste ; dans un `NavHost`, la destination quittée sort de la composition, et le retour d'une conversation
 * recomposait la liste entière — ~1 s par image sur le Galaxy S8. Ici la liste se compose UNE fois, sous le `NavHost`,
 * et sa destination ne fait que la DESSINER ([KeptAliveSlot]) : les transitions de pile, le retour interactif et
 * le fondu s'appliquent tels quels, et au retour seules les parties dont l'état a changé se recomposent.
 *
 * Couverte par un écran empilé, la liste n'est ni posée ni lisible : aucun toucher, aucun dessin, rien pour TalkBack.
 * Son entrée la porte (ViewModels, cycle de vie, état sauvegardé) : arrêtée sous l'écran empilé, ses collectes
 * se suspendent ; dépilée, la composition meurt avec elle.
 */
@Stable
internal class KeptAliveScreen(val route: String) {
    internal var layer: GraphicsLayer? by mutableStateOf(null)
    private var slots by mutableIntStateOf(0)

    /** Vrai quand une destination dessine la couche : l'hôte ne la dessine alors pas lui-même. */
    internal val mirrored: Boolean get() = slots > 0

    internal fun attach() {
        slots += 1
    }

    internal fun detach() {
        slots -= 1
    }
}

internal val LocalKeptAliveScreen = staticCompositionLocalOf<KeptAliveScreen?> { null }

internal object KeptAlive {
    /** L'entrée tenue vivante : la DERNIÈRE de sa route dans la pile (`id` à `route`). */
    fun entryIdOf(backStack: List<Pair<String, String?>>, route: String): String? =
        backStack.lastOrNull { it.second == route }?.first

    fun entryIdOf(backStack: List<NavBackStackEntry>, screen: KeptAliveScreen): String? =
        entryIdOf(backStack.map { it.id to it.destination.route }, screen.route)
}

/** La composition tenue vivante, posée sous le `NavHost`. */
@Composable
internal fun KeptAliveHost(
    screen: KeptAliveScreen,
    navController: NavHostController,
    content: @Composable (NavBackStackEntry) -> Unit,
) {
    val backStack by navController.currentBackStack.collectAsState()
    val visible by navController.visibleEntries.collectAsState()
    val layer = rememberGraphicsLayer()
    SideEffect { screen.layer = layer }
    val entry = KeptAlive.entryIdOf(backStack, screen)?.let { id -> backStack.last { it.id == id } }
    if (entry != null) {
        key(entry.id) {
            KeptAliveComposition(screen, layer, entry, shown = visible.any { it.id == entry.id }, content)
        }
    }
}

@Composable
private fun KeptAliveComposition(
    screen: KeptAliveScreen,
    layer: GraphicsLayer,
    entry: NavBackStackEntry,
    shown: Boolean,
    content: @Composable (NavBackStackEntry) -> Unit,
) {
    val holder = rememberSaveableStateHolder()
    Box(
        Modifier
            .fillMaxSize()
            .placedOnlyWhen(shown)
            .then(if (shown) Modifier else Modifier.clearAndSetSemantics {})
            .drawWithContent {
                layer.record { this@drawWithContent.drawContent() }
                if (!screen.mirrored) drawLayer(layer)
            },
    ) {
        CompositionLocalProvider(
            LocalViewModelStoreOwner provides entry,
            LocalLifecycleOwner provides entry,
            LocalSavedStateRegistryOwner provides entry,
        ) {
            holder.SaveableStateProvider(entry.id) { content(entry) }
        }
    }
}

/**
 * La destination de l'écran tenu vivant : elle dessine la couche de l'hôte, donc suit les transitions du `NavHost`.
 * Sans hôte, ou pour une autre entrée de la même route, elle compose [content] elle-même, comme avant. Dépilée, elle
 * dessine la dernière image de la liste pendant sa sortie au lieu de la recomposer.
 */
@Composable
internal fun KeptAliveSlot(
    entry: NavBackStackEntry,
    navController: NavHostController,
    content: @Composable () -> Unit,
) {
    val screen = LocalKeptAliveScreen.current
    val backStack by navController.currentBackStack.collectAsState()
    val keptId = screen?.let { KeptAlive.entryIdOf(backStack, it) }
    if (screen == null || (keptId != null && keptId != entry.id)) {
        content()
        return
    }
    DisposableEffect(screen) {
        screen.attach()
        onDispose { screen.detach() }
    }
    Box(Modifier.fillMaxSize().drawBehind { screen.layer?.let { drawLayer(it) } })
}

private fun Modifier.placedOnlyWhen(shown: Boolean): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height) {
        if (shown) placeable.place(0, 0)
    }
}

/** L'écran de [route] tenu vivant SOUS [content] (le `NavHost`), qui le dessine par [KeptAliveSlot]. */
@Composable
internal fun KeptAliveLayer(
    route: String,
    navController: NavHostController,
    kept: @Composable (NavBackStackEntry) -> Unit,
    content: @Composable () -> Unit,
) {
    val screen = remember(route) { KeptAliveScreen(route) }
    CompositionLocalProvider(LocalKeptAliveScreen provides screen) {
        Box(Modifier.fillMaxSize()) {
            KeptAliveHost(screen, navController, kept)
            content()
        }
    }
}
