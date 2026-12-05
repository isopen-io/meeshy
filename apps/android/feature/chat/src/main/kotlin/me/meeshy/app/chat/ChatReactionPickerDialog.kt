package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.ReactionCategorySheet
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken

/** Le temps de voir rebondir l'emoji choisi avant que le sélecteur se referme : le ressort `morph`, rien sous réduction. */
internal fun reactionSettleMillis(reduce: Boolean): Long =
    if (reduce) 0L else MeeshyMotionRecipe.resolve(MeeshyMotionToken.Morph, reduce = false).durationMillis.toLong()

/**
 * Le sélecteur complet de réactions d'un message : la feuille monte depuis le bas, l'emoji touché rebondit le temps d'un
 * ressort, puis la feuille redescend avant que la fenêtre se ferme.
 */
@Composable
internal fun ChatReactionPickerDialog(
    accentColor: Color,
    onReact: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val reduce = LocalReduceMotion.current
    val scope = rememberCoroutineScope()
    val shown = remember { MutableTransitionState(false).apply { targetState = true } }
    val latestDismiss = rememberUpdatedState(onDismiss)
    val close = { shown.targetState = false }
    LaunchedEffect(shown.isIdle, shown.currentState, shown.targetState) {
        if (shown.isIdle && !shown.currentState && !shown.targetState) latestDismiss.value()
    }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .pointerInput(Unit) { detectTapGestures { close() } },
        ) {
            AnimatedVisibility(
                visibleState = shown,
                modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding(),
                enter = meeshyEnter(reduce, slideInVertically(MeeshyMotion.springDefault()) { it } + fadeIn(MeeshyMotion.springFast())),
                exit = meeshyExit(reduce, slideOutVertically(MeeshyMotion.springFast()) { it } + fadeOut(MeeshyMotion.springFast())),
                label = "reactionPicker",
            ) {
                ReactionCategorySheet(
                    onReact = { emoji ->
                        onReact(emoji)
                        scope.launch {
                            delay(reactionSettleMillis(reduce))
                            close()
                        }
                    },
                    onDismiss = close,
                    accentColor = accentColor,
                )
            }
        }
    }
}
