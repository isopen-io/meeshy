package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.navigation.PresentedSurfaceKind
import me.meeshy.ui.component.surface.DeclarePresentedSurface

/**
 * #26637 — ce qui couvre le fil se déclare tant qu'il est ouvert (iOS `closesForConversationOpening`) : une conversation
 * qui s'ouvre le referme d'abord, même quand c'est celle qui est déjà à l'écran.
 */
@Composable
internal fun CoversThread(isOpen: Boolean, kind: PresentedSurfaceKind = PresentedSurfaceKind.SHEET, onClose: () -> Unit) {
    if (isOpen) DeclarePresentedSurface(kind, onClose = onClose)
}

/**
 * Les feuilles de [ChatSheetsHost] se referment ENSEMBLE : une seule est visible à la fois, les autres attendent dessous.
 * [localOpen] et [closeLocal] portent celles que l'hôte tient lui-même. Un message rejoint les referme aussi : une feuille
 * tenue par le ViewModel revient avec le fil, et couvrirait le message.
 */
@Composable
internal fun DeclareThreadSheets(host: ChatHostContext, polls: ChatPollController?, localOpen: Boolean, closeLocal: () -> Unit) {
    val pollResults = polls?.resultsFor?.collectAsStateWithLifecycle()?.value
    val close = {
        closeLocal()
        polls?.closeResults()
        host.sheets.closeAll()
        host.actions.closeThreadSheets()
    }
    CoversThread(localOpen || pollResults != null || host.sheets.isAnyOpen || host.state.hasThreadSheet, onClose = close)
    val closeNow by rememberUpdatedState(close)
    val landedOn = host.landing.highlightedMessageId
    LaunchedEffect(landedOn) { if (landedOn != null) closeNow() }
}

/** Une feuille, un menu ou la visionneuse que l'état du ViewModel tient ouverts par-dessus le fil. */
internal val ChatUiState.hasThreadSheet: Boolean
    get() = imageViewer != null || actionMessageId != null || emojiPickerMessageId != null || isPinnedSheetOpen ||
        replyThreadParentId != null || forward != null || reportForm != null || reactionDetails != null ||
        translationSheetMessageId != null

private fun ChatHostActions.closeThreadSheets() {
    dismissImageViewer()
    dismissMessageActions()
    dismissEmojiPicker()
    closePinnedSheet()
    closeReplyThread()
    closeForward()
    dismissReport()
    closeReactionDetails()
    closeTranslationSheet()
}
