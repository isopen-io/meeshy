package me.meeshy.app.chat

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.BannedParticipant
import me.meeshy.sdk.model.UnbanRetryDelay
import me.meeshy.sdk.model.UnbanWithheldNotice
import me.meeshy.sdk.model.UnbanWithheldReason
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La section « Bannis (n) » sous les membres (#23697), port de `ConversationBannedMembersSection.swift` (MeeshyUI). Une
 * ligne par personne bannie ; « Lever le bannissement » n'apparaît que sur les lignes que la passerelle déclare levables.
 * Rien sous un modérateur : la liste est vide, la section ne se dessine pas. Glue Compose : les règles sont testées dans
 * [ConversationBannedMembersViewModel] et `BannedParticipants`.
 */
internal fun LazyListScope.bannedMembersSection(
    banned: List<BannedParticipant>,
    accentColor: Color,
    onLift: (BannedParticipant) -> Unit,
) {
    if (banned.isEmpty()) return
    item(key = "banned-header", contentType = "banned-header") {
        Text(
            text = stringResource(R.string.banned_members_title, banned.size),
            style = MaterialTheme.typography.titleSmall,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.lg, bottom = MeeshySpacing.xs)
                .semantics { heading() },
        )
    }
    items(banned, key = { "banned-${it.participantId}" }, contentType = { "banned" }) { row ->
        BannedMemberRow(row, accentColor, onLift = { onLift(row) })
    }
}

@Composable
private fun BannedMemberRow(row: BannedParticipant, accentColor: Color, onLift: () -> Unit) {
    val name = row.displayName.ifBlank { row.username.orEmpty() }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        MeeshyAvatar(name = name, size = 40.dp, containerColor = accentColor, imageUrl = row.avatar)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = name,
                style = MaterialTheme.typography.bodyLarge,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            row.username?.takeIf { it != name }?.let { handle ->
                Text(
                    text = "@$handle",
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (row.canLift) {
            val label = stringResource(R.string.banned_members_lift)
            TextButton(onClick = onLift, modifier = Modifier.semantics { contentDescription = "$label, $name" }) {
                Text(label, color = accentColor)
            }
        }
    }
}

/** Le bannissement est levé, mais l'appartenance n'est pas rendue : la cause, et le tête-à-tête à ouvrir s'il existe. */
@Composable
internal fun UnbanWithheldDialog(
    notice: UnbanWithheldNotice,
    onDismiss: () -> Unit,
    onOpenConversation: ((String) -> Unit)?,
) {
    val target = notice.existingConversationId?.takeIf { onOpenConversation != null }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.unban_withheld_title)) },
        text = { Text(withheldText(notice)) },
        confirmButton = {
            if (target != null && onOpenConversation != null) {
                TextButton(onClick = { onDismiss(); onOpenConversation(target) }) {
                    Text(stringResource(R.string.unban_withheld_open_conversation))
                }
            } else {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.members_sheet_error_ok)) }
            }
        },
        dismissButton = if (target != null) {
            { TextButton(onClick = onDismiss) { Text(stringResource(R.string.members_sheet_error_ok)) } }
        } else {
            null
        },
    )
}

@Composable
private fun withheldText(notice: UnbanWithheldNotice): String {
    val reason = reasonText(notice.reason) ?: notice.servedMessage
    val delay = notice.retryDelay ?: return reason
    return "$reason ${stringResource(R.string.unban_withheld_retry_after, delayText(delay))}"
}

@Composable
private fun reasonText(reason: UnbanWithheldReason): String? = when (reason) {
    UnbanWithheldReason.CONVERSATION_CLOSED -> stringResource(R.string.unban_withheld_conversation_closed)
    UnbanWithheldReason.CONVERSATION_UNVERIFIABLE -> stringResource(R.string.unban_withheld_conversation_unverifiable)
    UnbanWithheldReason.COMMUNITY_INVITE_FORBIDDEN -> stringResource(R.string.unban_withheld_community_invite_forbidden)
    UnbanWithheldReason.COMMUNITY_NOT_ADDABLE -> stringResource(R.string.unban_withheld_community_not_addable)
    UnbanWithheldReason.COMMUNITY_BUDGET -> stringResource(R.string.unban_withheld_community_budget)
    UnbanWithheldReason.COMMUNITY_ADMISSION_FAILED -> stringResource(R.string.unban_withheld_community_admission_failed)
    UnbanWithheldReason.COMMUNITY_WITHDRAWN -> stringResource(R.string.unban_withheld_community_withdrawn)
    UnbanWithheldReason.COMMUNITY_UNVERIFIABLE -> stringResource(R.string.unban_withheld_community_unverifiable)
    UnbanWithheldReason.PAIR_FULL -> stringResource(R.string.unban_withheld_pair_full)
    UnbanWithheldReason.PAIR_SUPERSEDED -> stringResource(R.string.unban_withheld_pair_superseded)
    UnbanWithheldReason.SERVED -> null
}

@Composable
private fun delayText(delay: UnbanRetryDelay): String {
    val locale = LocalConfiguration.current.locales[0]
    val unit = when (delay.unit) {
        UnbanRetryDelay.Step.SECOND -> MeasureUnit.SECOND
        UnbanRetryDelay.Step.MINUTE -> MeasureUnit.MINUTE
        UnbanRetryDelay.Step.HOUR -> MeasureUnit.HOUR
    }
    return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.WIDE).format(Measure(delay.amount, unit))
}
