package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.poll.PollCard
import me.meeshy.sdk.model.poll.PollCardFace
import me.meeshy.sdk.model.poll.PollCardState
import me.meeshy.sdk.model.poll.PollOptionRow
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La carte du sondage d'UN message, sous sa question (#21277) : elle relit son décompte à l'apparition, suit le cache du
 * contrôleur (vote optimiste, décomptes en direct) et envoie le toucher d'une option.
 */
@Composable
internal fun PollCardSlot(polls: ChatPollController, messageId: String, ink: Color) {
    LaunchedEffect(polls, messageId) { polls.appeared(messageId) }
    val poll by remember(polls, messageId) { polls.polls.map { it[messageId] }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = polls.polls.value[messageId])
    val missed by remember(polls, messageId) { polls.missed.map { messageId in it }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = messageId in polls.missed.value)
    val notice by remember(polls, messageId) { polls.voteNotices.map { it[messageId] }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = polls.voteNotices.value[messageId])
    PollCardView(
        state = PollCard.stateOf(poll, missed, System.currentTimeMillis()),
        notice = notice,
        ink = ink,
        onVote = { optionId -> polls.vote(messageId, optionId) },
        onViewResults = { polls.openResults(messageId) },
    )
}

/**
 * LA CARTE D'UN SONDAGE (#21277) — miroir de `poll-card.tsx` (`apps/web`) : le mode (ou « Sondage clos »), les options avec
 * leur part, le nombre de votants, « Voir les résultats » et ce que le dernier vote a manqué. Elle se dessine dans l'encre de la bulle, comme le
 * texte. Ouvert, chaque option se touche et s'annonce cochée ou non ; clos, rien ne se touche.
 */
@Composable
internal fun PollCardView(
    state: PollCardState,
    notice: PollVoteOutcome?,
    ink: Color,
    onVote: (optionId: String) -> Unit,
    modifier: Modifier = Modifier,
    /** « Voir les résultats » ; `null` : la carte ne l'offre pas. */
    onViewResults: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier
            .padding(top = MeeshySpacing.sm)
            .widthIn(min = CARD_MIN_WIDTH),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        when (state) {
            PollCardState.Loading -> PollCaption(stringResource(R.string.poll_card_loading), ink)
            PollCardState.Unavailable -> PollCaption(stringResource(R.string.poll_card_unavailable), ink)
            is PollCardState.Shown -> {
                val face = state.face
                PollCaption(pollModeLine(face), ink)
                face.rows.forEach { row ->
                    PollOptionRowView(row = row, face = face, ink = ink, onVote = onVote)
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    PollCaption(stringResource(R.string.poll_card_voters, face.totalVoters), ink)
                    if (onViewResults != null) {
                        TextButton(onClick = onViewResults, colors = ButtonDefaults.textButtonColors(contentColor = ink)) {
                            Text(stringResource(R.string.poll_card_view_results), style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
                val noticeRes = voteNotice(notice)
                if (noticeRes != null) {
                    Text(
                        text = stringResource(noticeRes),
                        style = MaterialTheme.typography.bodySmall,
                        color = ink,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
            }
        }
    }
}

/** Ce que le dernier vote a manqué ; un vote pris en compte ne dit rien. */
internal fun voteNotice(outcome: PollVoteOutcome?): Int? = when (outcome) {
    PollVoteOutcome.CLOSED -> R.string.poll_vote_closed
    PollVoteOutcome.OFFLINE -> R.string.poll_vote_offline
    PollVoteOutcome.FAILED -> R.string.poll_vote_failed
    PollVoteOutcome.DONE, null -> null
}

/** « Une seule réponse · Anonyme » tant que le sondage est ouvert, « Sondage clos » ensuite. */
@Composable
private fun pollModeLine(face: PollCardFace): String {
    if (!face.open) return stringResource(R.string.poll_card_closed)
    val mode = stringResource(if (face.multipleChoice) R.string.poll_card_multiple else R.string.poll_card_single)
    return if (face.anonymous) mode + MODE_SEPARATOR + stringResource(R.string.poll_card_anonymous) else mode
}

@Composable
private fun PollCaption(text: String, ink: Color) {
    Text(text = text, style = MaterialTheme.typography.labelMedium, color = ink.copy(alpha = CAPTION_ALPHA))
}

@Composable
private fun PollOptionRowView(row: PollOptionRow, face: PollCardFace, ink: Color, onVote: (String) -> Unit) {
    val summary = stringResource(R.string.poll_option_summary, row.text, row.percent, row.votes)
    val mine = stringResource(R.string.poll_option_mine)
    val label = if (row.mine) summary + LABEL_SEPARATOR + mine else summary
    val shape = RoundedCornerShape(OPTION_CORNER)
    val frame = Modifier
        .fillMaxWidth()
        .heightIn(min = OPTION_MIN_HEIGHT)
        .clip(shape)
        .border(OPTION_BORDER, ink.copy(alpha = if (row.mine) MINE_BORDER_ALPHA else BORDER_ALPHA), shape)
    val touchable = if (face.open) {
        frame.toggleable(
            value = row.mine,
            role = if (face.multipleChoice) Role.Checkbox else Role.RadioButton,
            onValueChange = { onVote(row.id) },
        )
    } else {
        frame
    }
    Box(
        modifier = touchable.clearAndSetSemantics { contentDescription = label },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(Modifier.matchParentSize()) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth((row.percent / PERCENT_SCALE).coerceIn(0f, 1f))
                    .background(ink.copy(alpha = SHARE_ALPHA)),
            )
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Text(
                text = if (row.mine) MINE_MARK + row.text else row.text,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = if (row.mine) FontWeight.SemiBold else FontWeight.Normal,
                color = ink,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = stringResource(R.string.poll_card_percent, row.percent),
                style = MaterialTheme.typography.bodyMedium,
                color = ink,
            )
        }
    }
}

private val CARD_MIN_WIDTH = 192.dp
private val OPTION_MIN_HEIGHT = 44.dp
private val OPTION_CORNER = 12.dp
private val OPTION_BORDER = 1.dp
private const val CAPTION_ALPHA = 0.8f
private const val BORDER_ALPHA = 0.22f
private const val MINE_BORDER_ALPHA = 0.55f
private const val SHARE_ALPHA = 0.16f
private const val PERCENT_SCALE = 100f
private const val MODE_SEPARATOR = " · "
private const val LABEL_SEPARATOR = ", "
private const val MINE_MARK = "✓ "
