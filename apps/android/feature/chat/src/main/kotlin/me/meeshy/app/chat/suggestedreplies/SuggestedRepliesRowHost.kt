package me.meeshy.app.chat.suggestedreplies

import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.suggestedreplies.SuggestedRepliesRow
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing

/** L'écran au premier plan : le quitter (arrière-plan, autre écran) annule la rédaction et oublie la liste. */
@Composable
internal fun SuggestedRepliesScreenEffect(controller: SuggestedRepliesController?) {
    LifecycleResumeEffect(controller) {
        controller?.noteOnScreen(true)
        onPauseOrDispose { controller?.noteOnScreen(false) }
    }
}

/**
 * La rangée des réponses suggérées, au-dessus du compositeur (#22909) : les puces d'action du kit, à l'accent de la
 * conversation. Elle se montre une fois révélée et tant que le compositeur est vide ; aucune attente ne se dessine.
 * Toucher une puce l'écrit dans le compositeur ([onInsert]), qui prend le focus : rien ne part.
 */
@Composable
internal fun SuggestedRepliesRowHost(
    controller: SuggestedRepliesController?,
    composerEmpty: Boolean,
    writable: Boolean,
    accentColor: Color,
    onInsert: (String) -> Unit,
) {
    if (controller == null) return
    LaunchedEffect(controller, composerEmpty, writable) { controller.noteComposer(empty = composerEmpty, writable = writable) }
    val row by controller.row.collectAsStateWithLifecycle()
    MeeshyAnimatedVisibility(
        value = row?.takeIf { composerEmpty && writable },
        enter = expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springDefault()),
        exit = shrinkVertically(MeeshyMotion.springFast()) + fadeOut(MeeshyMotion.springFast()),
        label = "suggested-replies-row",
    ) { shown -> SuggestedRepliesChips(shown, accentColor, onInsert) }
}

@Composable
private fun SuggestedRepliesChips(row: SuggestedRepliesRow, accentColor: Color, onInsert: (String) -> Unit) {
    val hint = stringResource(R.string.chat_suggested_replies_a11y_hint)
    val chips = remember(row, accentColor, hint) {
        row.replies.mapIndexed { index, reply -> MeeshyChip(id = index, title = reply.text, kind = MeeshyChipKind.Action, tint = accentColor, hint = hint) }
    }
    MeeshyChipRow(
        chips = chips,
        selection = emptySet(),
        label = stringResource(R.string.chat_suggested_replies_a11y_label),
        onChange = { _, _ -> },
        mode = MeeshyChipRowMode.Actions,
        surface = MeeshyChipRowSurface.Theme,
        inset = MeeshySpacing.lg,
        onAction = { index -> row.replies.getOrNull(index)?.let { onInsert(it.text) } },
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = MeeshySpacing.xs)
            .testTag("conversation.suggestedReplies"),
    )
}
