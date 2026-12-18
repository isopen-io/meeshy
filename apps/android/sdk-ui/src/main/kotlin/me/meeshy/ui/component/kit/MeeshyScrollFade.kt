package me.meeshy.ui.component.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * **Une rangée qui défile se fond au bord derrière lequel il reste à défiler** — l'estompe de K04 ([fadingEdges]),
 * offerte aux écrans qui ne passent pas par [MeeshyChipRow] (#24430 : les emojis et les durées de l'éphémère dans la
 * bande de la barre de saisie). Elle ne s'ouvre que du côté où il reste du contenu, jamais au bord déjà atteint, jamais
 * quand tout tient ; elle suit le sens de lecture ; sans débord, aucun calque hors écran n'est ouvert. C'est un masque :
 * il ne prend aucun toucher et ne change rien à l'accessibilité.
 */
@Stable
public class MeeshyScrollFade internal constructor(internal val fades: EdgeFades)

/**
 * L'estompe de la rangée que [state] fait défiler (`rememberScrollState()` d'un `horizontalScroll`, ou l'état d'une
 * `LazyRow`). Elle s'anime sur [MeeshyChipRecipe.EDGE_FADE_MILLIS] et se pose sans animation sous « Réduire les
 * animations » ; défiler ne redessine que le masque.
 */
@Composable
public fun rememberMeeshyScrollFade(state: ScrollableState): MeeshyScrollFade {
    val fades = rememberEdgeFadesOf(state, LocalReduceMotion.current) {
        MeeshyScrollEdges(start = state.canScrollBackward, end = state.canScrollForward)
    }
    return remember(fades) { MeeshyScrollFade(fades) }
}

/** Pose l'estompe [fade] sur la fenêtre de la rangée : avant `horizontalScroll`, ou sur la `LazyRow` elle-même. */
public fun Modifier.meeshyScrollFade(fade: MeeshyScrollFade): Modifier = fadingEdges(fade.fades)

/**
 * Les deux estompes, au seuil de [MeeshyScrollEdges] que [edges] lit en instantané : elles ne changent qu'au passage d'un
 * seuil, jamais à chaque pixel défilé. Le cœur partagé de K04 et de [rememberMeeshyScrollFade].
 */
@Composable
internal fun rememberEdgeFadesOf(key: Any, reduceMotion: Boolean, edges: () -> MeeshyScrollEdges): EdgeFades {
    val fades = remember { EdgeFades(Animatable(0f), Animatable(0f)) }
    LaunchedEffect(key, reduceMotion) {
        val spec: AnimationSpec<Float> = if (reduceMotion) snap() else tween(durationMillis = MeeshyChipRecipe.EDGE_FADE_MILLIS)
        snapshotFlow(edges).collectLatest { seen ->
            coroutineScope {
                launch { fades.start.animateTo(if (seen.start) 1f else 0f, spec) }
                launch { fades.end.animateTo(if (seen.end) 1f else 0f, spec) }
            }
        }
    }
    return fades
}
