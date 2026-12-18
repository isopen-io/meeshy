package me.meeshy.app.calls

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.selection.selectable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.call.CallFeedbackIssue
import me.meeshy.sdk.model.call.CallFeedbackPolicy
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.ui.theme.MeeshySpacing

private fun CallFeedbackIssue.labelRes(): Int = when (this) {
    CallFeedbackIssue.AUDIO_QUALITY -> R.string.call_feedback_issue_audio_quality
    CallFeedbackIssue.VIDEO_QUALITY -> R.string.call_feedback_issue_video_quality
    CallFeedbackIssue.ECHO -> R.string.call_feedback_issue_echo
    CallFeedbackIssue.DROPPED -> R.string.call_feedback_issue_dropped
    CallFeedbackIssue.SYNC -> R.string.call_feedback_issue_sync
    CallFeedbackIssue.OTHER -> R.string.call_feedback_issue_other
}

/**
 * La carte de note d'après-appel, jumelle de iOS `CallFeedbackCard` : cinq étoiles, dont 4 et 5 partent d'un toucher ;
 * en dessous, une note basse ouvre les motifs de l'appel ([CallFeedbackPolicy.issues]) puis « Envoyer ». « Plus tard »
 * ferme sans rien envoyer, et la carte se retire d'elle-même après [idleTimeoutMillis] sans geste.
 * Autonome et prévisualisable : la note sort par [onSubmit], vers `CallFeedbackController.submit`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CallQualityFeedbackSheet(
    callId: String,
    onSubmit: (CallQualityFeedback) -> Unit,
    onSkip: () -> Unit,
    modifier: Modifier = Modifier,
    isVideo: Boolean = false,
    idleTimeoutMillis: Long = CallFeedbackPolicy.IDLE_TIMEOUT_MS,
) {
    var pendingRating by rememberSaveable(callId) { mutableIntStateOf(0) }
    var issues by remember(callId) { mutableStateOf(emptyList<CallFeedbackIssue>()) }

    LaunchedEffect(callId, pendingRating) {
        if (pendingRating != 0) return@LaunchedEffect
        delay(idleTimeoutMillis)
        onSkip()
    }

    fun rate(star: Int) {
        if (star >= CallFeedbackPolicy.GOOD_RATING) {
            CallFeedbackPolicy.feedback(callId, star, emptyList())?.let(onSubmit)
        } else {
            pendingRating = star
        }
    }

    Column(
        modifier = modifier.fillMaxWidth().padding(MeeshySpacing.lg),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Text(stringResource(R.string.call_feedback_title), style = MaterialTheme.typography.titleMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            CallQualityFeedback.RATING_RANGE.forEach { star ->
                val label = stringResource(R.string.call_feedback_star, star)
                Icon(
                    imageVector = Icons.Filled.Star,
                    contentDescription = label,
                    tint = if (star <= pendingRating) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                    modifier = Modifier
                        .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                        .padding(MeeshySpacing.sm)
                        .selectable(selected = star == pendingRating, role = Role.RadioButton, onClick = { rate(star) }),
                )
            }
        }
        if (pendingRating != 0) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            ) {
                CallFeedbackPolicy.issues(isVideo).forEach { issue ->
                    val selected = issue in issues
                    FilterChip(
                        selected = selected,
                        onClick = { issues = if (selected) issues - issue else issues + issue },
                        label = { Text(stringResource(issue.labelRes())) },
                    )
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            TextButton(onClick = onSkip) { Text(stringResource(R.string.call_feedback_skip)) }
            if (pendingRating != 0) {
                Button(
                    onClick = { CallFeedbackPolicy.feedback(callId, pendingRating, issues)?.let(onSubmit) },
                ) { Text(stringResource(R.string.call_feedback_send)) }
            }
        }
    }
}
