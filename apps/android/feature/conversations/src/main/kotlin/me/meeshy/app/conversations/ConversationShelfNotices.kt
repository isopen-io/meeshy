package me.meeshy.app.conversations

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.haptics.rememberMeeshyHaptics

/**
 * Dit une fois ce que les entrées de rangement ont à dire (#26785). Le code tapé ne se dit par aucun message à l'écran :
 * l'entrée paraît, et un lecteur d'écran l'entend.
 */
@Composable
internal fun ConversationShelfNoticeHost(shelves: ConversationListShelves, onCodeTyped: () -> Unit) {
    val context = LocalContext.current
    val toasts = LocalFeedbackToastCenter.current
    val haptics = rememberMeeshyHaptics()
    val view = LocalView.current
    val codeTyped by rememberUpdatedState(onCodeTyped)
    LaunchedEffect(shelves, toasts) {
        shelves.notices.collect { notice ->
            when (notice) {
                ConversationShelfNotice.CodeTyped -> {
                    codeTyped()
                    haptics.success()
                    AccessibilityAnnouncer.forView(view).announce(context.getString(R.string.conversations_shelf_protected))
                }
                is ConversationShelfNotice.Protected -> {
                    val said = if (notice.byCode) R.string.conversations_shelf_protected_done_code else R.string.conversations_shelf_protected_done
                    toasts?.show(context.getString(said, notice.name))
                }
                is ConversationShelfNotice.MovedToKernel -> {
                    haptics.success()
                    toasts?.show(context.getString(R.string.conversations_kernel_moved, notice.name), onTap = shelves::openKernel)
                }
                ConversationShelfNotice.NeedsKernel ->
                    toasts?.show(context.getString(R.string.conversations_kernel_needs_kernel), FeedbackToastKind.INFO)
                ConversationShelfNotice.KernelRefused -> {
                    haptics.error()
                    toasts?.show(context.getString(R.string.conversations_kernel_failed), FeedbackToastKind.ERROR)
                }
                ConversationShelfNotice.LocksLost ->
                    toasts?.show(context.getString(R.string.conversations_protected_codes_lost), FeedbackToastKind.WARNING)
            }
        }
    }
}
