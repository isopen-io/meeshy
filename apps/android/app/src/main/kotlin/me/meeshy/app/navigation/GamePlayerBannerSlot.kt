package me.meeshy.app.navigation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.app.game.banner.GamePlayerBannerBar
import me.meeshy.app.game.banner.GamePlayerBannerViewModel
import me.meeshy.app.game.banner.PLAYER_BANNER_TAG
import me.meeshy.app.navigation.graph.GameRoutes
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBannerOpening
import me.meeshy.sdk.model.game.GamePlayerBannerPlacement

/** Le temps du fondu simple qui remplace la sortie lente sous « Supprimer les animations » (iOS `reducedFade`). */
private const val REDUCED_FADE_MS: Int = 600

/**
 * Le bandeau du joueur a-t-il la place, maintenant ? (iOS `PlayerBannerPlacement.shows`) — un écran principal le porte
 * ([hosted]), ni la pastille d'appel ni le mini-lecteur n'occupent le haut ([free]), et son magasin le tient. La racine
 * le lit pour savoir si la destination dessous rend l'encart de la barre d'état.
 */
@Composable
internal fun rememberPlayerBannerShown(viewModel: GamePlayerBannerViewModel, hosted: Boolean, free: Boolean): Boolean {
    val wants by remember(viewModel) { viewModel.state.map { it.wantsToShow }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = viewModel.state.value.wantsToShow)
    return GamePlayerBannerPlacement.shows(hosted = hosted, free = free, hidden = false, lingering = wants)
}

/**
 * **Le bandeau du joueur, dans la colonne de la racine** (#18230, #21581) — l'emplacement que `PlayerBannerSlot` iOS
 * tient dans la pile du haut : sous la pastille d'appel et le mini-lecteur, qu'il laisse passer devant lui, et AU-DESSUS
 * de la destination, qu'il pousse au lieu de la couvrir.
 *
 * - Il arrive par le ressort des barres du haut ; à la fin de son ouverture il s'en va LENTEMENT en remontant
 *   ([GamePlayerBannerOpening.EXIT_MS]), par un fondu simple sous « Supprimer les animations ».
 * - La minuterie dort ce qui reste au bandeau, puis demande s'il est temps de partir ; elle repart à chaque ouverture ou
 *   rappel (`generation`).
 * - L'activité qui passe à l'arrière-plan et revient : une vraie absence rouvre le bandeau.
 * - Chaque pièce ouvre sa fiche (`GameRoutes.concept`) ; l'Offrande prête ouvre celle du Rêve qui la porte.
 */
@Composable
internal fun GamePlayerBannerSlot(visible: Boolean, viewModel: GamePlayerBannerViewModel, navController: NavHostController) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(viewModel, state.generation) {
        val remaining = viewModel.remainingMs()
        if (remaining > 0) delay(remaining)
        viewModel.closeIfDue()
    }
    ObserveAppPresence(viewModel)
    val shown = rememberLastBanner(state.banner)
    val reduceMotion = FeedOverlayTransition.reduceMotion
    AnimatedVisibility(
        visible = visible && state.banner != null,
        enter = playerBannerEnter(reduceMotion),
        exit = playerBannerExit(reduceMotion, endOfOpening = !state.lingering),
    ) {
        shown?.let { banner ->
            GamePlayerBannerBar(
                banner = banner,
                onSelect = { piece -> navController.navigateSingleTop(GameRoutes.concept(piece.concept)) },
                modifier = Modifier.statusBarsPadding().testTag(PLAYER_BANNER_TAG),
            )
        }
    }
}

/** Le dernier bandeau montré : il reste peint pendant sa sortie, même quand le magasin n'a plus rien à dire. */
@Composable
private fun rememberLastBanner(current: GamePlayerBanner?): GamePlayerBanner? {
    val last = remember { arrayOfNulls<GamePlayerBanner>(1) }
    if (current != null) last[0] = current
    return last[0]
}

/** L'activité passe à l'arrière-plan et revient : le magasin le sait, et rouvre le bandeau après une vraie absence. */
@Composable
private fun ObserveAppPresence(viewModel: GamePlayerBannerViewModel) {
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, viewModel) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> viewModel.appWentAway()
                Lifecycle.Event.ON_START -> viewModel.appCameBack()
                else -> Unit
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
}

private fun playerBannerEnter(reduceMotion: Boolean): EnterTransition =
    if (reduceMotion) fadeIn(tween(REDUCED_FADE_MS)) else slideInVertically { -it } + fadeIn()

/** La fin de l'ouverture s'en va lentement ; tout autre départ (un appel, un fil) garde le ressort court des barres. */
private fun playerBannerExit(reduceMotion: Boolean, endOfOpening: Boolean): ExitTransition = when {
    reduceMotion -> fadeOut(tween(REDUCED_FADE_MS))
    endOfOpening -> slideOutVertically(tween(GamePlayerBannerOpening.EXIT_MS.toInt())) { -it } + fadeOut(tween(GamePlayerBannerOpening.EXIT_MS.toInt()))
    else -> slideOutVertically { -it } + fadeOut()
}
