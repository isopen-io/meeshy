package me.meeshy.app.navigation

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.FastOutSlowInEasing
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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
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
import me.meeshy.sdk.model.game.GamePlayerBannerOpening
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBannerPlacement
import me.meeshy.sdk.model.game.GamePlayerBannerSheen
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.MeeshyAnimatedVisibility

/** Le temps du fondu simple qui remplace la sortie lente sous « Supprimer les animations » (iOS `reducedFade`). */
private const val REDUCED_FADE_MS: Int = 600

/** Le gain d'une Offrande ouverte sur place reste dit ce temps-là (iOS `PlayerBannerSlot.offeringRewardSeconds`). */
private const val OFFERING_REWARD_MS: Long = 4_000

/**
 * Le bandeau du joueur a-t-il la place, maintenant ? (iOS `PlayerBannerPlacement.shows`) — un écran principal le porte
 * ([hosted]), ni la pastille d'appel ni le mini-lecteur n'occupent le haut ([free]), et son magasin le tient. La racine
 * le lit pour savoir si la destination dessous rend l'encart de la barre d'état.
 */
@Composable
internal fun rememberPlayerBannerShown(
    hosted: Boolean,
    free: Boolean,
    viewModel: GamePlayerBannerViewModel = hiltViewModel(),
): Boolean {
    val wants by remember(viewModel) { viewModel.state.map { it.wantsToShow }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = viewModel.state.value.wantsToShow)
    return GamePlayerBannerPlacement.shows(hosted = hosted, free = free, hidden = false, lingering = wants)
}

/**
 * **Le bandeau du joueur, dans la colonne de la racine** (#18230, #21581) — l'emplacement que `PlayerBannerSlot` iOS
 * tient dans la pile du haut : sous la pastille d'appel et le mini-lecteur, qu'il laisse passer devant lui, et AU-DESSUS
 * de la destination, qu'il pousse au lieu de la couvrir. Son magasin est celui de l'activité (`hiltViewModel` hors du
 * `NavHost`) : changer d'onglet ou ouvrir un fil ne le recrée pas.
 *
 * - Il arrive par le ressort des barres du haut ; à la fin de son ouverture il s'en va LENTEMENT en remontant
 *   ([GamePlayerBannerOpening.EXIT_MS]), par un fondu simple sous « Supprimer les animations ».
 * - La minuterie dort ce qui reste au bandeau, puis demande s'il est temps de partir ; elle repart à chaque ouverture ou
 *   rappel (`generation`).
 * - L'activité qui passe à l'arrière-plan et revient : une vraie absence rouvre le bandeau.
 * - Chaque pièce ouvre sa fiche (`GameRoutes.concept`) ; l'Offrande prête s'ouvre SUR le bandeau (#21717, iOS
 *   `openOffering`) et son gain y reste dit quatre secondes, avec la vibration du succès.
 * - Un niveau franchi fait passer le reflet sur l'anneau ; la bannière de profil du joueur passe dessous (#21585).
 */
@Composable
internal fun GamePlayerBannerSlot(
    visible: Boolean,
    navController: NavHostController,
    viewModel: GamePlayerBannerViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(viewModel, state.generation) {
        val remaining = viewModel.remainingMs()
        if (remaining > 0) delay(remaining)
        viewModel.closeIfDue()
    }
    ObserveAppPresence(viewModel)
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(viewModel, state.offeringReward) {
        if (state.offeringReward == null) return@LaunchedEffect
        haptics.success()
        delay(OFFERING_REWARD_MS)
        viewModel.clearOfferingReward()
    }
    val reduceMotion = FeedOverlayTransition.reduceMotion
    val sheen = rememberLevelSheen(state.sheen, reduceMotion)
    MeeshyAnimatedVisibility(
        value = state.banner?.takeIf { visible },
        enter = playerBannerEnter(reduceMotion),
        exit = playerBannerExit(reduceMotion, endOfOpening = !state.lingering),
        label = "playerBanner",
    ) { banner ->
        GamePlayerBannerBar(
            banner = banner,
            onSelect = { piece ->
                haptics.light()
                if (piece == GamePlayerBanner.Piece.Offering) {
                    viewModel.openOffering()
                } else {
                    navController.navigateSingleTop(GameRoutes.concept(piece.concept))
                }
            },
            modifier = Modifier.statusBarsPadding().testTag(PLAYER_BANNER_TAG),
            offeringReward = state.offeringReward,
            sheen = sheen.value,
            backdrop = state.backdrop,
        )
    }
}

/**
 * Le reflet qui traverse l'anneau quand un niveau est franchi (#21585, iOS `PlayerBannerSlot.playSheen`) : UNE
 * traversée par niveau franchi, aucune sous « Supprimer les animations ». Le dernier passage joué survit à une
 * rotation de l'écran : la recréer ne rejoue pas un reflet déjà vu.
 */
@Composable
private fun rememberLevelSheen(passes: Int, reduceMotion: Boolean): Animatable<Float, AnimationVector1D> {
    val sheen = remember { Animatable(0f) }
    var played by rememberSaveable { mutableIntStateOf(passes) }
    LaunchedEffect(passes) {
        if (passes <= played) return@LaunchedEffect
        played = passes
        if (reduceMotion) return@LaunchedEffect
        sheen.snapTo(0f)
        sheen.animateTo(1f, tween(GamePlayerBannerSheen.DURATION_MS, easing = FastOutSlowInEasing))
        sheen.snapTo(0f)
    }
    return sheen
}

/**
 * Tirer la liste rappelle le bandeau quelques secondes (#17366, #21717) — le geste de rafraîchir des écrans qui ne
 * portent pas le bandeau dans leur propre arbre. Le magasin est celui de l'ACTIVITÉ, jamais celui de la destination :
 * un second magasin aurait son propre bandeau, que personne ne dessine.
 */
@Composable
internal fun rememberPlayerBannerRecall(): () -> Unit {
    val owner = LocalContext.current.findViewModelOwner() ?: return {}
    val viewModel: GamePlayerBannerViewModel = hiltViewModel(viewModelStoreOwner = owner)
    return remember(viewModel) { viewModel::recall }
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
