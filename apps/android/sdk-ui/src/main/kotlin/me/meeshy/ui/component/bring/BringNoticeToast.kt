package me.meeshy.ui.component.bring

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.res.stringResource
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.relation.BringNotice
import me.meeshy.ui.R
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter
import me.meeshy.ui.component.feedback.LocalPersonConversationOpener

/** Vert : parti. Orange : une limite. Rouge : rien n'est parti. */
internal fun BringNotice.toastKind(): FeedbackToastKind = when (this) {
    BringNotice.SENT -> FeedbackToastKind.SUCCESS
    BringNotice.QUOTA -> FeedbackToastKind.WARNING
    BringNotice.OFFLINE, BringNotice.FAILED -> FeedbackToastKind.ERROR
}

@Composable
public fun bringNoticeText(notice: BringNotice, name: String): String = when (notice) {
    BringNotice.SENT -> stringResource(R.string.bring_ringing, name)
    BringNotice.QUOTA -> stringResource(R.string.bring_quota, name)
    BringNotice.OFFLINE -> stringResource(R.string.bring_offline)
    BringNotice.FAILED -> stringResource(R.string.bring_failed)
}

/**
 * Dit le résultat d'un Bring dans la pastille qui descend du haut (#26116, iso iOS `BringSendPill`). Parti, elle mène à la
 * conversation avec « > », sauf si l'on y est déjà ([inConversation]). Rend `false` sans pile de toasts (aperçu, test).
 */
@Composable
public fun bringNoticeSaidByToast(
    notice: BringNotice?,
    userId: String?,
    name: String,
    inConversation: Boolean = false,
    onSaid: () -> Unit,
): Boolean {
    val center = LocalFeedbackToastCenter.current ?: return false
    val opener = LocalPersonConversationOpener.current.takeUnless { inConversation }
    val message = notice?.let { bringNoticeText(it, name) }
    LaunchedEffect(notice) {
        if (notice == null || message == null) return@LaunchedEffect
        val open = if (notice == BringNotice.SENT && opener != null && userId != null) ({ opener.open(userId) }) else null
        center.show(message, notice.toastKind(), onTap = open)
        onSaid()
    }
    return true
}
