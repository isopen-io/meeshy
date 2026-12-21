package me.meeshy.app.calls

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallFeedbackIssue
import me.meeshy.sdk.model.call.CallFeedbackPolicy
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private fun CallFeedbackIssue.labelRes(): Int = when (this) {
    CallFeedbackIssue.AUDIO_QUALITY -> R.string.call_feedback_issue_audio_quality
    CallFeedbackIssue.VIDEO_QUALITY -> R.string.call_feedback_issue_video_quality
    CallFeedbackIssue.ECHO -> R.string.call_feedback_issue_echo
    CallFeedbackIssue.DROPPED -> R.string.call_feedback_issue_dropped
    CallFeedbackIssue.SYNC -> R.string.call_feedback_issue_sync
    CallFeedbackIssue.OTHER -> R.string.call_feedback_issue_other
}

/**
 * La carte de note d'après-appel, jumelle de iOS `CallFeedbackCard` : un titre qui nomme le correspondant et la ✕
 * « Plus tard » qui ferme sans rien envoyer ; cinq étoiles, dont 4 et 5 partent d'un toucher ; une note basse ouvre
 * « Qu'est-ce qui a gêné ? », les motifs de l'appel ([CallFeedbackPolicy.issues]) et « Envoyer ». Sans geste, la carte
 * se retire après [idleTimeoutMillis] — jamais pendant qu'une note basse s'écrit.
 * Autonome et prévisualisable : la note sort par [onSubmit], vers `CallFeedbackController.submit`.
 */
@Composable
fun CallQualityFeedbackSheet(
    callId: String,
    onSubmit: (CallQualityFeedback) -> Unit,
    onSkip: () -> Unit,
    modifier: Modifier = Modifier,
    isVideo: Boolean = false,
    peerName: String? = null,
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
        FeedbackHeader(peerName = peerName, onSkip = onSkip)
        FeedbackStars(pendingRating = pendingRating, onRate = ::rate)
        if (pendingRating != 0) {
            FeedbackIssues(
                offered = CallFeedbackPolicy.issues(isVideo),
                selected = issues,
                onToggle = { issue -> issues = if (issue in issues) issues - issue else issues + issue },
                onSend = { CallFeedbackPolicy.feedback(callId, pendingRating, issues)?.let(onSubmit) },
            )
        }
    }
}

@Composable
private fun FeedbackHeader(peerName: String?, onSkip: () -> Unit) {
    val name = peerName?.trim().orEmpty()
    val title = if (name.isEmpty()) {
        stringResource(R.string.call_feedback_title)
    } else {
        stringResource(R.string.call_feedback_title_named, name)
    }
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.weight(1f).padding(top = MeeshySpacing.sm).semantics { heading() },
        )
        IconButton(onClick = onSkip) {
            Icon(
                imageVector = MeeshyIcons.Close,
                contentDescription = stringResource(R.string.call_feedback_skip),
                tint = MeeshyTheme.tokens.textSecondary,
            )
        }
    }
}

@Composable
private fun FeedbackStars(pendingRating: Int, onRate: (Int) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs, Alignment.CenterHorizontally),
    ) {
        CallQualityFeedback.RATING_RANGE.forEach { star ->
            val lit = star <= pendingRating
            Icon(
                imageVector = if (lit) MeeshyIcons.StarFilled else MeeshyIcons.Star,
                contentDescription = stringResource(R.string.call_feedback_star, star),
                tint = if (lit) MeeshyTheme.tokens.warning else MeeshyTheme.tokens.textSecondary,
                modifier = Modifier
                    .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                    .padding(MeeshySpacing.sm)
                    .selectable(selected = star == pendingRating, role = Role.RadioButton, onClick = { onRate(star) }),
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FeedbackIssues(
    offered: List<CallFeedbackIssue>,
    selected: List<CallFeedbackIssue>,
    onToggle: (CallFeedbackIssue) -> Unit,
    onSend: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = stringResource(R.string.call_feedback_issues_title),
            style = MaterialTheme.typography.bodyMedium,
            color = MeeshyTheme.tokens.textSecondary,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            offered.forEach { issue ->
                FilterChip(
                    selected = issue in selected,
                    onClick = { onToggle(issue) },
                    label = { Text(stringResource(issue.labelRes())) },
                )
            }
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Button(onClick = onSend) { Text(stringResource(R.string.call_feedback_send)) }
        }
    }
}
