package me.meeshy.ui.motion

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.rememberTransition
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier

/**
 * `AnimatedContent` qui ne compose sa transition QUE pendant un changement (#22542). Au repos — le cas de presque
 * toutes les rangées du fil, dont la coche, la surface ou le bouton ne changent jamais à l'écran — le contenu se peint
 * tel quel, sans `Transition`, sans politique de mesure animée ni calque. Quand la clé [contentKey] change, la
 * transition part de l'ANCIEN état (la sortie le peint, l'entrée peint le nouveau) ; une fois finie, le contenu revient
 * au repos. Un changement qui garde la clé se peint sur place, comme `AnimatedContent` le fait.
 */
@Composable
public fun <S> QuietAnimatedContent(
    targetState: S,
    modifier: Modifier = Modifier,
    transitionSpec: AnimatedContentTransitionScope<S>.() -> ContentTransform,
    contentAlignment: Alignment = Alignment.TopStart,
    contentKey: (S) -> Any? = { it },
    label: String = "QuietAnimatedContent",
    content: @Composable (S) -> Unit,
) {
    val key = contentKey(targetState)
    var resting by remember { mutableStateOf(RestingState(targetState, key)) }
    if (key == resting.key) {
        SideEffect { resting = RestingState(targetState, key) }
        Box(modifier, contentAlignment = contentAlignment, propagateMinConstraints = true) { content(targetState) }
        return
    }
    val transitionState = remember(resting) { MutableTransitionState(resting.state) }
    transitionState.targetState = targetState
    rememberTransition(transitionState, label).AnimatedContent(
        modifier = modifier,
        transitionSpec = transitionSpec,
        contentAlignment = contentAlignment,
        contentKey = contentKey,
    ) { state -> content(state) }
    val settled = transitionState.isIdle && contentKey(transitionState.currentState) == key
    if (settled) SideEffect { resting = RestingState(targetState, key) }
}

private data class RestingState<S>(val state: S, val key: Any?)
